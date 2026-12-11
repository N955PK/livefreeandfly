/* Cressi dive computers that talk over Bluetooth LE: Goa, Cartesio, Neon, Nepto, Leonardo 2.0, Donatello, Michelangelo, and
   Raffaello.

   Over Bluetooth the conversation is very plain. A command is one packet: a command byte and its arguments, with no framing
   and no checksum. The answer is a file sent in 512-byte blocks (the last one padded), followed by one packet that spells
   "EOT xmodem". The first two bytes of the file give its length. Who the computer is (serial number, model, firmware) is not
   asked for with a command: it is read from three extra characteristics.

   The logbook is one file, a row per dive with the oldest first. Each dive is then fetched by its number. The only checksum
   on this path is the one that closes each dive's header. */
(function(root){
'use strict';
const DC = root.SlateDC || require('./core.js');
const {B, C} = DC;

/* the number each model puts, in hexadecimal, at the front of its advertised name: "2_1A2B3C4D" is a Goa */
const MODELS = {1: 'Cartesio', 2: 'Goa', 3: 'Leonardo 2.0', 4: 'Donatello', 5: 'Michelangelo', 6: 'Raffaello', 9: 'Neon', 10: 'Nepto'};

/* where the identity is read from, and how many bytes each part has: serial (4) and model (1), firmware (2), and two bytes
   the log format does not use */
const ID_CHARS = [
  ['6e400003-b5a3-f393-e0a9-e50e24dc10b8', 5],
  ['6e400004-b5a3-f393-e0a9-e50e24dc10b8', 2],
  ['6e400005-b5a3-f393-e0a9-e50e24dc10b8', 2]
];

const CMD_LOGBOOK = 0x02, CMD_DIVE = 0x03;
const BLOCK = 512;
const END = B.cat(B.bytes('EOT xmodem'), new Uint8Array(6));
const FP = 6;

/* The computer needs a pause before each command or it tends to miss it. Kept here so a test can shorten it. */
const timing = {gap: 2000, timeout: 5000};

const UNEXPECTED = 'The dive computer sent something unexpected.';
const bad = why => { const e = new Error(UNEXPECTED); e.detail = why; return e; };

/* ---- the log format

   There are six generations of the format, told apart by the firmware number, and within each a different header for each
   kind of dive. Every number below is an offset into the dive's header; null means the header does not have that field. */
const SCUBA = 0, NITROX = 1, FREE = 2, GAUGE = 3, FREE_ADV = 5;

const L = (size, nsamples, rate, date, time, gases, surfP, max, avg, temp) => ({size, nsamples, rate, date, time, gases, surfP, max, avg, temp});
const scubaOld = (size, gases) => L(size, 10, null, 12, 20, gases, 30, 73, 75, 77);
const SCUBA_0 = scubaOld(90, [26, 28]);
const SCUBA_12 = scubaOld(92, [26, 28]);
const SCUBA_3 = scubaOld(92, [26, 28, 87]);
const SCUBA_4 = L(82, 10, 2, 4, 11, [17, 19, 21], 23, 66, 68, 70);
const SCUBA_5 = L(83, 2, null, 4, 11, [17, 19, 21], 23, 66, 68, 70);
const FREE_0 = L(34, 10, null, 12, 20, [], null, 23, null, 25);
const FREE_123 = L(38, 10, null, 12, 20, [], null, 23, null, 25);
const FREE_4 = L(27, 2, 10, 4, 11, [], null, 15, null, 17);
const GAUGE_0 = L(38, 10, null, 12, 20, [], 22, 24, 26, 28);
const GAUGE_123 = L(40, 10, null, 12, 20, [], 22, 24, 26, 28);
const GAUGE_4 = L(28, 2, 10, 4, 11, [], 13, 15, 17, 19);
const FREE_ADV_4 = L(28, 2, 10, 4, 22, [], null, 16, null, 18);

const set = (scuba, free, gauge, adv) => ({[SCUBA]: scuba, [NITROX]: scuba, [FREE]: free, [GAUGE]: gauge, [FREE_ADV]: adv || null});
const LAYOUTS = [
  set(SCUBA_0, FREE_0, GAUGE_0),
  set(SCUBA_12, FREE_123, GAUGE_123),
  set(SCUBA_12, FREE_123, GAUGE_123),
  set(SCUBA_3, FREE_123, GAUGE_123),
  set(SCUBA_4, FREE_4, GAUGE_4, FREE_ADV_4),
  set(SCUBA_5, FREE_4, GAUGE_4)
];

/* the sampling intervals a header can name, in milliseconds, counted from one */
const RATES = [500, 1000, 2000, 5000];

/* which generation of the log format a firmware writes, or -1 if it is not one we know */
function formatOf(fw){
  if (fw >= 161 && fw <= 165) return 0;
  if (fw >= 166 && fw <= 169) return 1;
  if (fw >= 170 && fw <= 179) return 2;
  if (fw >= 100 && fw <= 110) return 3;
  if (fw >= 200 && fw <= 299) return 4;
  if (fw >= 300) return 5;
  return -1;
}

/* the shape of a logbook row: its length and where the fingerprint sits in it, and where the same six bytes sit in the dive */
const rowOf = version => version >= 4 ? {len: 15, fp: 3, diveFp: 4} : {len: 23, fp: 17, diveFp: 12};

/* Turns one dive as downloaded into a dive for Slate. `mode` is the kind of dive, which only the logbook row records. */
function parse(data, mode, version, info){
  const set = LAYOUTS[version];
  const lay = set && set[mode];
  if (!lay) throw bad('no layout for format ' + version + ', dive mode ' + mode);
  if (data.length < lay.size) throw bad('dive shorter than its header');

  /* the header ends with its own checksum; nothing else on this path would catch a damaged transfer */
  if (B.u16le(data, lay.size - 2) !== C.crc16ccitt(data.subarray(0, lay.size - 2), 0xFFFF, 0))
    throw new Error('A dive did not arrive intact. Please try again.');

  const at = o => B.u16le(data, o);
  const d = lay.date;
  const start = B.stamp(at(d), data[d + 2], data[d + 3], data[d + 4], data[d + 5]);
  if (!start) throw bad('impossible date');

  const scuba = mode === SCUBA || mode === NITROX;
  const dive = {
    fp: B.hex(data.subarray(d, d + FP)),
    start,
    duration: at(lay.time),
    maxDepth: at(lay.max) / 10,
    tMin: at(lay.temp) / 10,
    mode: scuba ? 'oc-rec' : mode === GAUGE ? 'gauge' : 'free'
  };
  if (lay.avg != null) dive.avgDepth = at(lay.avg) / 10;
  if (lay.surfP != null) dive.surfP = at(lay.surfP) / 1000;

  /* each gas is two bytes with the oxygen percentage in the second; the list ends at the first that is empty */
  const gases = [];
  for (const o of lay.gases) {
    const o2 = data[o + 1];
    if (!o2) break;
    gases.push({o2, he: 0});
  }
  if (gases.length) dive.gases = gases;
  if (info) {
    if (info.serial) dive.serial = info.serial;
    if (info.fw) dive.fw = info.fw;
  }

  let step = mode === FREE ? 2000 : 5000;
  if (lay.rate != null) {
    const r = data[lay.rate];
    if (r < 1 || r > RATES.length) throw bad('sample rate ' + r);
    step = RATES[r - 1];
  }

  /* The profile is a run of 16-bit words. The low two bits say what a word is; the rest is its value. A depth (or a stretch
     at the surface) closes a sample; a temperature belongs to the sample that follows it. In a scuba depth word the bits
     above the depth name the gas being breathed. */
  const count = at(lay.nsamples);
  const tail = mode === FREE_ADV ? 13 : 0;      // the statistics that follow the profile of an advanced freedive
  const depthBits = version < 4 ? 0x07FF : 0x0FFF;
  const gasBits = version < 3 ? 0x0800 : 0x1800;
  const samples = [];
  let ms = 0, temp = null, gas = 0, lastGas = -1;
  for (let i = 0, o = lay.size; i < count; i++, o += 2) {
    if (o + 2 + tail > data.length) throw bad('profile runs past the end of the dive');
    const word = at(o), kind = word & 3, v = word >> 2;
    let depth;
    if (kind === 3) { temp = v; continue; }
    if (kind === 0) {
      depth = v & 0x07FF; gas = (v & gasBits) >> 11; ms += step;
    } else if (kind === 1) {
      depth = v & depthBits; ms += step;
    } else {
      /* time at the surface, in seconds: mark where it begins as well as where it ends, so the profile shows a flat line */
      let wait = v * 1000;
      if (wait > step) { wait -= step; ms += step; samples.push({t: ms / 1000, d: 0}); }
      ms += wait; depth = 0;
    }
    const s = {t: ms / 1000, d: depth / 10};
    if (temp != null) { s.temp = temp / 10; temp = null; }
    if (scuba && gas !== lastGas) {
      if (gas < gases.length) s.gas = gas;
      lastGas = gas;
    }
    samples.push(s);
  }
  dive.samples = samples;
  return dive;
}

/* ---- talking to the computer */

/* reads the file that answers a command */
async function fetchFile(io, onPart){
  let spare = new Uint8Array(0);
  const block = async () => {
    const parts = [spare]; let n = spare.length;
    while (n < BLOCK) { const p = await io.read(timing.timeout); parts.push(p); n += p.length; }
    const all = B.cat(...parts);
    spare = all.subarray(BLOCK);
    return all.subarray(0, BLOCK);
  };
  const first = await block();
  const size = B.u16le(first, 0);
  const out = new Uint8Array(size);
  let got = Math.min(size, BLOCK - 2);
  out.set(first.subarray(2, 2 + got));
  while (got < size) {
    const b = await block(), k = Math.min(size - got, BLOCK);
    out.set(b.subarray(0, k), got); got += k;
    if (onPart) onPart(got, size);
  }
  const end = spare.length ? spare : await io.read(timing.timeout);
  const padded = new Uint8Array(END.length);
  padded.set(end.subarray(0, END.length));
  if (!B.eq(padded, END)) throw bad('transfer did not end as expected: ' + B.hex(end));
  return out;
}

async function command(io, cmd, args, onPart){
  await io.sleep(timing.gap);
  await io.write(Uint8Array.from([cmd, ...args]));
  return fetchFile(io, onPart);
}

async function identity(io){
  const parts = [];
  for (const [uuid, n] of ID_CHARS) {
    const v = await io.getValue(uuid);
    if (!v || v.length < n) throw bad('identity value too short');
    parts.push(Uint8Array.from(v).subarray(0, n));
  }
  return B.cat(...parts);
}

function match(dev){
  const m = /^([0-9a-f]+)_[0-9a-f]*$/i.exec(String(dev && dev.name || ''));
  if (!m) return null;
  /* the model number is written without leading zeros */
  const hex = m[1].toLowerCase();
  for (const k of Object.keys(MODELS)) if (Number(k).toString(16) === hex) return MODELS[k];
  return null;
}

async function download(io, ctx){
  await io.sleep(100);
  io.purge();

  ctx.progress('Reading the dive computer…');
  const id = await identity(io);
  const fwNum = B.u16le(id, 5);
  const info = {serial: String(B.u32le(id, 0)), fw: String(fwNum)};
  ctx.log('Cressi id ' + B.hex(id) + ': model ' + id[4] + ', firmware ' + fwNum + ', serial ' + info.serial);
  const version = formatOf(fwNum);
  if (version < 0) throw new Error('This dive computer has firmware Slate does not know yet (' + fwNum + ').');
  const row = rowOf(version);

  ctx.progress('Reading the logbook…');
  const book = await command(io, CMD_LOGBOOK, [0]);
  ctx.log('Logbook: ' + book.length + ' bytes, format ' + version);

  /* the newest dive is the last row; walk back until an empty row or a dive Slate already has */
  const todo = [];
  for (let o = book.length - row.len; o >= 0; o -= row.len) {
    const number = B.u16le(book, o);
    if (!number) break;
    const fp = book.subarray(o + row.fp, o + row.fp + FP);
    if (ctx.known(B.hex(fp))) break;
    todo.push({number, mode: book[o + 2], fp});
  }
  ctx.log(todo.length + ' new dive(s)');

  for (let i = 0; i < todo.length; i++) {
    if (ctx.cancelled()) return;
    const e = todo[i];
    ctx.progress('Downloading dive ' + (i + 1) + ' of ' + todo.length + '…');
    /* the dive is asked for by its number, high byte first */
    const data = await command(io, CMD_DIVE, [e.number >> 8, e.number & 255]);
    ctx.log('Dive ' + e.number + ': ' + data.length + ' bytes, mode ' + e.mode);
    if (data.length < row.diveFp + FP || B.u16le(data, 0) !== e.number || !B.eq(data.subarray(row.diveFp, row.diveFp + FP), e.fp))
      throw bad('dive ' + e.number + ' does not match its logbook row');
    await ctx.dive(parse(data, e.mode, version, info));
  }
}

DC.register({
  id: 'cressi',
  brand: 'Cressi',
  models: Object.values(MODELS),
  match,
  download
});

if (typeof module !== 'undefined') module.exports = {match, parse, formatOf, rowOf, fetchFile, timing, LAYOUTS, ID_CHARS, MODELS};
})(typeof window !== 'undefined' ? window : globalThis);
