/* Self-test for the Heinrichs Weikamp OSTC reader: runs download() against a simulated computer, written from the computer's
   side of the conversation, over both kinds of Bluetooth link. Run with `node hw-ostc.test.js`; prints `ok`. */
'use strict';
const assert = require('assert');
const DC = require('../../dc/core.js');
const drv = require('../../dc/hw-ostc.js');
const {B} = DC;
const {CMD, READY, TIO, tio, UBLOX, UBLOX_FIFO} = drv;

drv.timing.settle = 0; drv.timing.timeout = 300; drv.timing.credit = 100;

/* ---- building a logbook by hand */
const u16 = v => [v & 255, v >> 8 & 255], u24 = v => [v & 255, v >> 8 & 255, v >> 16 & 255];

/* one sample: depth in centimetres, the event bits with the bytes they announce, then the extra values that are due */
function sample(cm, extra = [], events = 0, eventData = []){
  const ev = events ? (events >> 8 ? [events & 0x7F | 0x80, events >> 8] : [events & 0x7F]) : [];
  const body = [...ev, ...eventData, ...extra];
  return [...u16(cm), body.length | (events ? 0x80 : 0), ...body];
}
/* a dive as the computer sends it: the 256-byte header and the profile */
function makeDive(o){
  const h = new Uint8Array(256);
  const put = (at, bytes) => h.set(bytes, at);
  put(2, [0x10, 0x20, 0x00, 0x40, 0x30, 0x00]);
  h[8] = o.version;
  put(12, o.date);
  put(17, u16(o.max)); put(19, [...u16(o.min), o.sec]); put(22, u16(o.temp & 0xFFFF)); put(24, u16(o.atm));
  (o.gases || []).forEach((g, i) => put(28 + 4 * i, [g[0], g[1], 0, g[2]]));
  put(48, o.fw);
  h[70] = o.sal; put(73, u16(o.avg)); put(75, u16(o.dur)); put(77, o.gf || [0, 0]); h[79] = o.model; put(80, u16(o.number)); h[82] = o.mode;

  let p;
  if (o.samples) {
    const body = [o.rate, o.extras.length, ...o.extras.flat(), ...o.samples.flat(), ...(o.noEnd ? [0x00, 0x00] : [0xFD, 0xFD])];
    /* the header counts three bytes more than are sent; the OSTC 4 kind does not count them in the profile itself */
    const sent = 3 + body.length;
    put(9, u24(sent + 3));
    p = [...u24(o.hwos4 ? sent : sent + 3), ...body];
  } else { put(9, u24(5)); p = [0xFD, 0xFD]; }
  return {header: h, profile: Uint8Array.from(p), fp: B.hex(h.subarray(12, 17))};
}

const TEMP = [0, 2], DECO = [1, 2], TANK = [6, 2];

/* newest: nitrox with a switch to a deco gas, a stop, and a transmitter */
const diveA = makeDive({version: 0x24, date: [26, 5, 28, 14, 26], max: 3120, min: 49, sec: 0, temp: 184, atm: 1013,
  gases: [[32, 0, 1], [50, 0, 3], [21, 0, 0], [18, 45, 0], [100, 0, 0]], fw: [3, 10], sal: 3, avg: 1400, dur: 2990,
  gf: [40, 85], model: 1, number: 12, mode: 0, rate: 10, extras: [[...TEMP, 2], [...DECO, 2], [...TANK, 1]],
  samples: [
    sample(500, [...u16(200)]),
    sample(1500, [...u16(195), 0, 30, ...u16(190)]),
    sample(3120, [...u16(180)]),
    sample(2000, [...u16(184), 6, 3, ...u16(170)]),
    sample(600, [...u16(160)], 0x20, [2]),
    sample(300, [...u16(190), 0, 99, ...u16(150)])
  ]});
/* older format, where the clock is the end of the dive; air, fresh water, below freezing, a bookmark */
const diveB = makeDive({version: 0x23, date: [26, 5, 27, 10, 45], max: 1210, min: 30, sec: 12, temp: -15, atm: 980,
  gases: [[21, 0, 1]], fw: [2, 7], sal: 0, avg: 800, dur: 1830, model: 0, number: 11, mode: 0, rate: 2, extras: [[...TEMP, 1]],
  samples: [sample(400, [...u16(40)]), sample(1210, [...u16(0xFFF1)], 0x06), sample(200, [...u16(30)])]});
const diveC = makeDive({version: 0x24, date: [26, 5, 20, 9, 0], max: 900, min: 20, sec: 0, temp: 200, atm: 1000,
  gases: [[21, 0, 1]], fw: [3, 10], sal: 3, avg: 500, dur: 1200, model: 0, number: 10, mode: 0});

/* the OSTC 4 kind: a rebreather dive with a diluent switch and a bailout, then one whose profile lost its end mark */
const FW4 = u16(1 << 11 | 2 << 6 | 3 << 1);
const diveX = makeDive({version: 0x24, hwos4: true, date: [26, 6, 2, 8, 5], max: 4550, min: 61, sec: 30, temp: 121, atm: 1005,
  gases: [[10, 50, 1], [21, 35, 2], [50, 0, 0], [0, 0, 0], [0, 0, 0]], fw: FW4, sal: 0, avg: 2500, dur: 3700, gf: [30, 70],
  model: 1, number: 7, mode: 1, rate: 20, extras: [[...DECO, 1]],
  samples: [
    sample(1000, [0, 60]),
    sample(4550, [12, 2], 0x20, [7]),
    sample(2000, [9, 4], 0x100, [21, 0]),
    sample(100, [0, 5], 0x40, [130])
  ]});
const diveY = makeDive({version: 0x24, hwos4: true, date: [26, 6, 1, 16, 40], max: 1800, min: 40, sec: 0, temp: 150, atm: 1005,
  gases: [[21, 0, 1]], fw: FW4, sal: 3, avg: 900, dur: 2400, model: 2, number: 9, mode: 2, rate: 10, extras: [],
  samples: [sample(900), sample(1800)], noEnd: true});
const diveZ = makeDive({version: 0x24, hwos4: true, date: [26, 5, 30, 12, 0], max: 600, min: 2, sec: 5, temp: 220, atm: 1005,
  gases: [[21, 0, 1]], fw: FW4, sal: 3, avg: 300, dur: 125, model: 0, number: 5, mode: 3, rate: 1, extras: [],
  samples: [sample(300), sample(600), sample(100)]});

/* ---- the simulated computer */
const chr = (uuid, ...props) => ({uuid, props});
const SERVICES = {
  /* credits written to 0003 and announced on 0004 */
  tioA: [{uuid: '0000180a-0000-1000-8000-00805f9b34fb', chars: [chr('00002a29-0000-1000-8000-00805f9b34fb', 'read')]},
    {uuid: TIO, chars: [chr(tio(1), 'writeNoResponse'), chr(tio(2), 'notify'), chr(tio(3), 'write'), chr(tio(4), 'indicate')]}],
  /* the other way around */
  tioB: [{uuid: TIO, chars: [chr(tio(1), 'writeNoResponse'), chr(tio(2), 'notify'), chr(tio(3), 'indicate'), chr(tio(4), 'write')]}],
  ublox: [{uuid: UBLOX, chars: [chr(UBLOX_FIFO, 'write', 'writeNoResponse', 'notify'),
    chr('2456e1b9-26e2-8f83-e744-f34f01e9d704', 'write', 'writeNoResponse', 'notify')]}]
};

function simulate(o){
  const ch = DC.channel(SERVICES[o.link], DC.drivers.find(d => d.id === 'hw-ostc'));
  assert(ch, 'a channel is found');
  const credits = ch.notify.length === 2;
  const sim = {ch, seen: [], grants: 0, peak: 0, exited: false};
  let state = 'cmd', owed = 0, phone = 0;
  const queue = [];
  const flush = () => {
    while (queue.length && (!credits || owed > 0)) { if (credits) owed--; port.feed(queue.shift(), credits ? ch.notify[1] : ch.notify[0]); }
  };
  const send = bytes => { const b = Uint8Array.from(bytes); for (let i = 0; i < b.length; i += 20) queue.push(b.slice(i, i + 20)); flush(); };
  const allow = () => { if (credits && phone === 0 && !o.mute) { phone = 3; port.feed(Uint8Array.from([3]), ch.notify[0]); } };

  const book = () => {
    const size = o.compact === false ? 256 : 16, out = new Uint8Array(256 * size).fill(0xFF);
    for (const [slot, d] of Object.entries(o.slots)) {
      if (size === 256) out.set(d.header, slot * 256);
      else out.set([...d.header.subarray(9, 12), ...d.header.subarray(12, 22), ...d.header.subarray(80, 82), d.header[8]], slot * 16);
    }
    return out;
  };
  function handle(x){
    if (state === 'arg') {
      state = 'cmd';
      const d = o.slots[x], head = Uint8Array.from(d.header);
      if (o.glitch === 'header') head[14] ^= 0x01;
      send([...head, ...d.profile, o.glitch === 'ready' ? 0x00 : READY]);
      return;
    }
    sim.seen.push(x);
    if (x === CMD.INIT) send([x, READY]);
    else if (x === CMD.HARDWARE2 && o.hw2) send([x, ...o.hw2, READY]);
    else if (x === CMD.HARDWARE && o.hw1 != null) send([x, o.hw1, READY]);
    else if (x === CMD.IDENTITY) { const v = new Uint8Array(64).fill(0x20); v.set([...u16(o.serial), ...o.fw]); send([x, ...v, READY]); }
    else if (x === CMD.COMPACT && o.compact !== false) send([x, ...book(), READY]);
    else if (x === CMD.HEADER) send([x, ...book(), READY]);
    else if (x === CMD.DIVE) { send([o.glitch === 'echo' ? 0x55 : x]); state = 'arg'; }
    else if (x === CMD.EXIT) { sim.exited = true; send([x]); }
    else send([READY]);
  }
  const port = new DC.Port(async (b, opt) => {
    if (credits && opt.char && opt.char !== ch.write) {
      assert.strictEqual(opt.char, o.link === 'tioA' ? tio(3) : tio(4), 'credits are granted on the writable credit characteristic');
      assert(opt.response, 'credits are written with a response');
      assert.strictEqual(b.length, 1);
      owed += b[0]; sim.grants++; sim.peak = Math.max(sim.peak, owed);
      assert(owed <= 255, 'never more than 255 credits outstanding');
      flush();
      return;
    }
    assert(!opt.char, 'data goes to the main characteristic');
    assert(b.length <= 20, 'packets are at most 20 bytes');
    if (credits) { assert(phone > 0, 'the phone only sends when it has a credit'); phone--; }
    for (const x of b) handle(x);
    allow();
  }, {name: o.name});
  sim.port = port;
  /* stale bytes from before, and the first credits, are already waiting when the download starts */
  if (o.stale) port.feed(Uint8Array.from([0x4D, 0x4D]), credits ? ch.notify[1] : ch.notify[0]);
  allow();
  return sim;
}

async function run(o, known = () => false, cancelAfter = Infinity){
  const sim = simulate(o), dives = [], lines = [], log = [];
  let failed = null;
  try {
    await drv.download(sim.port, {model: drv.match({name: o.name}), known, dive: d => dives.push(d), progress: t => lines.push(t),
      log: t => log.push(t), cancelled: () => dives.length >= cancelAfter});
  } catch (e) { failed = e; }
  return {sim, dives, lines, log, failed, fetched: sim.seen.filter(x => x === CMD.DIVE).length};
}

const OSTC3 = {name: 'OSTC3#1234', hw2: [0x00, 0x1A, 0x00, 0x00, 0x1A], serial: 1234, fw: [3, 10], slots: {0: diveA, 255: diveB, 254: diveC}};
const OSTC4 = {name: 'OSTC4-00321', link: 'ublox', hw2: [0x00, 0x3B, 0x00, 0x00, 0x43], serial: 321, fw: FW4, slots: {0: diveZ, 1: diveY, 2: diveX}};

(async () => {
  /* recognising one */
  assert.strictEqual(drv.match({name: 'OSTC4-00321'}), 'OSTC 4');
  assert.strictEqual(drv.match({name: 'ostc5-1'}), 'OSTC 5');
  assert.strictEqual(drv.match({name: 'OSTC3#1234'}), 'OSTC 3');
  assert.strictEqual(drv.match({name: 'OSTCs 5550'}), 'OSTC Sport');
  assert.strictEqual(drv.match({name: 'OSTC+ 7'}), 'OSTC Plus');
  assert.strictEqual(drv.match({name: 'OSTC 77'}), 'OSTC');
  assert.strictEqual(drv.match({name: 'FROG 12'}), null);
  assert.strictEqual(drv.match({name: 'My OSTC'}), null);
  assert.strictEqual(drv.match({name: ''}), null);
  assert.strictEqual(DC.pick({name: 'OSTC 2-123', services: []}).driver.id, 'hw-ostc');

  /* the channel, for each arrangement */
  assert.deepStrictEqual(drv.gatt(SERVICES.tioA), {service: TIO, write: tio(1), notify: [tio(4), tio(2)]});
  assert.deepStrictEqual(drv.gatt(SERVICES.tioB), {service: TIO, write: tio(1), notify: [tio(3), tio(2)]});
  assert.deepStrictEqual(drv.gatt(SERVICES.ublox), {service: UBLOX, write: UBLOX_FIFO, notify: [UBLOX_FIFO]});
  assert.strictEqual(drv.gatt([{uuid: TIO, chars: [chr(tio(1), 'write')]}]), null);

  /* a whole download over Terminal I/O, in both arrangements of the credit characteristics */
  for (const link of ['tioA', 'tioB']) {
    const r = await run({...OSTC3, link, stale: true});
    assert.ifError(r.failed);
    assert.strictEqual(r.dives.length, 3);
    assert(r.sim.exited, 'the computer is told the download is over');
    assert(r.sim.grants >= 2, 'credits are topped up as they are used');
    assert(r.sim.peak <= 254);
    assert.deepStrictEqual(r.lines, ['Reading the logbook…', 'Downloading dive 1 of 3…', 'Downloading dive 2 of 3…', 'Downloading dive 3 of 3…']);

    const [a, b, c] = r.dives;
    assert.strictEqual(a.fp, '1a051c0e1a');
    assert.strictEqual(a.start, '2026-05-28T14:26');
    assert.strictEqual(a.duration, 2940);
    assert.strictEqual(a.maxDepth, 31.2);
    assert.strictEqual(a.avgDepth, 14);
    assert.strictEqual(a.tMin, 18.4);
    assert.strictEqual(a.surfP, 1.013);
    assert.strictEqual(a.water, 'salt');
    assert.deepStrictEqual(a.gf, [40, 85]);
    assert.strictEqual(a.serial, '1234');
    assert.strictEqual(a.fw, '3.10');
    assert.strictEqual(a.mode, 'oc-tec');
    assert.deepStrictEqual(a.gases, [{o2: 32, he: 0}, {o2: 50, he: 0}]);
    assert.deepStrictEqual(a.tanks, [{p0: 200, p1: 150}]);
    assert.strictEqual(a.decoSec, 20);
    assert.deepStrictEqual(a.samples, [
      {t: 10, d: 5, p: 200},
      {t: 20, d: 15, temp: 19.5, p: 190, deco: false},
      {t: 30, d: 31.2, p: 180, deco: false},
      {t: 40, d: 20, temp: 18.4, p: 170, deco: true},
      {t: 50, d: 6, p: 160, deco: true, gas: 1},
      {t: 60, d: 3, temp: 19, p: 150, deco: false}
    ]);

    assert.strictEqual(b.start, '2026-05-27T10:15');
    assert.strictEqual(b.duration, 1812);
    assert.strictEqual(b.maxDepth, 12.1);
    assert.strictEqual(b.tMin, -1.5);
    assert.strictEqual(b.water, 'fresh');
    assert.strictEqual(b.gf, undefined);
    assert.strictEqual(b.mode, 'oc-rec');
    assert.strictEqual(b.fw, '2.07');
    assert.deepStrictEqual(b.gases, [{o2: 21, he: 0}]);
    assert.strictEqual(b.tanks, undefined);
    assert.strictEqual(b.decoSec, undefined);
    assert.deepStrictEqual(b.samples, [{t: 2, d: 4, temp: 4}, {t: 4, d: 12.1, temp: -1.5}, {t: 6, d: 2, temp: 3}]);

    assert.strictEqual(c.start, '2026-05-20T09:00');
    assert.deepStrictEqual(c.samples, []);
  }

  /* stopping at a dive Slate already has, before anything of it is fetched */
  let r = await run({...OSTC3, link: 'tioA'}, fp => fp === diveC.fp);
  assert.ifError(r.failed);
  assert.deepStrictEqual(r.dives.map(d => d.fp), [diveA.fp, diveB.fp]);
  assert.strictEqual(r.fetched, 2);
  r = await run({...OSTC3, link: 'tioA'}, fp => fp === diveA.fp);
  assert.ifError(r.failed);
  assert.strictEqual(r.dives.length, 0);
  assert.strictEqual(r.fetched, 0);
  assert(r.sim.exited);

  /* the person closing the dialog */
  r = await run({...OSTC3, link: 'tioA'}, () => false, 1);
  assert.ifError(r.failed);
  assert.strictEqual(r.dives.length, 1);
  assert(r.sim.exited);

  /* The link has no checksum. What stands in for one: the repeated command, the ready byte, and the dive's header having
     to match its logbook entry. Each, when damaged, must stop the download. */
  for (const glitch of ['echo', 'ready', 'header']) {
    r = await run({...OSTC3, link: 'tioA', glitch});
    assert(r.failed, glitch + ' is noticed');
    assert.strictEqual(r.failed.message, 'The dive computer sent something unexpected.');
    assert.strictEqual(r.dives.length, 0);
  }

  /* a computer that never lets the phone send */
  r = await run({...OSTC3, link: 'tioA', mute: true});
  assert(r.failed && /not accepting/.test(r.failed.message));

  /* the OSTC 4 kind over the u-blox service: no credits, slots in order, little-endian firmware */
  r = await run(OSTC4);
  assert.ifError(r.failed);
  assert.strictEqual(r.sim.grants, 0);
  assert.deepStrictEqual(r.dives.map(d => d.fp), [diveX.fp, diveY.fp, diveZ.fp]);
  const [x, y, z] = r.dives;
  assert.strictEqual(x.mode, 'ccr');
  assert.strictEqual(x.fw, '1.2.3');
  assert.strictEqual(x.serial, '321');
  assert.strictEqual(x.duration, 3690);
  assert.strictEqual(x.maxDepth, 45.5);
  assert.strictEqual(x.water, 'fresh');
  assert.deepStrictEqual(x.gf, [30, 70]);
  assert.deepStrictEqual(x.gases, [{o2: 10, he: 50}, {o2: 21, he: 35}, {o2: 21, he: 0}]);
  assert.strictEqual(x.decoSec, 40);
  assert.deepStrictEqual(x.samples, [
    {t: 20, d: 10, deco: false},
    {t: 40, d: 45.5, deco: true, gas: 1},
    {t: 60, d: 20, deco: true, gas: 2},
    {t: 80, d: 1, deco: false}
  ]);
  /* a profile without its end mark is not trusted: the dive is kept from its header alone */
  assert.strictEqual(y.mode, 'gauge');
  assert.strictEqual(y.maxDepth, 18);
  assert.deepStrictEqual(y.samples, []);
  assert(r.log.some(t => /no end mark/.test(t)));
  assert.strictEqual(z.mode, 'free');
  assert.strictEqual(z.duration, 125);
  assert.deepStrictEqual(z.samples.map(s => s.d), [3, 6, 1]);

  /* old firmware: no long hardware answer, no short logbook */
  r = await run({...OSTC3, link: 'tioB', hw2: null, hw1: 0x0A, compact: false}, fp => fp === diveC.fp);
  assert.ifError(r.failed);
  assert(r.sim.seen.includes(CMD.HARDWARE) && r.sim.seen.includes(CMD.HEADER));
  assert.deepStrictEqual(r.dives.map(d => d.fp), [diveA.fp, diveB.fp]);
  assert.strictEqual(r.dives[0].samples.length, 6);

  /* the parser on its own: a profile that stops short is refused */
  const cut = B.cat(diveA.header, diveA.profile.subarray(0, diveA.profile.length - 4), Uint8Array.from([0xFD, 0xFD]));
  assert.throws(() => drv.parseDive(cut, {model: 0x1A, serial: 1}), /unexpected/);
  assert.throws(() => drv.parseDive(diveA.header.subarray(0, 100), {model: 0}), /unexpected/);

  console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
