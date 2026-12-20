import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterFindings, matchesFilter, normalizeFilter } from '../src/findings/filter.ts';
import type { Finding } from '../src/findings/types.ts';

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  number: 7,
  title: 'withdraw() sends ETH before updating the balance',
  description: 'The oracle is mentioned only in the description.',
  status: 'in_review',
  severity: 'gas_optimization',
  relatedFiles: [{ path: 'src/Vault.sol', lines: { start: 18, end: 23 }, relevantContent: null }],
  createdBy: 'sample-researcher',
  labels: ['reentrancy', 'needs PoC'],
  ...over,
});

test('an empty or blank filter matches every finding', () => {
  assert.equal(matchesFilter(finding(), ''), true);
  assert.equal(matchesFilter(finding(), '  \t '), true);
});

test('the filter looks at the title, number, reporter, labels, file, severity and status', () => {
  for (const text of ['withdraw()', '#7', 'sample-res', 'needs poc', 'vault.sol', 'gas', 'in review']) {
    assert.equal(matchesFilter(finding(), text), true, text);
  }
  assert.equal(matchesFilter(finding(), 'setFee'), false);
});

test('case does not matter, and every word must match, in any order', () => {
  assert.equal(matchesFilter(finding(), 'REENTRANCY Withdraw'), true);
  assert.equal(matchesFilter(finding(), 'vault   sample'), true);
  assert.equal(matchesFilter(finding(), 'withdraw oracle'), false);
});

test('the description is not searched', () => {
  assert.equal(matchesFilter(finding(), 'oracle'), false);
});

test('the filter is plain text, not a pattern', () => {
  assert.equal(matchesFilter(finding(), '.*'), false);
  assert.equal(matchesFilter(finding(), 'withdraw('), true);
  assert.equal(matchesFilter(finding({ title: 'a [weird] (title' }), '[weird] (title'), true);
});

test('a finding without number, reporter, labels or files still filters by its title', () => {
  const bare = finding({ number: null, createdBy: undefined, labels: [], relatedFiles: [], title: 'Bare' });
  assert.equal(matchesFilter(bare, 'bare'), true);
  assert.equal(matchesFilter(bare, '#'), false);
  assert.equal(matchesFilter(bare, 'undefined'), false);
});

test('filterFindings keeps the matching findings in their order', () => {
  const list = [finding({ id: 'a', title: 'Oracle price' }), finding({ id: 'b' }), finding({ id: 'c', title: 'Oracle staleness' })];
  assert.deepEqual(filterFindings(list, 'oracle').map((item) => item.id), ['a', 'c']);
  assert.equal(filterFindings(list, '').length, 3);
});

test('the filter is kept trimmed, with single spaces', () => {
  assert.equal(normalizeFilter('  vault \n  high '), 'vault high');
  assert.equal(normalizeFilter('   '), '');
});
