import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupByFile, groupByStatus, parseGroupBy, statusLabel } from '../src/findings/group.ts';
import type { Finding, Severity } from '../src/findings/types.ts';

const finding = (number: number | null, files: Array<[string, number | null]>): Finding => ({
  id: `f${number ?? 'x'}`,
  number,
  title: `Finding ${number}`,
  description: '',
  status: 'new',
  severity: 'medium',
  relatedFiles: files.map(([path, start]) => ({
    path,
    lines: start === null ? null : { start, end: start + 1 },
    relevantContent: null,
  })),
  labels: [],
});

const shape = (findings: Finding[]): Array<[string, Array<number | null>]> =>
  groupByFile(findings).map((group) => [group.path, group.findings.map((item) => item.number)]);

test('findings are grouped under their file, files sorted by path', () => {
  assert.deepEqual(
    shape([finding(1, [['src/Vault.sol', 18]]), finding(2, [['src/Oracle.sol', 9]]), finding(3, [['src/Vault.sol', 5]])]),
    [
      ['src/Oracle.sol', [2]],
      ['src/Vault.sol', [3, 1]],
    ],
  );
});

test('within a file, findings follow the code from top to bottom, then their number', () => {
  assert.deepEqual(
    shape([
      finding(4, [['a.sol', 30]]),
      finding(3, [['a.sol', 7]]),
      finding(2, [['a.sol', 7]]),
      finding(null, [['a.sol', 7]]),
      finding(1, [['a.sol', null]]),
    ]),
    [['a.sol', [1, 2, 3, null, 4]]],
  );
});

test('a finding at two places in one file is listed once, at its first place', () => {
  assert.deepEqual(
    shape([
      finding(1, [
        ['a.sol', 40],
        ['a.sol', 3],
      ]),
      finding(2, [['a.sol', 10]]),
    ]),
    [['a.sol', [1, 2]]],
  );
});

test('a finding in two files is listed under both', () => {
  assert.deepEqual(
    shape([
      finding(1, [
        ['b.sol', 1],
        ['a.sol', 1],
      ]),
      finding(2, [['b.sol', 1]]),
    ]),
    [
      ['a.sol', [1]],
      ['b.sol', [1, 2]],
    ],
  );
});

test('findings that name no file come last, in their own group', () => {
  assert.deepEqual(shape([finding(2, []), finding(1, [['z.sol', 1]]), finding(3, [])]), [
    ['z.sol', [1]],
    ['', [2, 3]],
  ]);
  assert.deepEqual(shape([]), []);
});

test('the list passed in is not reordered', () => {
  const findings = [finding(2, [['a.sol', 9]]), finding(1, [['a.sol', 1]])];
  groupByFile(findings);
  assert.deepEqual(findings.map((item) => item.number), [2, 1]);
});

const withStatus = (number: number | null, status: string, severity: Severity = 'medium'): Finding => ({
  ...finding(number, []),
  status,
  severity,
});

const statusShape = (findings: Finding[]): Array<[string, Array<number | null>]> =>
  groupByStatus(findings).map((group) => [group.status, group.findings.map((item) => item.number)]);

test('findings are grouped under their status, in the order of a review', () => {
  assert.deepEqual(
    statusShape([
      withStatus(1, 'fixed'),
      withStatus(2, 'confirmed'),
      withStatus(3, 'new'),
      withStatus(4, 'acknowledged'),
      withStatus(5, 'new'),
    ]),
    [
      ['new', [3, 5]],
      ['confirmed', [2]],
      ['acknowledged', [4]],
      ['fixed', [1]],
    ],
  );
  assert.deepEqual(statusShape([]), []);
});

test('closed statuses come last, and an unfamiliar status sits between open and closed', () => {
  assert.deepEqual(
    statusShape([
      withStatus(1, 'withdrawn'),
      withStatus(2, 'rejected'),
      withStatus(3, 'zebra'),
      withStatus(4, 'duplicate'),
      withStatus(5, 'fixed'),
      withStatus(6, 'awaiting_fix'),
      withStatus(7, 'spam'),
    ]),
    [
      ['fixed', [5]],
      ['awaiting_fix', [6]],
      ['zebra', [3]],
      ['rejected', [2]],
      ['duplicate', [4]],
      ['spam', [7]],
      ['withdrawn', [1]],
    ],
  );
});

test('spellings of one status are one group', () => {
  assert.deepEqual(statusShape([withStatus(1, 'In Review'), withStatus(2, 'in-review'), withStatus(3, ' in_review ')]), [
    ['in_review', [1, 2, 3]],
  ]);
});

test('within a status, the most severe findings come first, then the lower numbers', () => {
  assert.deepEqual(
    statusShape([
      withStatus(4, 'new', 'low'),
      withStatus(3, 'new', 'critical'),
      withStatus(2, 'new', 'low'),
      withStatus(null, 'new', 'low'),
      withStatus(1, 'new', 'unknown'),
    ]),
    [['new', [3, 2, 4, null, 1]]],
  );
});

test('a finding with no status goes in its own group, and grouping reorders nothing passed in', () => {
  const findings = [withStatus(2, ''), withStatus(1, 'new')];
  assert.deepEqual(statusShape(findings), [
    ['new', [1]],
    ['', [2]],
  ]);
  assert.deepEqual(findings.map((item) => item.number), [2, 1]);
});

test('a status reads as a heading', () => {
  assert.equal(statusLabel('new'), 'New');
  assert.equal(statusLabel('in_review'), 'In review');
  assert.equal(statusLabel(''), 'No status');
});

test('a stored grouping is used only when it is one the panel knows', () => {
  assert.equal(parseGroupBy('file'), 'file');
  assert.equal(parseGroupBy('status'), 'status');
  assert.equal(parseGroupBy('severity'), 'severity');
  for (const value of [undefined, null, '', 'Status', 'constructor', 3, {}]) assert.equal(parseGroupBy(value), 'severity');
});
