import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXCERPT_LENGTH, excerpt, findingTooltip } from '../src/findings/summary.ts';
import type { Finding } from '../src/findings/types.ts';

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  number: 7,
  title: 'Oracle price can be stale',
  description: 'The feed is read without checking `updatedAt`.\n\n**Recommendation:** check it.',
  status: 'in_review',
  severity: 'medium',
  relatedFiles: [{ path: 'src/Oracle.sol', lines: { start: 9, end: 12 }, relevantContent: null }],
  createdBy: 'sample-researcher',
  labels: ['oracle', 'staleness'],
  ...over,
});

test('excerpt flattens markdown to one line of plain text', () => {
  assert.equal(
    excerpt('## Summary\n\n> `withdraw` is **not** guarded.\n\n```solidity\ncall();\n```\nSee [the docs](https://example.com/x).'),
    'Summary withdraw is not guarded. call(); See the docs.',
  );
  assert.equal(excerpt(''), '');
  assert.equal(excerpt(' \n\t '), '');
});

test('excerpt keeps identifiers with underscores intact', () => {
  assert.equal(excerpt('`max_supply` and __init__'), 'max_supply and __init__');
  assert.equal(excerpt('total_supply * rate_per_block'), 'total_supply * rate_per_block');
});

test('excerpt cuts long text at a word and marks the cut', () => {
  const long = 'word '.repeat(200);
  const cut = excerpt(long);
  assert.ok(cut.endsWith('word…'));
  assert.ok(Array.from(cut).length <= EXCERPT_LENGTH + 1);
  // Exactly at the limit is not cut.
  assert.equal(excerpt('a'.repeat(EXCERPT_LENGTH)), 'a'.repeat(EXCERPT_LENGTH));
  // One unbroken run has no word to end on: it is cut at the limit.
  assert.equal(excerpt('a'.repeat(EXCERPT_LENGTH + 5)), `${'a'.repeat(EXCERPT_LENGTH)}…`);
});

test('excerpt never splits a surrogate pair and drops control characters', () => {
  const cut = excerpt('😀'.repeat(20), 5);
  assert.equal(cut, `${'😀'.repeat(5)}…`);
  assert.equal(excerpt('a\u0000b\u001b[31mc\u007f'), 'ab[31mc');
});

test('tooltip lists label, status line, labels, excerpt and locations', () => {
  assert.equal(
    findingTooltip(finding()),
    [
      '#7 Oracle price can be stale',
      'Medium · in review · reported by sample-researcher',
      'Labels: oracle, staleness',
      'The feed is read without checking updatedAt. Recommendation: check it.',
      'src/Oracle.sol:9-12',
    ].join('\n'),
  );
});

test('tooltip copes with a bare finding', () => {
  assert.equal(
    findingTooltip(finding({ number: null, description: '', labels: [], relatedFiles: [], createdBy: undefined })),
    ['Oracle price can be stale', 'Medium · in review', 'No code location'].join('\n'),
  );
});

test('tooltip keeps third-party text on its own lines and bounded', () => {
  const text = findingTooltip(
    finding({
      title: 'Title\nwith a break',
      createdBy: 'mallory\n[click](command:evil)',
      labels: Array.from({ length: 11 }, (_, i) => `label-${i}\nx`),
      relatedFiles: Array.from({ length: 9 }, (_, i) => ({
        path: `src/F${i}.sol`,
        lines: null,
        relevantContent: null,
      })),
    }),
  );
  const lines = text.split('\n');
  assert.equal(lines[0], '#7 Title with a break');
  assert.equal(lines[1], 'Medium · in review · reported by mallory click');
  assert.match(lines[2]!, /^Labels: label-0 x, .*label-7 x and 3 more$/);
  assert.equal(lines.at(-1), 'and 3 more places');
  assert.equal(lines.length, 4 + 6 + 1);
});
