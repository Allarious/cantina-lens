// Turns what the Cantina API (or a saved copy of its response) returns into Finding objects.
// Everything in the payload was written by other people, so nothing here trusts its shape.

import { normalizePath } from './match.ts';
import { SEVERITIES } from './types.ts';
import type { Finding, LineRange, RelatedFile, Severity } from './types.ts';

export interface ParsedList {
  findings: Finding[];
  /** Cursor for the next page, or null when this was the last one. */
  next: string | null;
  total: number | null;
  /** Entries that were not usable findings. */
  skipped: number;
  /** Entries left out because an earlier entry of the same list had the same id. */
  duplicates: number;
}

type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
/** A whole number, also when a file written by hand has it in quotes ("12"). */
const int = (v: unknown): number | undefined => {
  if (typeof v === 'string' && /^\s*\d{1,9}\s*$/.test(v)) return Number(v);
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : undefined;
};
/** One line of text: a title with line breaks or runs of spaces would garble the panel's rows. */
const oneLine = (v: unknown): string | undefined =>
  typeof v === 'string' ? str(v.replace(/\s+/g, ' ').trim()) : undefined;

/**
 * The JSON in a findings file. `name` is how the message calls the file. JSON.parse's own
 * message ("Unexpected end of JSON input") does not say which file, or that it is a file at all.
 */
export function parseFindingsText(text: string, name: string): unknown {
  // A byte order mark, which some editors put in front, is not JSON.
  const body = text.replace(/^\uFEFF/, '');
  if (body.trim() === '') {
    throw new Error(`${name} is empty. It should hold the findings as JSON: { "findings": [...] }.`);
  }
  try {
    return JSON.parse(body);
  } catch (err) {
    // The reason can quote the file, so keep it short.
    const reason = err instanceof Error ? err.message.slice(0, 120) : 'it could not be read';
    throw new Error(`${name} is not valid JSON (${reason}). Fix the file, or import the findings again.`);
  }
}

/** Accepts a bare array of findings, or the API's `{ findings, nextValue, filteredTotal }`. */
export function parseFindingList(payload: unknown): ParsedList {
  let items: unknown[];
  let next: string | null = null;
  let total: number | null = null;
  if (Array.isArray(payload)) {
    items = payload;
  } else if (isRecord(payload) && Array.isArray(payload.findings)) {
    items = payload.findings;
    next = str(payload.nextValue) ?? str(payload.next_value) ?? null;
    total = int(payload.filteredTotal) ?? null;
  } else {
    throw new Error('Expected a list of findings, or an object with a "findings" array.');
  }
  const findings: Finding[] = [];
  // Links, the panel and the chat find a finding by its id, so a list must not hold one twice:
  // a file merged from two exports would show the finding twice and tint its lines twice.
  const seen = new Set<string>();
  let skipped = 0;
  let duplicates = 0;
  for (const item of items) {
    const finding = parseFinding(item);
    if (!finding) skipped++;
    else if (seen.has(finding.id)) duplicates++;
    else {
      seen.add(finding.id);
      findings.push(finding);
    }
  }
  return { findings, next, total, skipped, duplicates };
}

export function parseFinding(raw: unknown): Finding | null {
  if (!isRecord(raw)) return null;
  const number = int(raw.number) ?? null;
  // An id written as a number (42 instead of "42") is still an id.
  const id =
    str(typeof raw.id === 'string' ? raw.id.trim() : raw.id) ??
    (typeof raw.id === 'number' && Number.isFinite(raw.id) ? String(raw.id) : undefined) ??
    (number !== null ? `#${number}` : undefined);
  const title = oneLine(raw.title);
  if (!id || !title) return null;
  const files = raw.relatedFiles ?? raw.related_files;
  return {
    id,
    number,
    title,
    description: str(raw.description) ?? '',
    status: (str(raw.status) ?? 'new').toLowerCase(),
    severity: parseSeverity(raw.severity),
    relatedFiles: Array.isArray(files) ? files.flatMap(parseRelatedFile) : [],
    createdBy: parseName(raw.createdBy ?? raw.created_by),
    labels: Array.isArray(raw.labels)
      ? raw.labels.flatMap((label) => parseName(label) ?? [])
      : [],
  };
}

function parseSeverity(v: unknown): Severity {
  const key = (str(v) ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  if (key === 'info') return 'informational';
  if (key === 'gas') return 'gas_optimization';
  return (SEVERITIES as readonly string[]).includes(key) ? (key as Severity) : 'unknown';
}

function parseRelatedFile(raw: unknown): RelatedFile[] {
  if (!isRecord(raw)) return [];
  const path = normalizePath(str(raw.path) ?? '');
  if (!path) return [];
  return [
    {
      path,
      lines: parseLines(raw.lines),
      language: str(raw.language),
      relevantContent: str(raw.relevantContent) ?? str(raw.relevant_content) ?? null,
    },
  ];
}

function parseLines(raw: unknown): LineRange | null {
  if (!isRecord(raw)) return null;
  const start = int(raw.start);
  const end = int(raw.end) ?? start;
  if (start === undefined || end === undefined || start < 0 || end < 0) return null;
  return start <= end ? { start, end } : { start: end, end: start };
}

/** A name that may arrive as a string or as an object such as a user or a label. */
function parseName(v: unknown): string | undefined {
  if (typeof v === 'string') return str(v);
  if (!isRecord(v)) return undefined;
  return str(v.username) ?? str(v.name) ?? str(v.displayName) ?? str(v.handle);
}
