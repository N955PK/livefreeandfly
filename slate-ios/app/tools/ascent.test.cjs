const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const source = html.slice(html.indexOf('const ascentRules='), html.indexOf('const rateText='));
const review = vm.runInNewContext(source + '\nascentWarnings');
const ft = 0.3048;

// Intervals specify duration, filtered ascent in ft/min, and optionally the
// actual recorded rate. Negative speeds here represent descents.
function profile(...intervals) {
  const t = [0], vs = [null], depth = [30];
  for (const [seconds, speed, recorded = speed] of intervals) {
    t.push(t.at(-1) + seconds);
    vs.push(-speed * ft);
    depth.push(depth.at(-1) - recorded * ft * seconds / 60);
  }
  return review(t, vs, depth);
}
function near(meters, feet) {
  assert.ok(Math.abs(meters / ft - feet) < 1e-6, meters / ft + ' vs ' + feet);
}

test('short spikes cannot set the maximum or inflate the time weighted average', () => {
  const a = profile([3, 24], [2, 78], [7, 18], [4, -65]);
  near(a.maximum, 24);
  near(a.average, 19.8);
  assert.equal(a.tone, '');
  assert.equal(a.level, 0);
  const spike = profile([3.9, 70]);
  assert.equal(spike.maximum, 0);
  assert.equal(spike.average, null);
});

test('strict thresholds use elapsed seconds across irregular intervals', () => {
  assert.equal(profile([10, 33]).tone, '');
  assert.equal(profile([4.99, 42]).tone, '');
  assert.equal(profile([1.3, 34], [3.7, 60]).tone, 'warn');
  assert.equal(profile([1.5, 61], [2.5, 67]).tone, 'bad');
  assert.equal(profile([12, 70]).tone, 'bad');
});

test('a brief higher peak in a fast ascent does not become the reported rate', () => {
  const a = profile([2, 44], [1, 88], [3, 40]);
  near(a.maximum, 44);
  near(a.average, 41.6);
  assert.equal(a.tone, 'warn');
  assert.equal(a.levels[2], 1);
});

test('the recorded depth change must support the warning', () => {
  const a = profile([6, 50, 20], [8, 23]);
  assert.equal(a.level, 0);
  near(a.maximum, 23);
  const b = profile([6, 70, 45]);
  assert.equal(b.tone, 'warn');
  near(b.maximum, 45);
});
