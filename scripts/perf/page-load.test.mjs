// node --test scripts/perf/page-load.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chainDepth, median } from './page-load.mjs';

test('median: odd, even, empty and non-numbers', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([null, Number.NaN, 7]), 7);
});

test('chainDepth: parallel calls are one level, a call after another one is the next level', () => {
  assert.equal(chainDepth([]), 0);
  assert.equal(chainDepth([{ start: 0, end: 10 }, { start: 2, end: 12 }]), 1);
  // meta first, then the page's calls, then one more that needed their answer
  const calls = [
    { start: 0, end: 160 },
    { start: 170, end: 330 },
    { start: 175, end: 340 },
    { start: 400, end: 560 },
  ];
  assert.equal(chainDepth(calls), 3);
  // order of the input does not matter
  assert.equal(chainDepth([...calls].reverse()), 3);
});
