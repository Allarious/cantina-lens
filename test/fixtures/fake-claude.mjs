#!/usr/bin/env node
// Stands in for the Claude CLI in tests. It emits stream-json in the shapes the real CLI uses
// and, when FAKE_CLAUDE_LOG is set, records how it was called so a test can check that.

import { appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt += chunk;

if (process.env.FAKE_CLAUDE_LOG) {
  appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, prompt, cwd: process.cwd() }) + '\n');
}

const resumeAt = args.indexOf('--resume');
const sessionId = resumeAt === -1 ? '11111111-2222-4333-8444-555555555555' : args[resumeAt + 1];
const question = prompt.trim().split('\n').pop();
const emit = (message) => process.stdout.write(JSON.stringify({ ...message, session_id: sessionId }) + '\n');
const delta = (text) =>
  emit({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent_tool_use_id: null });

emit({ type: 'system', subtype: 'init', model: 'fake-model', tools: ['Glob', 'Grep', 'Read'], mcp_servers: [] });

if (question === 'HANG') {
  // A turn that never finishes, for testing Stop.
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}

if (question === 'FAIL') {
  process.stderr.write('simulated crash\n');
  process.exit(3);
}

if (question === 'LOGGEDOUT') {
  // What the CLI prints when it is not signed in (see logged-out.jsonl): a message it wrote itself.
  const text = 'Not logged in · Please run /login';
  emit({ type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] } });
  emit({ type: 'result', subtype: 'success', is_error: true, result: text, duration_ms: 1, total_cost_usd: 0 });
  process.exit(1);
}

// First assistant message: a little text, then a tool call.
emit({ type: 'stream_event', event: { type: 'message_start', message: {} }, parent_tool_use_id: null });
delta('Let me read ');
delta('the file.');
emit({
  type: 'assistant',
  parent_tool_use_id: null,
  message: {
    role: 'assistant',
    content: [
      { type: 'text', text: 'Let me read the file.' },
      { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'src/Vault.sol' } },
    ],
  },
});
emit({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '...' }] } });

// Second assistant message: the answer.
const answer = question === 'LINES'
  // Lines named with no file, for testing that they link only when one file is attached.
  ? 'Look at line 20, then at lines 18-23.'
  : `You asked: **${question}**\n\n\`\`\`solidity\nbalances[msg.sender] -= amount;\n\`\`\`\n\n` +
  'The call is at `src/Vault.sol:20`, before [the balance update](src/Vault.sol#L22).';
emit({ type: 'stream_event', event: { type: 'message_start', message: {} }, parent_tool_use_id: null });
for (let i = 0; i < answer.length; i += 9) delta(answer.slice(i, i + 9));
emit({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'text', text: answer }] } });

emit({ type: 'result', subtype: 'success', is_error: false, result: answer, duration_ms: 12, total_cost_usd: 0 });
