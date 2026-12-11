/* Heinrichs Weikamp OSTC dive computers that talk over Bluetooth LE: OSTC 2, OSTC 2 TR, OSTC 3, OSTC 4, OSTC 5, OSTC Plus,
   OSTC Sport, OSTC cR, and OSTC Nano.

   The computer treats the link as a serial line. A command is a single byte. The computer repeats it back, takes any
   arguments, sends its answer, and closes with a "ready" byte. A command it does not know is answered with the ready byte
   alone. There is no checksum anywhere on this path: what can be checked is the repeated command, the ready byte, that the
   header in front of a dive matches the logbook entry it was asked by, and the two bytes that close a profile.

   The logbook has 256 slots. A short form of all of them (16 bytes each) is read first, the new dives are picked out of it,
   and each is then fetched whole: a 256-byte header and the profile.

   Older units carry the serial line over the Telit "Terminal I/O" service, where each side may only send as many packets as
   the other has granted it credits for. Newer ones use the u-blox serial service, which needs none of that. The credits are
   kept here, in the link, so the conversation above does not see them. */
(function(root){
'use strict';
const DC = root.SlateDC || require('./core.js');
const {B} = DC;

const MODELS = ['OSTC 2', 'OSTC 2 TR', 'OSTC 3', 'OSTC 4', 'OSTC 5', 'OSTC Plus', 'OSTC Sport', 'OSTC cR', 'OSTC Nano'];

/* ---- the Bluetooth services */
const TIO = '0000fefb-0000-1000-8000-00805f9b34fb';
const tio = n => '0000000' + n + '-0000-1000-8000-008025000000';
const UBLOX = '2456e1b9-26e2-8f83-e744-f34f01e9d701';
const UBLOX_FIFO = '2456e1b9-26e2-8f83-e744-f34f01e9d703';

/* how many packets the computer is allowed to have outstanding, and the level at which it is topped up again */
const CREDIT_MAX = 254, CREDIT_LOW = 32;

const CMD = {INIT: 0xBB, EXIT: 0xFF, HARDWARE2: 0x60, HARDWARE: 0x6A, IDENTITY: 0x69, COMPACT: 0x6D, HEADER: 0x61, DIVE: 0x66};
const READY = 0x4D;
const SLOTS = 256, FULL = 256, COMPACT = 16;
const HWOS4 = 0x3B, OSTC4 = 0x43, OSTC5 = 0x44;
const PACKET = 20;
const FP = 5;

/* kept here so a test can shorten them */
const timing = {settle: 300, timeout: 3000, credit: 5000};

const UNEXPECTED = 'The dive computer sent something unexpected.';
const bad = why => { const e = new Error(UNEXPECTED); e.detail = why; return e; };

/* ---- recognising one

   Every OSTC advertises a name that starts with "OSTC". The rest of the name hints at the model, but nothing in the
   conversation depends on that hint: the computer says what it is once connected. */
function match(dev){
  const name = String(dev.name || '');
  if (!/^ostc/i.test(name)) return null;
  const rest = name.slice(4).trim().toLowerCase();
  if (rest.startsWith('4')) return 'OSTC 4';
  if (rest.startsWith('5')) return 'OSTC 5';
  if (rest.startsWith('3')) return 'OSTC 3';
  if (/^2 ?tr/.test(rest)) return 'OSTC 2 TR';
  if (rest.startsWith('2')) return 'OSTC 2';
  if (rest.startsWith('+')) return 'OSTC Plus';
  if (rest.startsWith('cr')) return 'OSTC cR';
  if (rest.startsWith('nano')) return 'OSTC Nano';
  if (rest.startsWith('s')) return 'OSTC Sport';
  return 'OSTC';
}

/* ---- choosing the channel

   The choice is remembered for download(), which has to know whether credits are in play and on which characteristics. */
let chosen = null;
const has = (c, ...p) => !!c && p.some(x => (c.props || []).includes(x));
const hears = c => has(c, 'notify', 'indicate'), takes = c => has(c, 'write', 'writeNoResponse');

/* Of two characteristics, which one the phone writes to and which one it listens to. What each one offers decides; only if
   that does not settle it is the given order used. */
function pair(a, b){
  if (takes(a) && !hears(a) && hears(b)) return {out: a.uuid, in: b.uuid};
  if (takes(b) && !hears(b) && hears(a)) return {out: b.uuid, in: a.uuid};
  if (takes(a) && hears(b) && !(takes(b) && hears(a))) return {out: a.uuid, in: b.uuid};
  if (takes(b) && hears(a) && !(takes(a) && hears(b))) return {out: b.uuid, in: a.uuid};
  return {out: a.uuid, in: b.uuid};
}
function gatt(services){
  chosen = null;
  const list = services || [];
  const t = list.find(s => s.uuid === TIO);
  if (t) {
    const c = n => t.chars.find(x => x.uuid === tio(n));
    if (c(1) && c(2) && c(3) && c(4)) {
      const data = pair(c(1), c(2)), credit = pair(c(3), c(4));
      chosen = {credits: true, data: data.in, grant: credit.out, granted: credit.in};
      /* the computer wants its credit characteristic listened to before its data one */
      return {service: TIO, write: data.out, notify: [credit.in, data.in]};
    }
  }
  const u = list.find(s => s.uuid === UBLOX);
  if (u) {
    const both = x => takes(x) && hears(x);
    const fifo = u.chars.find(x => x.uuid === UBLOX_FIFO && both(x)) || u.chars.find(both);
    if (fifo) { chosen = {credits: false}; return {service: UBLOX, write: fifo.uuid, notify: [fifo.uuid]}; }
  }
  return null;
}

/* ---- the link: a serial line on top of the packets, with the credits kept out of sight */
function openLink(io, ch){
  const credits = !!(ch && ch.credits);
  let mine = 0;      /* packets the phone may still send */
  let theirs = 0;    /* packets the computer may still send */
  let rest = null;   /* what is left of the last packet read */

  async function grant(){
    const n = CREDIT_MAX - Math.max(0, theirs);
    if (n < 1) return;
    await io.write([n], {char: ch.grant, response: true});
    theirs = Math.max(0, theirs) + n;
  }
  async function packet(ms){
    if (!credits) return io.read(ms);
    const p = await io.readFrom(ch.data, ms);
    theirs--;
    if (theirs <= CREDIT_LOW) await grant();
    return p;
  }
  async function allowance(){
    while (mine < 1) {
      let p;
      try { p = await io.readFrom(ch.granted, timing.credit); }
      catch (e) { if (e && e.timeout) throw new Error('The dive computer is not accepting anything. Turn its Bluetooth off and on, then try again.'); throw e; }
      if (p.length) mine += p[0];
    }
    mine--;
  }
  return {
    async start(){ if (credits) await grant(); },
    async write(bytes){
      const b = Uint8Array.from(bytes);
      for (let o = 0; o < b.length; o += PACKET) {
        if (credits) await allowance();
        await io.write(b.subarray(o, Math.min(b.length, o + PACKET)));
      }
    },
    async read(n){
      const out = new Uint8Array(n);
      let got = 0;
      while (got < n) {
        if (!rest || !rest.length) rest = await packet(timing.timeout);
        const k = Math.min(n - got, rest.length);
        out.set(rest.subarray(0, k), got); got += k; rest = rest.subarray(k);
      }
      return out;
    },
    /* drops what has arrived and was not asked for; the credit packets must survive this */
    async purge(){
      rest = null;
      if (!credits) { io.purge(); return; }
      for (;;) {
        try { await io.readFrom(ch.data, 0); }
        catch (e) { if (e && e.timeout) break; throw e; }
      }
    },
    state: () => ({mine, theirs})
  };
}

/* ---- the conversation */
class Unsupported extends Error {}

/* one command: the byte, its echo, the arguments, the answer, and the ready byte. `answer` is a byte count, or a function
   that reads the answer itself. */
async function command(link, cmd, args, answer){
  await link.write([cmd]);
  const echo = (await link.read(1))[0];
  if (echo !== cmd) {
    if (echo === READY) throw new Unsupported('The dive computer does not know this command.');
    throw bad('echo ' + echo.toString(16) + ' for command ' + cmd.toString(16));
  }
  if (args) await link.write(args);
  let out = null;
  if (typeof answer === 'function') out = await answer();
  else if (answer) out = await link.read(answer);
  if (cmd !== CMD.EXIT) {
    const end = (await link.read(1))[0];
    if (end !== READY) throw bad('ready byte ' + end.toString(16) + ' after command ' + cmd.toString(16));
  }
  return out;
}
const optional = async p => { try { return await p; } catch (e) { if (e instanceof Unsupported) return null; throw e; } };

/* what the computer says it is. Old firmware knows only the short hardware answer, or none. */
async function identify(link){
  let hw = await optional(command(link, CMD.HARDWARE2, null, 5)), long = !!hw;
  if (!hw) { const one = await optional(command(link, CMD.HARDWARE, null, 1)); hw = Uint8Array.from([0, one ? one[0] : 0, 0, 0, 0]); }
  const v = await command(link, CMD.IDENTITY, null, 64);
  const dev = {hardware: B.u16be(hw, 0), feature: B.u16be(hw, 2), model: hw[4], serial: B.u16le(v, 0)};
  dev.hwos4 = dev.hardware === HWOS4;
  /* without the long answer the model is not known; the parser only needs to know it is the OSTC 4 kind */
  if (dev.hwos4 && !long) dev.model = OSTC4;
  dev.firmware = dev.hwos4 ? B.u16le(v, 2) : B.u16be(v, 2);
  return dev;
}

/* where things are in a logbook entry, short and full */
const SHORT = {size: COMPACT, profile: 0, fp: 3, number: 13, version: 15};
const LONG = {size: FULL, profile: 9, fp: 12, number: 80, version: 8, pointers: 2, firmware: 48};
const blank = (a, o, n) => { for (let i = 0; i < n; i++) if (a[o + i] !== 0xFF) return false; return true; };

/* The slots that hold a dive, newest first, with the size of each dive as it will be sent. */
function listDives(book, lay, dev){
  let latest = 0, top = 0;
  for (let i = 0; i < SLOTS; i++) {
    const o = i * lay.size;
    if (blank(book, o, lay.size)) continue;
    /* each dive carries a running number, so the highest is the newest; the OSTC 4 kind simply fills the slots in order */
    const n = B.u16le(book, o + lay.number);
    if (n > top || dev.hwos4) { top = n; latest = i; }
  }
  const out = [];
  for (let k = 0; k < SLOTS; k++) {
    const slot = (latest + SLOTS - k) % SLOTS, o = slot * lay.size;
    if (blank(book, o, lay.size)) continue;
    let length = FULL + B.u24le(book, o + lay.profile) - 3;
    /* firmware before 0.93 counted three bytes too many */
    if (lay === LONG && B.u16be(book, o + lay.firmware) < 93) length -= 3;
    if (length < FULL) throw bad('profile length ' + length + ' in slot ' + slot);
    out.push({slot, entry: book.subarray(o, o + lay.size), length, fp: B.hex(book.subarray(o + lay.fp, o + lay.fp + FP))});
  }
  return out;
}

/* fetches one dive and checks it is the one the logbook promised */
async function fetchDive(link, item, lay, dev, log){
  let length = item.length;
  const parts = await command(link, CMD.DIVE, [item.slot], async () => {
    const head = await link.read(FULL);
    /* a dive whose profile the computer has lost comes with its pointers zeroed and a five-byte stand-in for the profile */
    if (head.subarray(LONG.pointers, LONG.pointers + 6).every(x => x === 0) &&
        B.u24le(head, LONG.profile) === 8 && length > FULL + 5) length = FULL + 5;
    return [head, await link.read(length - FULL)];
  });
  const data = B.cat(parts[0], parts[1]), e = item.entry;
  const same = (a, ao, b, bo, n) => B.eq(a.subarray(ao, ao + n), b.subarray(bo, bo + n));
  const ok = data[LONG.version] === e[lay.version] && (lay === SHORT
    ? same(data, LONG.fp, e, SHORT.fp, 10) && same(data, LONG.number, e, SHORT.number, 2)
    : same(data, LONG.fp, e, LONG.fp, FULL - LONG.fp));
  if (!ok) throw bad('the header of the dive in slot ' + item.slot + ' does not match the logbook');

  /* a profile must close with its end mark, and unless it is empty must open with the same length the header gives */
  const delta = dev.hwos4 ? 3 : 0;
  if (length < FULL + 2 || data[length - 2] !== 0xFD || data[length - 1] !== 0xFD) {
    log('slot ' + item.slot + ': the profile has no end mark, keeping the header only');
    return data.subarray(0, FULL);
  }
  if (length > FULL + 2 && (length < FULL + 5 || B.u24le(data, FULL) + delta !== B.u24le(data, LONG.profile))) {
    log('slot ' + item.slot + ': the profile length does not agree with the header, keeping the header only');
    return data.subarray(0, FULL);
  }
  return data;
}

async function download(io, ctx){
  const link = openLink(io, chosen);
  const log = t => { if (ctx.log) ctx.log(t); };
  await io.sleep(timing.settle);
  await link.purge();
  await link.start();

  await command(link, CMD.INIT);
  let failed = null;
  try {
    const dev = await identify(link);
    log('hardware ' + dev.hardware.toString(16) + ', feature ' + dev.feature.toString(16) + ', model ' + dev.model.toString(16) +
      ', serial ' + dev.serial + ', firmware ' + firmwareText(dev.firmware, dev.hwos4));

    ctx.progress('Reading the logbook…');
    let lay = SHORT, book = await optional(command(link, CMD.COMPACT, null, COMPACT * SLOTS));
    if (!book) { lay = LONG; book = await command(link, CMD.HEADER, null, FULL * SLOTS); }

    const fresh = [];
    for (const item of listDives(book, lay, dev)) {
      if (ctx.known(item.fp)) break;
      fresh.push(item);
    }
    log(fresh.length + ' new dive' + (fresh.length === 1 ? '' : 's'));

    for (let i = 0; i < fresh.length; i++) {
      if (ctx.cancelled()) break;
      ctx.progress('Downloading dive ' + (i + 1) + ' of ' + fresh.length + '…');
      const data = await fetchDive(link, fresh[i], lay, dev, log);
      ctx.dive(parseDive(data, dev));
    }
  } catch (e) { failed = e; }

  /* tell the computer the conversation is over, so it leaves its download screen; if the link is already gone that is
     not worth a second error */
  try { await command(link, CMD.EXIT); }
  catch (e) { log('closing: ' + e.message); }
  if (failed) throw failed;
}

/* ---- the log format

   A dive is a 256-byte header followed by the profile. The profile starts with its own small header: its length (3 bytes),
   the seconds between samples, and a list of the extra values the samples carry, each with a size and how often it appears.
   A sample is a depth, a length byte, optional event bytes with what they announce, and then whichever extras are due.
   The profile closes with FD FD. */
const firmwareText = (f, hwos4) => hwos4
  ? (f >> 11 & 31) + '.' + (f >> 6 & 31) + '.' + (f >> 1 & 31) + (f & 1 ? ' beta' : '')
  : (f >> 8) + '.' + String(f & 255).padStart(2, '0');

const X_TEMP = 0, X_DECO = 1, X_PPO2 = 3, X_CNS = 5, X_TANK = 6;
const MAX_EXTRAS = 7, MAX_GASES = 15, FIXED = 5;

function parseDive(data, dev){
  if (data.length < FULL) throw bad('dive header too short');
  const version = data[8];
  if (version !== 0x23 && version !== 0x24) throw bad('log format ' + version.toString(16));
  const model = dev ? dev.model : 0, hwos4 = model === OSTC4 || model === OSTC5;
  const firmware = hwos4 ? B.u16le(data, 48) : B.u16be(data, 48);

  const kind = data[82];
  if (kind > 4) throw bad('dive mode ' + kind);
  const loop = kind === 1 || kind === 4;

  /* The clock in the header is the start of the dive in the newer format and the end of it in the older one. */
  const at = data.subarray(12, 17);
  let start = B.stamp(2000 + at[0], at[1], at[2], at[3], at[4]);
  if (!start) throw bad('date ' + B.hex(at));
  if (version === 0x23) {
    const end = Date.UTC(2000 + at[0], at[1] - 1, at[2], at[3], at[4]) / 1000;
    start = B.stampUnix(end - Math.floor(B.u16le(data, 75) / 60) * 60);
  }

  const dive = {
    fp: B.hex(at),
    start,
    duration: B.u16le(data, 19) * 60 + data[21],
    maxDepth: B.u16le(data, 17) / 100,
    avgDepth: B.u16le(data, 73) / 100,
    tMin: B.i16le(data, 22) / 10,
    surfP: B.u16le(data, 24) / 1000,
    fw: firmwareText(firmware, hwos4),
    samples: []
  };
  if (dev && dev.serial != null) dive.serial = String(dev.serial);
  /* salinity is kept as the density above 1.00, in hundredths */
  if (data[70] <= 4) dive.water = data[70] === 0 ? 'fresh' : 'salt';
  if (data[79] === 1) dive.gf = [data[77], data[78]];
  else if (data[79] > 2) throw bad('decompression model ' + data[79]);

  /* the five gases set on the computer (diluents on a rebreather); a type of 0 is switched off and 1 is the starting gas */
  const fixed = [];
  let first = null;
  for (let i = 0; i < FIXED; i++) {
    const o = 28 + 4 * i, g = {id: i + 1, o2: data[o], he: data[o + 1], on: data[o + 3] !== 0, used: false, dil: loop};
    fixed.push(g);
    if (!first && data[o + 3] === 1) first = g;
  }
  const manual = [];
  const typed = (o2, he, dil) => {
    let g = manual.find(x => x.o2 === o2 && x.he === he && x.dil === dil);
    if (!g) {
      if (FIXED + manual.length >= MAX_GASES) throw bad('too many gases');
      g = {id: 0, o2, he, on: true, used: true, dil};
      manual.push(g);
    }
    return g;
  };

  const size = data.length;
  const none = size === FULL ||
    (size === FULL + 2 && data[FULL] === 0xFD && data[FULL + 1] === 0xFD) ||
    (size === FULL + 5 && B.eq(data.subarray(FULL), Uint8Array.from([8, 0, 0, 0xFD, 0xFD])));
  let switched = false, decoSeen = false, decoSec = 0, pFirst = null, pLast = null;

  if (!none) {
    if (size < FULL + 5) throw bad('profile header too short');
    const rate = data[FULL + 3], count = data[FULL + 4];
    if (count > MAX_EXTRAS || size < FULL + 5 + 3 * count) throw bad('profile header');
    const extras = [];
    for (let i = 0; i < count; i++) {
      const o = FULL + 5 + 3 * i, x = {type: data[o], size: data[o + 1], every: data[o + 2]};
      if (x.every) {
        const fits = x.type === X_TEMP || x.type === X_DECO || x.type === X_TANK ? x.size === 2
          : x.type === X_PPO2 ? x.size === 3 || x.size === 9
          : x.type === X_CNS ? x.size === 1 || x.size === 2 : true;
        if (!fits) throw bad('sample layout: type ' + x.type + ' size ' + x.size);
      }
      extras.push(x);
    }
    /* two runs of firmware sometimes announce oxygen readings that are not there, and one run logged tank pressure in
       tenths of a bar; neither applies to the OSTC 4 kind */
    const fwIn = (a, b) => !hwos4 && firmware >= a && firmware <= b;
    const ppo2Bug = fwIn(0x0303, 0x0308) || fwIn(0x0A39, 0x0A3F);
    const tenths = fwIn(0x0A28, 0x0A32);
    /* the OSTC 4 logged wrong decompression figures before firmware 1.0.8 */
    const decoBad = hwos4 && firmware < (1 << 11 | 0 << 6 | 8 << 1);

    let o = FULL + 5 + 3 * count, n = 0, t = 0, inDeco = null;
    while (o + 3 <= size) {
      n++; t += rate;
      const s = {t, d: B.u16le(data, o) / 100};
      if (n === 1 && first) { first.used = true; s.g = first; }
      o += 2;
      let more = data[o] & 0x80, left = data[o] & 0x7F;
      o++;
      if (o + left > size) throw bad('sample runs past the end');
      const need = k => { if (left < k) throw bad('sample too short at ' + t + ' s'); };
      const take = k => { need(k); const at2 = o; o += k; left -= k; return at2; };

      let events = 0, bits = 0;
      while (more) { const p = take(1); events |= data[p] << bits; bits += 8; more = data[p] & 0x80; }

      if (events & 0x10) { const p = take(2); s.g = typed(data[p], data[p + 1], loop); }
      if (events & 0x20) {
        let id = data[take(1)];
        /* on a rebreather the OSTC 4 numbers its diluents after the five open-circuit gases */
        if (hwos4 && loop && id > FIXED) id -= FIXED;
        if (id < 1 || id > FIXED) throw bad('gas number ' + id);
        s.g = fixed[id - 1]; s.g.used = true;
      }
      if (events & 0x40) take(1);                                   /* setpoint */
      if (events & 0x100) { const p = take(2); s.g = typed(data[p], data[p + 1], false); }   /* bailout */
      if (events & 0x200) take(2);                                  /* compass heading */
      if (events & 0x400) take(8);                                  /* position */
      if (events & 0x800) take(2);                                  /* scrubber */

      for (const x of extras) {
        if (!x.every || n % x.every) continue;
        if (left < x.size) {
          if (x.type === X_PPO2 && ppo2Bug) { x.every = 0; continue; }
          need(x.size);
        }
        const p = take(x.size);
        if (x.type === X_TEMP) s.temp = B.i16le(data, p) / 10;
        else if (x.type === X_DECO) { if (!decoBad) { inDeco = data[p] !== 0; decoSeen = true; } }
        else if (x.type === X_TANK) {
          const v = B.u16le(data, p);
          if (v) { s.p = tenths ? v / 10 : v; if (pFirst == null) pFirst = s.p; pLast = s.p; }
        }
      }
      o += left;
      if (inDeco != null) { s.deco = inDeco; if (inDeco) decoSec += rate; }
      dive.samples.push(s);
    }
    if (o + 2 > size || data[o] !== 0xFD || data[o + 1] !== 0xFD) throw bad('the profile does not end where it should');
  }

  /* gases that were switched off and never breathed are left out; the ones typed in during the dive go last */
  const list = fixed.filter(g => g.on || g.used).concat(manual);
  let now = 0;
  for (const s of dive.samples) {
    if (!s.g) continue;
    const i = list.indexOf(s.g);
    delete s.g;
    /* starting on a gas other than the first in the list is not a switch */
    if (i !== now) { s.gas = i; now = i; if (s !== dive.samples[0]) switched = true; }
  }
  dive.gases = list.map(g => ({o2: g.o2, he: g.he}));
  dive.mode = kind === 2 ? 'gauge' : kind === 3 ? 'free' : loop ? 'ccr'
    : switched || list.some(g => g.used && g.he > 0) ? 'oc-tec' : 'oc-rec';
  if (pFirst != null) dive.tanks = [{p0: pFirst, p1: pLast}];
  if (decoSeen) dive.decoSec = decoSec;
  return dive;
}

DC.register({id: 'hw-ostc', brand: 'Heinrichs Weikamp', models: MODELS, match, gatt, download});

if (typeof module !== 'undefined') module.exports = {match, gatt, download, parseDive, listDives, openLink, timing, CMD, READY,
  TIO, tio, UBLOX, UBLOX_FIFO, CREDIT_MAX, CREDIT_LOW};
})(typeof window !== 'undefined' ? window : globalThis);
