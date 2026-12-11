/* Self-test for the Cressi reader: a simulated computer, written from the device's side of the protocol, is downloaded
   through a SlateDC.Port and the dives that come out are checked against the bytes that went in. */
'use strict';
const assert = require('assert');
const DC = require('../../dc/core.js');
const drv = require('../../dc/cressi.js');
const {B, C} = DC;
const driver = DC.drivers.find(d => d.id === 'cressi');
drv.timing.gap = 0; drv.timing.timeout = 300;

/* ---- building log bytes by hand */
const put16 = (a, o, v) => { a[o] = v & 255; a[o + 1] = v >> 8; };
const word = (kind, value) => [(value << 2 | kind) & 255, (value << 2 | kind) >> 8 & 255];
const depth = (dm, gas = 0) => word(0, dm | gas << 11);
const freeDepth = dm => word(1, dm);
const surface = sec => word(2, sec);
const temp = t10 => word(3, t10);
const date = (a, o, y, mo, d, h, mi) => { put16(a, o, y); a[o + 2] = mo; a[o + 3] = d; a[o + 4] = h; a[o + 5] = mi; };

/* a dive: a header of `size` bytes closed by its checksum, then the profile words, then any trailer */
function makeDive(size, fill, words, trailer = []) {
  const h = new Uint8Array(size);
  fill(h);
  put16(h, size - 2, C.crc16ccitt(h.subarray(0, size - 2), 0xFFFF, 0));
  return B.cat(h, Uint8Array.from(words.flat()), Uint8Array.from(trailer));
}
/* a logbook row for a dive, in the old (23-byte) or new (15-byte) shape */
function makeRow(version, number, mode, dive) {
  const r = drv.rowOf(version), row = new Uint8Array(r.len).fill(0x5A);
  put16(row, 0, number); row[2] = mode;
  row.set(dive.subarray(r.diveFp, r.diveFp + 6), r.fp);
  return row;
}

/* ---- the simulated computer */
function simulate(opt) {
  const sent = [];
  const idBytes = B.cat(Uint8Array.from([opt.serial & 255, opt.serial >> 8 & 255, opt.serial >> 16 & 255, opt.serial >>> 24, opt.model]),
    Uint8Array.from([opt.fw & 255, opt.fw >> 8]), Uint8Array.from([0x11, 0x22]));
  const values = {[drv.ID_CHARS[0][0]]: idBytes.subarray(0, 5), [drv.ID_CHARS[1][0]]: idBytes.subarray(5, 7), [drv.ID_CHARS[2][0]]: idBytes.subarray(7, 9)};
  let port;
  /* a file goes out as its length, its bytes, padding to a whole number of 512-byte blocks, and the end marker */
  const sendFile = file => {
    const body = B.cat(Uint8Array.from([file.length & 255, file.length >> 8]), file);
    const padded = new Uint8Array(Math.ceil(body.length / 512) * 512).fill(0xEE);
    padded.set(body);
    for (let o = 0; o < padded.length; o += 20) port.feed(padded.slice(o, Math.min(padded.length, o + 20)));
    port.feed(opt.badEnd ? B.bytes('EOT xmodeX\0\0\0\0\0\0') : B.bytes('EOT xmodem\0\0\0\0\0\0'));
  };
  port = new DC.Port(async bytes => {
    sent.push(B.hex(bytes));
    if (bytes.length === 2 && bytes[0] === 0x02 && bytes[1] === 0) return sendFile(B.cat(...opt.dives.map(d => d.row)));
    if (bytes.length === 3 && bytes[0] === 0x03) {
      const d = opt.dives.find(x => x.number === (bytes[1] << 8 | bytes[2]));
      if (d) return sendFile(d.data);
    }
    /* anything else: stay silent, as a computer that did not understand would */
  }, {name: opt.name, getValue: async u => values[u]});
  return {port, sent};
}
async function run(opt, known = [], cancelAfter = Infinity) {
  const sim = simulate(opt), dives = [], lines = [];
  const ctx = {model: driver.match({name: opt.name}), known: fp => known.includes(fp), dive: d => { dives.push(d); },
    progress: t => lines.push(t), log: () => {}, cancelled: () => dives.length >= cancelAfter};
  await driver.download(sim.port, ctx);
  return {dives, sent: sim.sent, lines};
}
const rejects = async (p, re) => { let err = null; try { await p; } catch (e) { err = e; } assert(err, 'should have failed'); if (re) assert.match(err.message, re); return err; };

(async () => {
  /* ---- recognising the computers by name */
  const names = {'1_ABCD1234': 'Cartesio', '2_0f3c': 'Goa', '3_1': 'Leonardo 2.0', '4_FFFF': 'Donatello', '5_00AA': 'Michelangelo',
    '6_12': 'Raffaello', '9_BEEF': 'Neon', 'A_1234': 'Nepto', 'a_99ff': 'Nepto', '2_': 'Goa'};
  for (const n in names) assert.strictEqual(driver.match({name: n}), names[n], n);
  for (const n of ['', 'Goa', '7_1234', '8_1234', '10_1234', '02_1234', '2_12G4', '2-1234', '2_1234 ', 'B_1234', 'x2_1234', '2'])
    assert.strictEqual(driver.match({name: n}), null, n);
  assert.strictEqual(DC.pick({name: '9_BEEF'}).driver.id, 'cressi');

  /* ---- an older Goa (firmware 172, format 2): 23-byte logbook rows, two gases, no sample rate in the header */
  const nitrox = makeDive(92, h => {
    put16(h, 0, 7); put16(h, 10, 9); date(h, 12, 2025, 8, 14, 9, 41); put16(h, 20, 2460);
    h[27] = 32; h[29] = 50; put16(h, 30, 1013); put16(h, 73, 312); put16(h, 75, 187); put16(h, 77, 184);
  }, [temp(221), depth(52), depth(180), temp(190), depth(312), depth(210, 1), surface(3), surface(12), depth(45, 1)]);
  const free = makeDive(38, h => {
    put16(h, 0, 8); put16(h, 10, 4); date(h, 12, 2025, 8, 15, 16, 5); put16(h, 20, 95); put16(h, 23, 143); put16(h, 25, 205);
  }, [temp(230), freeDepth(60), freeDepth(143), surface(40)]);
  const goa = {name: '2_1A2B3C4D', serial: 0x00BC614E, model: 2, fw: 172, dives: [
    {number: 7, data: nitrox, row: makeRow(2, 7, 1, nitrox)},
    {number: 8, data: free, row: makeRow(2, 8, 2, free)}]};

  let r = await run(goa);
  assert.deepStrictEqual(r.sent, ['0200', '030008', '030007']);        // logbook, then newest dive first, number high byte first
  assert.strictEqual(r.dives.length, 2);
  let [f, n] = r.dives;
  assert.strictEqual(f.fp, 'e907080f1005'); assert.strictEqual(f.start, '2025-08-15T16:05');
  assert.strictEqual(f.mode, 'free'); assert.strictEqual(f.duration, 95); assert.strictEqual(f.maxDepth, 14.3); assert.strictEqual(f.tMin, 20.5);
  assert.strictEqual(f.gases, undefined); assert.strictEqual(f.surfP, undefined); assert.strictEqual(f.avgDepth, undefined);
  assert.deepStrictEqual(f.samples, [{t: 2, d: 6, temp: 23}, {t: 4, d: 14.3}, {t: 6, d: 0}, {t: 44, d: 0}]);

  assert.strictEqual(n.fp, 'e907080e0929'); assert.strictEqual(n.start, '2025-08-14T09:41');
  assert.strictEqual(n.mode, 'oc-rec'); assert.strictEqual(n.duration, 2460); assert.strictEqual(n.maxDepth, 31.2);
  assert.strictEqual(n.avgDepth, 18.7); assert.strictEqual(n.tMin, 18.4); assert.strictEqual(n.surfP, 1.013);
  assert.deepStrictEqual(n.gases, [{o2: 32, he: 0}, {o2: 50, he: 0}]);
  assert.strictEqual(n.serial, '12345678'); assert.strictEqual(n.fw, '172');
  assert.strictEqual(n.tanks, undefined);                               // the format has no tank pressure
  assert.deepStrictEqual(n.samples, [
    {t: 5, d: 5.2, temp: 22.1, gas: 0}, {t: 10, d: 18}, {t: 15, d: 31.2, temp: 19}, {t: 20, d: 21, gas: 1},
    {t: 23, d: 0}, {t: 28, d: 0}, {t: 35, d: 0}, {t: 40, d: 4.5}]);
  assert(r.lines.includes('Downloading dive 2 of 2…'));

  /* stopping at a dive Slate already has: the older one is not even asked for */
  r = await run(goa, ['e907080e0929']);
  assert.deepStrictEqual(r.sent, ['0200', '030008']); assert.strictEqual(r.dives.length, 1);
  r = await run(goa, ['e907080f1005']);
  assert.deepStrictEqual(r.sent, ['0200']); assert.strictEqual(r.dives.length, 0);
  /* closing the dialog stops between dives */
  r = await run(goa, [], 1);
  assert.strictEqual(r.dives.length, 1);
  /* an empty row ends the logbook */
  const blank = new Uint8Array(23);
  r = await run({...goa, dives: [goa.dives[0], {number: 0, data: free, row: blank}, goa.dives[1]]});
  assert.strictEqual(r.dives.length, 1);

  /* a damaged header checksum is refused */
  const broken = nitrox.slice(); broken[74] ^= 0x01;
  await rejects(run({...goa, dives: [{number: 7, data: broken, row: makeRow(2, 7, 1, broken)}]}), /did not arrive intact/);
  const brokenCrc = nitrox.slice(); brokenCrc[91] ^= 0x80;
  await rejects(run({...goa, dives: [{number: 7, data: brokenCrc, row: makeRow(2, 7, 1, brokenCrc)}]}), /did not arrive intact/);
  /* so are a wrong end marker, a dive that is not the one its row describes, an unknown firmware, and silence */
  await rejects(run({...goa, badEnd: true}), /unexpected/);
  await rejects(run({...goa, dives: [{number: 8, data: free, row: makeRow(2, 8, 2, nitrox)}]}), /unexpected/);
  await rejects(run({...goa, fw: 150}), /firmware/);
  const mute = await rejects(run({...goa, dives: [{number: 9, data: free, row: makeRow(2, 8, 2, free)}]}));
  assert(mute.timeout);

  /* ---- a newer computer (firmware 210, format 4): 15-byte rows, three gases, sample rate in the header, wider gas field */
  /* In this header the sample count is read at 10 and the dive time at 11, so the count's high byte is the time's low byte;
     the time used here has a low byte of zero so that both read true. */
  const three4 = makeDive(82, h => {
    put16(h, 0, 300); h[2] = 3; date(h, 4, 2026, 2, 3, 23, 59); put16(h, 11, 3072); h[10] = 6;
    h[18] = 21; h[20] = 50; h[22] = 99; put16(h, 23, 985); put16(h, 66, 401); put16(h, 68, 222); put16(h, 70, 41);
  }, [depth(100), depth(401, 0), temp(41), depth(210, 1), depth(60, 2), depth(30, 2)]);
  const gauge = makeDive(28, h => {
    put16(h, 0, 301); put16(h, 2, 2); date(h, 4, 2026, 2, 4, 7, 30); h[10] = 2; put16(h, 11, 600);
    put16(h, 13, 1002); put16(h, 15, 550); put16(h, 17, 300); put16(h, 19, 123);
  }, [freeDepth(0x0FFF), freeDepth(550)]);
  const adv = makeDive(28, h => {
    put16(h, 0, 302); put16(h, 2, 4); date(h, 4, 2026, 2, 5, 12, 0); h[10] = 1; put16(h, 16, 250); put16(h, 18, 150); put16(h, 22, 61);
  }, [freeDepth(100), temp(152), freeDepth(250), freeDepth(90)], new Array(13).fill(0x77));
  const neon = {name: '9_00C0FFEE', serial: 77, model: 9, fw: 210, dives: [
    {number: 300, data: three4, row: makeRow(4, 300, 0, three4)},
    {number: 301, data: gauge, row: makeRow(4, 301, 3, gauge)},
    {number: 302, data: adv, row: makeRow(4, 302, 5, adv)}]};
  r = await run(neon);
  assert.deepStrictEqual(r.sent, ['0200', '03012e', '03012d', '03012c']);
  const [a, g, t] = r.dives;
  assert.strictEqual(a.mode, 'free'); assert.strictEqual(a.start, '2026-02-05T12:00'); assert.strictEqual(a.duration, 61);
  assert.strictEqual(a.maxDepth, 25); assert.strictEqual(a.tMin, 15); assert.strictEqual(a.fp, 'ea0702050c00');
  assert.deepStrictEqual(a.samples, [{t: 0.5, d: 10}, {t: 1, d: 25, temp: 15.2}, {t: 1.5, d: 9}]);
  assert.strictEqual(g.mode, 'gauge'); assert.strictEqual(g.start, '2026-02-04T07:30'); assert.strictEqual(g.duration, 600);
  assert.strictEqual(g.maxDepth, 55); assert.strictEqual(g.avgDepth, 30); assert.strictEqual(g.tMin, 12.3); assert.strictEqual(g.surfP, 1.002);
  assert.deepStrictEqual(g.samples, [{t: 1, d: 409.5}, {t: 2, d: 55}]);
  assert.strictEqual(t.mode, 'oc-rec'); assert.strictEqual(t.start, '2026-02-03T23:59'); assert.strictEqual(t.duration, 3072);
  assert.strictEqual(t.maxDepth, 40.1); assert.strictEqual(t.avgDepth, 22.2); assert.strictEqual(t.tMin, 4.1); assert.strictEqual(t.surfP, 0.985);
  assert.deepStrictEqual(t.gases, [{o2: 21, he: 0}, {o2: 50, he: 0}, {o2: 99, he: 0}]);
  assert.deepStrictEqual(t.samples, [{t: 2, d: 10, gas: 0}, {t: 4, d: 40.1}, {t: 6, d: 21, temp: 4.1, gas: 1}, {t: 8, d: 6, gas: 2}, {t: 10, d: 3}]);
  r = await run(neon, ['ea070204071e']);
  assert.strictEqual(r.dives.length, 1);

  /* the advanced freedive needs its 13 trailing bytes, and only format 4 has that kind of dive */
  assert.throws(() => drv.parse(adv.subarray(0, adv.length - 1), 5, 4));
  assert.throws(() => drv.parse(adv, 5, 5));
  assert.throws(() => drv.parse(adv, 4, 4));

  /* ---- the newest format (firmware 300 and up): sample count at the front, fixed five-second samples; and a logbook that
     takes more than one 512-byte block */
  const many = [];
  for (let i = 1; i <= 40; i++) {
    const d = makeDive(83, h => {
      put16(h, 0, i); put16(h, 2, 2); date(h, 4, 2026, 3, 1 + (i >> 1), 10, i); put16(h, 11, 60 * i);
      h[18] = 28; put16(h, 23, 1020); put16(h, 66, 100 + i); put16(h, 68, 50); put16(h, 70, 250);
    }, [depth(100 + i), depth(50)]);
    many.push({number: i, data: d, row: makeRow(5, i, 1, d)});
  }
  r = await run({name: 'a_1234', serial: 4000000000, model: 10, fw: 305, dives: many});
  assert.strictEqual(r.dives.length, 40);
  assert.strictEqual(r.dives[0].maxDepth, 14); assert.strictEqual(r.dives[39].maxDepth, 10.1);
  assert.strictEqual(r.dives[0].start, '2026-03-21T10:40'); assert.strictEqual(r.dives[0].serial, '4000000000');
  assert.deepStrictEqual(r.dives[0].gases, [{o2: 28, he: 0}]);
  assert.deepStrictEqual(r.dives[0].samples, [{t: 5, d: 14, gas: 0}, {t: 10, d: 5}]);

  /* every firmware range lands on the format it should */
  assert.deepStrictEqual([161, 165, 166, 169, 170, 179, 100, 110, 200, 299, 300, 999, 99, 111, 160, 180, 199].map(drv.formatOf),
    [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, -1, -1, -1, -1, -1]);
  /* formats 0 and 3 differ from 1 and 2 only in header size and the third gas */
  const v0 = makeDive(90, h => { put16(h, 10, 1); date(h, 12, 2024, 1, 2, 3, 4); put16(h, 20, 10); h[27] = 21; h[29] = 40; put16(h, 73, 99); }, [depth(99, 1)]);
  assert.deepStrictEqual(drv.parse(v0, 0, 0).samples, [{t: 5, d: 9.9, gas: 1}]);
  const v3 = makeDive(92, h => { put16(h, 10, 1); date(h, 12, 2024, 1, 2, 3, 4); h[27] = 21; h[29] = 40; h[88] = 80; }, [depth(99, 2)]);
  assert.deepStrictEqual(drv.parse(v3, 1, 3).gases, [{o2: 21, he: 0}, {o2: 40, he: 0}, {o2: 80, he: 0}]);
  assert.deepStrictEqual(drv.parse(v3, 1, 3).samples, [{t: 5, d: 9.9, gas: 2}]);

  console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
