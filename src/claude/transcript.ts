// The side chat's conversation as one block of markdown, for pasting into notes or a report
// draft. Replies are markdown already and are kept as Claude wrote them, and so are the user's
// own messages. The short pieces around them (the model's name, the labels of what was
// attached, tool calls, the small print under a reply) carry text from findings, from the
// repository and from the CLI, so each is flattened to one line and shown literally.

import { CONTROL, code, plain } from '../findings/copy.ts';
import type { ChatMode } from './prompt.ts';

/** The part of a chat message that the transcript needs. */
export interface TranscriptMessage {
  role: 'user' | 'assistant';
  text: string;
  mode?: ChatMode;
  chips?: string[];
  tools?: string[];
  error?: boolean;
  note?: string;
  pending?: boolean;
}

function body(text: string): string {
  return text.replace(CONTROL, '').replace(/\r\n?/g, '\n').trim();
}

/**
 * The whole conversation, who said what, in the order it happened. `model` is the model the
 * CLI named, when a reply has begun. An empty conversation gives an empty string.
 */
export function conversationMarkdown(messages: readonly TranscriptMessage[], model?: string): string {
  if (messages.length === 0) return '';
  const parts = ['# Side chat with Claude'];
  if (model?.trim()) parts.push(`Model: ${code(model)}`);
  for (const message of messages) {
    const text = body(message.text);
    if (message.role === 'user') {
      parts.push(message.mode === 'tutor' ? '## You (tutor mode)' : '## You');
      const attached = (message.chips ?? []).filter((chip) => chip.trim());
      if (attached.length > 0) parts.push(`Attached: ${attached.map(code).join(', ')}`);
      if (text) parts.push(text);
      continue;
    }
    parts.push(message.error ? '## Claude (error)' : '## Claude');
    const tools = (message.tools ?? []).filter((tool) => tool.trim());
    if (tools.length > 0) parts.push(`Tools used: ${tools.map(code).join(', ')}`);
    if (text) parts.push(text);
    // A reply copied mid-answer is half an answer: the transcript says so.
    const note = message.pending ? 'Still being written when this was copied.' : plain(message.note ?? '');
    if (note) parts.push(`_${note}_`);
  }
  return `${parts.join('\n\n')}\n`;
}
