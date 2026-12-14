import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findingMarkdown } from '../src/findings/copy.ts';
import type { Finding } from '../src/findings/types.ts';

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  number: 7,
  title: 'Oracle price can be stale',
  description: 'The feed is read without checking `updatedAt`.\n\n**Recommendation:** check it.',
  status: 'in_review',
  severity: 'medium',
  relatedFiles: [
    { path: 'src/Oracle.sol', lines: { start: 9, end: 12 }, relevantContent: null },
    { path: 'src/Feed.sol', lines: null, relevantContent: null },
  ],
  createdBy: 'sample-researcher',
  labels: ['oracle', 'staleness'],
  ...over,
});

test('a finding becomes a heading, a list of facts and its description', () => {
  assert.equal(
    findingMarkdown(finding(), 'https://example.com/code/abc/findings/7'),
    [
      '## #7 Oracle price can be stale',
      '',
      '- **Severity:** Medium',
      '- **Status:** in review',
      '- **Reported by:** sample-researcher',
      '- **Labels:** oracle, staleness',
      '- **Code:** `src/Oracle.sol:9-12`, `src/Feed.sol`',
      '- **Cantina:** <https://example.com/code/abc/findings/7>',
      '',
      'The feed is read without checking `updatedAt`.',
      '',
      '**Recommendation:** check it.',
      '',
    ].join('\n'),
  );
});

test('a bare finding leaves out what it does not have', () => {
  assert.equal(
    findingMarkdown(
      finding({ number: null, title: ' ', status: '', description: ' \n', labels: [], relatedFiles: [], createdBy: undefined }),
    ),
    '## (untitled)\n\n- **Severity:** Medium\n',
  );
});

test('the short fields cannot add markdown structure of their own', () => {
  const text = findingMarkdown(
    finding({
      title: 'Bad\n# heading [x](https://evil.example) `max_supply`',
      status: 'new\n- **Severity:** Critical',
      createdBy: 'mallory <script>',
      labels: ['a\nb', '*bold*', ' '],
      relatedFiles: [{ path: 'src/a`b\n.sol', lines: { start: 3, end: 3 }, relevantContent: null }],
      description: 'line one\r\nline\u0000 two\u001b',
    }),
  );
  assert.deepEqual(text.split('\n'), [
    '## #7 Bad # heading \\[x\\](https://evil.example) \\`max\\_supply\\`',
    '',
    '- **Severity:** Medium',
    '- **Status:** new - \\*\\*Severity:\\*\\* Critical',
    '- **Reported by:** mallory \\<script\\>',
    '- **Labels:** a b, \\*bold\\*',
    '- **Code:** `src/ab .sol:3`',
    '',
    'line one',
    'line two',
    '',
  ]);
});
