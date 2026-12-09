import assert from 'node:assert/strict';
import { test } from 'node:test';
import { step } from '../src/findings/navigate.ts';

// Findings starting at lines 4, 17, 24 and 30 (zero-based), given out of order as the
// highlights list them.
const starts = [17, 24, 30, 4];

test('next goes to the first finding below the cursor', () => {
  assert.deepEqual(step(starts, 0, 1), { line: 4, position: 1, total: 4, wrapped: false });
  assert.deepEqual(step(starts, 4, 1), { line: 17, position: 2, total: 4, wrapped: false });
  assert.deepEqual(step(starts, 20, 1), { line: 24, position: 3, total: 4, wrapped: false });
});

test('previous goes to the first finding above the cursor', () => {
  assert.deepEqual(step(starts, 30, -1), { line: 24, position: 3, total: 4, wrapped: false });
  assert.deepEqual(step(starts, 18, -1), { line: 17, position: 2, total: 4, wrapped: false });
});

test('wraps round at either end', () => {
  assert.deepEqual(step(starts, 30, 1), { line: 4, position: 1, total: 4, wrapped: true });
  assert.deepEqual(step(starts, 99, 1), { line: 4, position: 1, total: 4, wrapped: true });
  assert.deepEqual(step(starts, 4, -1), { line: 30, position: 4, total: 4, wrapped: true });
  assert.deepEqual(step(starts, 0, -1), { line: 30, position: 4, total: 4, wrapped: true });
});

test('findings on the same line are one stop', () => {
  assert.deepEqual(step([10, 10, 3], 3, 1), { line: 10, position: 2, total: 2, wrapped: false });
  assert.deepEqual(step([10, 10, 3], 10, 1), { line: 3, position: 1, total: 2, wrapped: true });
});

test('a single finding is reached from anywhere, and from itself wraps onto itself', () => {
  assert.deepEqual(step([7], 2, 1), { line: 7, position: 1, total: 1, wrapped: false });
  assert.deepEqual(step([7], 7, 1), { line: 7, position: 1, total: 1, wrapped: true });
  assert.deepEqual(step([7], 7, -1), { line: 7, position: 1, total: 1, wrapped: true });
});

test('no findings, no step', () => {
  assert.equal(step([], 0, 1), null);
  assert.equal(step([], 5, -1), null);
});
