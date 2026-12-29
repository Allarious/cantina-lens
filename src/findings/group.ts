// Grouping for the Findings panel when it does not list findings by severity: by the file they
// point at, the way an auditor reads the code, one file at a time, top to bottom; or by status,
// the way a review is worked through, what is still new first.

import { CLOSED_STATUSES, SEVERITIES, statusKey } from './types.ts';
import type { Finding } from './types.ts';

/** How the panel can be grouped. */
export type GroupBy = 'severity' | 'file' | 'status';

/** The grouping a stored value stands for. Anything that is not a known grouping is "severity". */
export function parseGroupBy(value: unknown): GroupBy {
  return value === 'file' || value === 'status' ? value : 'severity';
}

export interface FileGroup {
  /** The path as the findings give it, or "" for findings that name no file. */
  path: string;
  findings: Finding[];
}

/** Where in `path` the finding first points: its lowest reported line, or 0 when it gives none. */
function firstLine(finding: Finding, path: string): number {
  const starts = finding.relatedFiles.filter((file) => file.path === path).map((file) => file.lines?.start ?? 0);
  return starts.length ? Math.min(...starts) : 0;
}

/**
 * One group per file, sorted by path, each with its findings in the order they come in the file.
 * A finding that points at several files is listed under each of them, once per file. Findings
 * with no file go in a last group whose path is "".
 */
export function groupByFile(findings: readonly Finding[]): FileGroup[] {
  const byPath = new Map<string, Finding[]>();
  for (const finding of findings) {
    const paths = new Set(finding.relatedFiles.map((file) => file.path));
    if (paths.size === 0) paths.add('');
    for (const path of paths) {
      const bucket = byPath.get(path);
      if (bucket) bucket.push(finding);
      else byPath.set(path, [finding]);
    }
  }
  return [...byPath.entries()]
    .map(([path, group]) => ({
      path,
      findings: group.sort(
        (a, b) => firstLine(a, path) - firstLine(b, path) || (a.number ?? Infinity) - (b.number ?? Infinity),
      ),
    }))
    .sort((a, b) => {
      if (a.path === '' || b.path === '') return a.path === '' ? (b.path === '' ? 0 : 1) : -1;
      return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    });
}

export interface StatusGroup {
  /** The status in one spelling (see statusKey), or "" for findings that have none. */
  status: string;
  findings: Finding[];
}

/** Statuses of findings still in play, in the order a finding usually moves through them. */
const OPEN_STATUS_ORDER = ['new', 'in_review', 'disputed', 'confirmed', 'acknowledged', 'fixed'];

/**
 * Where a status group goes in the list: the known open statuses in their usual order, then any
 * status this extension has no place for, then the closed ones, which matter least.
 */
function statusRank(status: string): number {
  const open = OPEN_STATUS_ORDER.indexOf(status);
  if (open !== -1) return open;
  const closed = (CLOSED_STATUSES as readonly string[]).indexOf(status);
  return closed === -1 ? OPEN_STATUS_ORDER.length : OPEN_STATUS_ORDER.length + 1 + closed;
}

/** A status as a heading: "in_review" becomes "In review". The result is shown as plain text. */
export function statusLabel(status: string): string {
  const words = status.replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'No status';
}

/**
 * One group per status, each with its findings from the most severe down, then by number.
 * Statuses that differ only in case, spaces or dashes are one group. Open statuses come first
 * in the order of a review, unfamiliar ones next by name, closed ones last.
 */
export function groupByStatus(findings: readonly Finding[]): StatusGroup[] {
  const byStatus = new Map<string, Finding[]>();
  for (const finding of findings) {
    const status = statusKey(finding.status);
    const bucket = byStatus.get(status);
    if (bucket) bucket.push(finding);
    else byStatus.set(status, [finding]);
  }
  return [...byStatus.entries()]
    .map(([status, group]) => ({
      status,
      findings: group.sort(
        (a, b) =>
          SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
          (a.number ?? Infinity) - (b.number ?? Infinity),
      ),
    }))
    .sort(
      (a, b) => statusRank(a.status) - statusRank(b.status) || (a.status < b.status ? -1 : a.status > b.status ? 1 : 0),
    );
}
