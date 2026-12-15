import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupByFile } from '../src/findings/group.ts';
import type { Finding } from '../src/findings/types.ts';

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
