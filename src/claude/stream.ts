// Reads the Claude CLI's `--output-format stream-json` output: one JSON object per line.
// The shapes handled here were captured from the CLI itself (see test/fixtures/*.jsonl).

export type ChatEvent =
  | { type: 'init'; sessionId: string; model?: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; detail: string }
  | {
      type: 'done';
      isError: boolean;
      /** Final text, or the error message. */
      result: string;
      sessionId?: string;
      costUsd?: number;
      durationMs?: number;
      /** For example "authentication_failed". */
      errorKind?: string;
      cancelled?: boolean;
      /**
       * The CLI was not found or could not be started, so no turn ran at all. What fixes it is
       * installing the CLI or the claudePath setting, not sending the question again.
       */
      cliMissing?: boolean;
    };

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/**
 * The model's name as the chat shows it: what the CLI reported, on one line and of a bounded
 * length. Nothing is shown for a missing name or for the CLI's placeholder ("<synthetic>"),
 * which stands for a message no model wrote.
 */
export function modelLabel(raw: string | undefined): string | undefined {
  // Control characters could break the label over lines or hide part of it.
  const name = (raw ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  if (!name || /^<.*>$/.test(name)) return undefined;
  return name.length > 48 ? `${name.slice(0, 47)}…` : name;
}

/** Splits a byte stream that arrives in arbitrary chunks into complete lines. */
export class LineSplitter {
  private rest = '';

  push(chunk: string): string[] {
    const parts = (this.rest + chunk).split('\n');
    this.rest = parts.pop() ?? '';
    return parts;
  }

  flush(): string[] {
    const rest = this.rest;
    this.rest = '';
    return rest.trim() ? [rest] : [];
  }
}

export class StreamParser {
  /** Text of the current assistant message already arrived as deltas, so the full message would repeat it. */
  private streamed = false;
  private anyText = false;
  private needBreak = false;
  private errorKind: string | undefined;

  feed(line: string): ChatEvent[] {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return [];
    let message: unknown;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return [];
    }
    if (!isRecord(message)) return [];
    // Output of a subagent, if one ever runs, is not part of the conversation shown.
    if (message.parent_tool_use_id) return [];

    switch (message.type) {
      case 'system':
        return this.onSystem(message);
      case 'stream_event':
        return this.onStreamEvent(message.event);
      case 'assistant':
        return this.onAssistant(message);
      case 'result':
        return this.onResult(message);
      default:
        return [];
    }
  }

  private onSystem(message: Rec): ChatEvent[] {
    const sessionId = str(message.session_id);
    if (message.subtype !== 'init' || !sessionId) return [];
    return [{ type: 'init', sessionId, model: str(message.model) }];
  }

  private onStreamEvent(event: unknown): ChatEvent[] {
    if (!isRecord(event)) return [];
    if (event.type === 'message_start') {
      this.startMessage();
      return [];
    }
    if (event.type !== 'content_block_delta' || !isRecord(event.delta)) return [];
    const text = event.delta.type === 'text_delta' ? str(event.delta.text) : undefined;
    if (!text) return [];
    this.streamed = true;
    return [this.text(text)];
  }

  private onAssistant(message: Rec): ChatEvent[] {
    this.errorKind = str(message.error) ?? this.errorKind;
    const content = isRecord(message.message) ? message.message.content : undefined;
    const events: ChatEvent[] = [];
    if (!this.streamed) this.startMessage();
    for (const block of Array.isArray(content) ? content : []) {
      if (!isRecord(block)) continue;
      if (block.type === 'text' && !this.streamed) {
        const text = str(block.text);
        if (text) events.push(this.text(text));
      } else if (block.type === 'tool_use') {
        events.push({ type: 'tool', name: str(block.name) ?? 'tool', detail: toolDetail(block.input) });
      }
    }
    this.streamed = false;
    return events;
  }

  private onResult(message: Rec): ChatEvent[] {
    return [
      {
        type: 'done',
        isError: message.is_error === true || (str(message.subtype) ?? 'success') !== 'success',
        result: str(message.result) ?? '',
        sessionId: str(message.session_id),
        costUsd: num(message.total_cost_usd),
        durationMs: num(message.duration_ms),
        errorKind: this.errorKind,
      },
    ];
  }

  private startMessage(): void {
    this.streamed = false;
    this.needBreak = this.anyText;
  }

  /** Separates the text of one assistant message from the next (there is a tool call in between). */
  private text(text: string): ChatEvent {
    const out = this.needBreak ? `\n\n${text}` : text;
    this.needBreak = false;
    this.anyText = true;
    return { type: 'text', text: out };
  }
}

/** The one argument worth showing for a tool call: which file, or which pattern. */
function toolDetail(input: unknown): string {
  if (!isRecord(input)) return '';
  const pattern = str(input.pattern);
  const path = str(input.file_path) ?? str(input.path);
  if (pattern && path) return `${pattern} in ${path}`;
  return pattern ?? path ?? '';
}
