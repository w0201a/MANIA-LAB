const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

const window = {};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../js/mania-review.js'), 'utf8'), { window });
const analyse = (events, keys) => structuredClone(window.ManiaReview.analyse(events, keys));
const miss = (time, lane = 0) => ({ time, lane, result: 'miss', offset: null, part: 'tap' });
let passed = 0;
function check(label, run) {
  run();
  passed++;
  console.log('PASS', label);
}

check('Only valid judged parts count, including separate LN heads and tails', () => {
  const report = analyse([
    { lane: 0, time: 100, offset: -10, result: 'perfect', part: 'head' },
    { lane: 0, time: 900, offset: 30, result: 'great', part: 'tail' },
    { lane: 0, time: 1200, offset: 0, result: 'perfect', part: 'tap' },
    { ...miss(1500), offset: 150 },
    miss(1800, 3), miss(1800, 4), miss(2000, -1), { lane: 0, result: 'unknown' }, null
  ], 4);
  assert.equal(report.judged, 5);
  assert.equal(report.misses, 2);
  assert.deepEqual(report.lanes[0], { lane: 0, hits: 3, misses: 1, early: 1, late: 1, timed: 3, mean: 20 / 3 });
  assert.equal(report.lanes[1].mean, null);
  assert.equal(report.lanes[3].mean, null);
});

check('Empty and clean runs do not recommend a practice section', () => {
  assert.equal(analyse([], 1).judged, 0);
  const report = analyse(['perfect', 'great', 'good', 'ok', 'meh'].map(result => ({
    lane: 17, time: 500, offset: 0, result, part: 'tap'
  })), 18);
  assert.equal(report.lanes.length, 18);
  assert.equal(report.lanes[17].hits, 5);
  assert.equal(report.lanes[17].mean, 0);
  assert.equal(report.focus, null);
});

check('A chord and an inclusive 8-second gap beat earlier isolated misses', () => {
  const input = Object.freeze([miss(32000), miss(24000), miss(23999), miss(0), miss(32000, 1)].map(Object.freeze));
  assert.deepEqual(analyse(input, 2).focus, {
    start: 23000, end: 33000, firstMiss: 24000, lastMiss: 32000, count: 3
  });
  assert.equal(input[0].time, 32000);
});

check('Ties choose the earliest cluster and the practice start never goes below zero', () => {
  const input = [miss(36000), miss(1000), miss(34000), miss(100)];
  assert.deepEqual(analyse(input, 1).focus, { start: 0, end: 10000, firstMiss: 100, lastMiss: 1000, count: 2 });
});

check('Invalid timing values never become a spurious zero offset or practice target', () => {
  const report = analyse([miss(NaN), { result: 'ok', lane: 0, offset: null }], 1);
  assert.equal(report.focus, null);
  assert.equal(report.lanes[0].mean, null);
  assert.equal(report.judged, 2);
});

check('Long maps do not exceed the argument stack or lose the last lane', () => {
  const report = analyse(Array.from({ length: 150000 }, (_, i) => miss(i * 100, i % 18)), 18);
  assert.equal(report.focus.count, 81);
  assert.equal(report.focus.start, 0);
  assert.equal(report.misses, 150000);
  assert.equal(report.lanes[17].misses, 8333);
});
console.log('SUMMARY ' + passed + ' passed, 0 failed');
