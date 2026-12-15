// Grouping for the Findings panel when it lists findings by the file they point at, the way an
// auditor reads the code: one file at a time, top to bottom.

import type { Finding } from './types.ts';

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
