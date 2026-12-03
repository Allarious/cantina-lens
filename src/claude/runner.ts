// Runs one turn of a conversation through the Claude Code CLI (`claude -p`) and reports what
// it streams back. The CLI signs in the way it always does, so this uses whatever account the
// user's own `claude` is logged in to.

import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { LineSplitter, StreamParser } from './stream.ts';
import type { ChatEvent } from './stream.ts';

export interface RunOptions {
  claudePath: string;
  /** The repository being reviewed. */
  cwd: string;
  prompt: string;
  /** Session to continue; omit to start a new one. */
  resume?: string;
  appendSystemPrompt?: string;
  model?: string;
  env?: NodeJS.ProcessEnv;
}

export interface RunHandle {
  cancel(): void;
  /** Resolves after the final 'done' event has been delivered. Never rejects. */
  finished: Promise<void>;
}

/** The side chat reads code; it does not edit files or run commands. */
export const READ_ONLY_TOOLS = 'Read,Grep,Glob';

export function buildArgs(options: Pick<RunOptions, 'resume' | 'appendSystemPrompt' | 'model'>): string[] {
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    // The repository under review is someone else's code. Load only the user's own settings,
    // so hooks, MCP servers or instructions planted in the repository are never picked up.
    '--setting-sources', 'user',
    '--strict-mcp-config',
    '--tools', READ_ONLY_TOOLS,
  ];
  if (options.resume) args.push('--resume', options.resume);
  if (options.model) args.push('--model', options.model);
  if (options.appendSystemPrompt) args.push('--append-system-prompt', options.appendSystemPrompt);
  return args;
}

export function runClaude(options: RunOptions, onEvent: (event: ChatEvent) => void): RunHandle {
  const parser = new StreamParser();
  const splitter = new LineSplitter();
  let child: ChildProcessWithoutNullStreams | undefined;
  let stderr = '';
  let cancelled = false;
  let delivered = false;

  const emit = (event: ChatEvent): void => {
    if (event.type !== 'done') {
      if (!delivered) onEvent(event);
      return;
    }
    if (delivered) return;
    delivered = true;
    onEvent(cancelled ? { type: 'done', isError: false, result: '', cancelled: true } : event);
  };
  const fail = (result: string): void => emit({ type: 'done', isError: true, result });
  const feed = (lines: string[]): void => {
    for (const line of lines) for (const event of parser.feed(line)) emit(event);
  };

  const finished = new Promise<void>((resolve) => {
    try {
      child = spawn(options.claudePath, buildArgs(options), {
        cwd: options.cwd,
        env: options.env ?? process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      fail(startFailure(options.claudePath, err));
      resolve();
      return;
    }
    child.on('error', (err) => {
      fail(startFailure(options.claudePath, err));
      resolve();
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => feed(splitter.push(chunk)));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on('close', (code, signal) => {
      feed(splitter.flush());
      fail(stderr.trim() || `The Claude CLI stopped without an answer (${signal ?? `exit code ${code}`}).`);
      resolve();
    });
    // The prompt goes in on stdin: no length limit and nothing to escape.
    child.stdin.on('error', () => {});
    child.stdin.end(options.prompt);
  });

  return {
    cancel() {
      cancelled = true;
      child?.kill('SIGINT');
    },
    finished,
  };
}

function startFailure(claudePath: string, err: unknown): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') {
    return (
      `Could not find the Claude CLI ("${claudePath}"). Install Claude Code, ` +
      'or set its full path in the cantinaLens.claudePath user setting.'
    );
  }
  return `Could not start the Claude CLI: ${err instanceof Error ? err.message : String(err)}`;
}
