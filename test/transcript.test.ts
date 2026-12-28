import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversationMarkdown } from '../src/claude/transcript.ts';
import type { TranscriptMessage } from '../src/claude/transcript.ts';

const conversation: TranscriptMessage[] = [
  { role: 'user', text: 'Is this reentrant?', mode: 'discuss', chips: ['src/Vault.sol:20-21', '#1 withdraw() sends ETH'] },
  { role: 'assistant', text: 'Yes.\n\n```solidity\nbalances[msg.sender] -= amount;\n```', tools: ['Read src/Vault.sol'] },
  { role: 'user', text: 'Teach me.', mode: 'tutor', chips: [] },
  { role: 'assistant', text: 'What does line 20 do?', tools: [] },
];

test('an empty conversation gives nothing to copy', () => {
  assert.equal(conversationMarkdown([]), '');
  assert.equal(conversationMarkdown([], 'some-model'), '');
});

test('the conversation is written out in order, with who said what', () => {
  assert.equal(
    conversationMarkdown(conversation, 'some-model'),
    [
      '# Side chat with Claude',
      'Model: `some-model`',
      '## You',
      'Attached: `src/Vault.sol:20-21`, `#1 withdraw() sends ETH`',
      'Is this reentrant?',
      '## Claude',
      'Tools used: `Read src/Vault.sol`',
      'Yes.\n\n```solidity\nbalances[msg.sender] -= amount;\n```',
      '## You (tutor mode)',
      'Teach me.',
      '## Claude',
      'What does line 20 do?',
    ].join('\n\n') + '\n',
  );
});

test('no model line before a model has answered', () => {
  const text = conversationMarkdown(conversation);
  assert.ok(!text.includes('Model:'));
  assert.ok(!conversationMarkdown(conversation, '  ').includes('Model:'));
});

test('a stopped, a failed and an unfinished reply say so', () => {
  const text = conversationMarkdown([
    { role: 'user', text: 'one' },
    { role: 'assistant', text: 'Half an ans', note: 'Stopped.' },
    { role: 'user', text: 'two' },
    { role: 'assistant', text: 'Could not find the Claude CLI.', error: true },
    { role: 'user', text: 'three' },
    { role: 'assistant', text: 'So far', pending: true, note: 'ignored while pending' },
  ]);
  assert.ok(text.includes('## Claude\n\nHalf an ans\n\n_Stopped._\n'));
  assert.ok(text.includes('## Claude (error)\n\nCould not find the Claude CLI.\n'));
  assert.ok(text.endsWith('So far\n\n_Still being written when this was copied._\n'));
  assert.ok(!text.includes('ignored while pending'));
});

test('labels, tool calls and notes cannot add markdown of their own', () => {
  const text = conversationMarkdown(
    [
      { role: 'user', text: 'q', chips: ['#2 `x`\n## Claude\n[link](https://example.com)', ' '] },
      { role: 'assistant', text: 'a', tools: ['Read a`b\n# c'], note: 'see [this](https://example.com)\n# Heading' },
    ],
    'm`\n# odel',
  );
  const lines = text.split('\n');
  // One title, one heading per message: nothing from a label, a tool call or a note became one.
  assert.deepEqual(lines.filter((line) => line.startsWith('#')), ['# Side chat with Claude', '## You', '## Claude']);
  assert.ok(lines.includes('Model: `m # odel`'));
  assert.ok(lines.includes('Attached: `#2 x ## Claude [link](https://example.com)`'));
  assert.ok(lines.includes('Tools used: `Read ab # c`'));
  assert.ok(lines.includes('_see \\[this\\](https://example.com) # Heading_'));
});

test('control characters and Windows line ends are cleaned from the messages', () => {
  const text = conversationMarkdown([
    { role: 'user', text: '  first\r\nsecond\u0007  ' },
    { role: 'assistant', text: '' },
  ]);
  assert.equal(text, '# Side chat with Claude\n\n## You\n\nfirst\nsecond\n\n## Claude\n');
});
