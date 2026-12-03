// Finds where a finding's lines are in the file as it is on disk now.
//
// Cantina reports a line range plus the code it saw there (relevantContent). The local checkout
// can be at another commit, and the API docs do not say whether lines count from 0 or 1, so the
// captured code is the anchor whenever it is available and the numbers are the fallback.

import type { LineRange } from './types.ts';

export type Anchor =
  /** The captured code is at the reported lines. */
  | 'exact'
  /** The captured code was found elsewhere in the file. */
  | 'moved'
  /** No captured code to compare with; the reported lines are taken as they are. */
  | 'unverified'
  /** The captured code is not in the file any more; the reported lines are a guess. */
  | 'stale';

/** Zero-based, inclusive. */
export interface Located {
  startLine: number;
  endLine: number;
  anchor: Anchor;
}

/** A snippet shorter than this is too generic to search for (think of a lone "}"). */
const MIN_SEARCHABLE_CHARS = 12;

export function locate(
  docLines: readonly string[],
  lines: LineRange | null,
  relevantContent?: string | null,
): Located | null {
  const count = docLines.length;
  if (count === 0) return null;
  const snippet = snippetLines(relevantContent);

  if (snippet) {
    const doc = docLines.map(normalize);
    if (lines) {
      // One-based first (the usual convention), then zero-based.
      for (const at of [lines.start - 1, lines.start]) {
        if (matchesAt(doc, snippet, at)) {
          return { startLine: at, endLine: at + snippet.length - 1, anchor: 'exact' };
        }
      }
    }
    if (snippet.join('').length >= MIN_SEARCHABLE_CHARS) {
      const wanted = lines ? lines.start - 1 : 0;
      let best = -1;
      for (let at = 0; at + snippet.length <= count; at++) {
        if (!matchesAt(doc, snippet, at)) continue;
        if (best === -1 || Math.abs(at - wanted) < Math.abs(best - wanted)) best = at;
      }
      if (best !== -1) {
        return { startLine: best, endLine: best + snippet.length - 1, anchor: 'moved' };
      }
    }
    return lines ? { ...clamp(lines, count), anchor: 'stale' } : null;
  }

  if (!lines) return null;
  return { ...clamp(lines, count), anchor: lines.start > count ? 'stale' : 'unverified' };
}

const normalize = (line: string): string => line.trim();

function snippetLines(content?: string | null): string[] | null {
  if (!content) return null;
  const lines = content.split(/\r?\n/).map(normalize);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.some((line) => line !== '') ? lines : null;
}

function matchesAt(doc: readonly string[], snippet: readonly string[], at: number): boolean {
  if (at < 0 || at + snippet.length > doc.length) return false;
  for (let i = 0; i < snippet.length; i++) {
    if (doc[at + i] !== snippet[i]) return false;
  }
  return true;
}

/** Reads the reported range as one-based and keeps it inside the file. */
function clamp(lines: LineRange, count: number): { startLine: number; endLine: number } {
  const startLine = Math.min(Math.max(lines.start, 1), count) - 1;
  const endLine = Math.min(Math.max(lines.end, lines.start, 1), count) - 1;
  return { startLine, endLine: Math.max(endLine, startLine) };
}
