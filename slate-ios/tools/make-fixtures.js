// Runs the web app's own engine (bottomtime/index.html, units through diveNums) on made-up dives and writes the
// results to SlateTests/Fixtures/engine.json. The Swift port is tested against these numbers, so the two apps
// give the same decompression, oxygen, and gas results. Run: node tools/make-fixtures.js
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '../../bottomtime/index.html'), 'utf8');
const lines = html.split('\n');
const from = lines.findIndex(l => l.startsWith('/* ============ units')), to = lines.findIndex(l => l.startsWith('function diveNums'));
const src = lines.slice(from, to + 1).join('\n');
const make = new Function('S', 'UI', src + `
  return {computeAnalysis, analysisFor, sacInfo, freeL, surfaceInterval, diveNums, setS(x){S.dives=x.dives;S.settings=x.settings}, S};`);
const S = {dives: [], settings: {units: 'metric', gfLo: 50, gfHi: 80, startNum: 0, reserve: 50}};
const E = make(S, {});

// profile rows: [seconds, depth m, temp C, gas index, bar, second-cylinder bar]
function profile(points, temp, p0, rate) {
  const rows = []; let t = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const [m0, d0, g0] = points[i], [m1, d1] = points[i + 1], secs = (m1 - m0) * 60;
    for (let s = 0; s < secs; s += 10) { const dep = d0 + (d1 - d0) * s / secs; rows.push([m0 * 60 + s, +dep.toFixed(2), temp, g0, null, null]); }
  }
  const last = points[points.length - 1]; rows.push([last[0] * 60, last[1], temp, last[2] || 0, null, null]);
  if (p0) { const n = rows.length; rows.forEach((r, i) => { r[4] = +(p0 - (p0 - p0 * 0.35) * i / (n - 1)).toFixed(1); }); }
  return rows;
}
const air = {o2: 21, he: 0, name: 'Air', vol: 12, p0: 200, p1: 70};
const dives = [
  {id: 'a1', start: '2026-03-01T09:00', mode: 'oc-rec', water: 'salt', gases: [air], computer: {model: ''},
   profile: profile([[0, 0], [2, 30], [27, 30], [30, 6], [33, 5], [36, 0]], 18, 200)},
  {id: 'a2', start: '2026-03-01T12:30', mode: 'oc-rec', water: 'salt', gases: [{o2: 32, he: 0, name: 'EAN32', vol: 12, p0: 200, p1: 80}], computer: {model: ''},
   profile: profile([[0, 0], [2, 22], [35, 22], [38, 5], [41, 5], [42, 0]], 19, 200)},
  {id: 'a3', start: '2026-04-10T10:00', mode: 'oc-tech', water: 'fresh', gfLo: 30, gfHi: 70, gases: [{o2: 21, he: 35, name: '21/35'}, {o2: 50, he: 0, name: 'EAN50'}], computer: {model: ''},
   profile: profile([[0, 0, 0], [5, 55, 0], [25, 55, 0], [28, 21, 1], [40, 21, 1], [41, 6, 1], [55, 6, 1], [57, 0, 1]], 12, 0)},
  {id: 'a4', start: '2026-05-02T08:00', mode: 'ccr', water: 'salt', setpoint: 1.3, gases: [{o2: 21, he: 0, name: 'Diluent'}], computer: {model: ''},
   profile: profile([[0, 0], [4, 40], [50, 40], [54, 9], [64, 6], [66, 0]], 24, 0)},
];
dives.forEach(d => Object.assign(d, {maxDepth: 0, duration: 0}));
E.setS({dives, settings: S.settings});
const out = {gfHi: 80, dives: []};
for (const d of dives) {
  const an = E.analysisFor(d);
  const idx = [0, Math.floor(an.t.length * 0.25), Math.floor(an.t.length * 0.5), Math.floor(an.t.length * 0.75), an.t.length - 1];
  const sac = E.sacInfo(d, an);
  out.dives.push({
    dive: d,
    expect: {
      maxDepth: an.maxDepth, avgDepth: an.avgDepth, durMin: an.durMin, cns: an.cns, cns0: an.cns0, otu: an.otu, otuDay: an.otuDay,
      maxCeil: an.maxCeil, maxSGF: an.maxSGF, endSGF: an.endSGF, maxAsc: an.maxAsc, decoSec: an.decoSec, safetySec: an.safetySec,
      residual: an.residual, maxPO: an.maxPO,
      endTn: Array.from(an.endT.n), endTh: Array.from(an.endT.h),
      samples: idx.map(i => ({i, t: an.t[i], ceil: an.ceil[i], gf99: an.gf99[i], sgf: an.sgf[i], ppo2: an.ppo2[i], cnsA: an.cnsA[i], vs: an.vs[i], dens: an.dens[i]})),
      sac: sac ? {used: sac.used, sac: sac.sac, est: sac.est} : null,
      rate: {maxDesc: an.rate.maxDesc, avgDesc: an.rate.avgDesc, avgAsc: an.rate.avgAsc, overSec: an.rate.overSec},
    },
  });
}
fs.writeFileSync(path.join(__dirname, '../SlateTests/Fixtures/engine.json'), JSON.stringify(out));
console.log(out.dives.map(x => x.dive.id + ' dur ' + x.expect.durMin.toFixed(1) + ' ceil ' + x.expect.maxCeil.toFixed(2) + ' cns ' + x.expect.cns.toFixed(2) + ' deco ' + x.expect.decoSec + ' res ' + x.expect.residual).join('\n'));
