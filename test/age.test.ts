import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importedAgo, parseImportedAt } from '../src/findings/age.ts';

const now = new Date('2026-12-07T12:00:00Z');
const before = (ms: number): Date => new Date(now.getTime() - ms);
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

test('reads the importedAt a findings file records', () => {
  assert.equal(parseImportedAt('2026-12-04T09:30:00.000Z')?.toISOString(), '2026-12-04T09:30:00.000Z');
  for (const bad of [undefined, null, '', 'yesterday', 42, {}, 'x'.repeat(100)]) {
    assert.equal(parseImportedAt(bad), null, String(bad));
  }
});

test('says how long ago the findings were imported, rounded down', () => {
  const cases: Array<[number, string]> = [
    [0, 'imported just now'],
    [59_000, 'imported just now'],
    [MIN, 'imported 1 minute ago'],
    [45 * MIN, 'imported 45 minutes ago'],
    [HOUR, 'imported 1 hour ago'],
    [23 * HOUR + 59 * MIN, 'imported 23 hours ago'],
    [DAY, 'imported yesterday'],
    [3 * DAY, 'imported 3 days ago'],
    [13 * DAY, 'imported 13 days ago'],
    [14 * DAY, 'imported 2 weeks ago'],
    [59 * DAY, 'imported 8 weeks ago'],
    [60 * DAY, 'imported 2 months ago'],
    [400 * DAY, 'imported 13 months ago'],
    [730 * DAY, 'imported 2 years ago'],
  ];
  for (const [age, expected] of cases) assert.equal(importedAgo(before(age), now), expected, `${age} ms`);
});

test('a time in the future reads as just now', () => {
  assert.equal(importedAgo(new Date(now.getTime() + 5 * DAY), now), 'imported just now');
});
