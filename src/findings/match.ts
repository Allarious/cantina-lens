// Matching a finding's repository path to a file in the local workspace.

/**
 * Forward slashes, no leading "./" or "/". Returns "" for paths that try to climb out of the
 * repository ("..") so a findings file cannot point the editor at arbitrary files on disk.
 */
export function normalizePath(p: string): string {
  const segments = p
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s !== '' && s !== '.');
  if (segments.includes('..')) return '';
  return segments.join('/');
}

export type PathMatch = 'exact' | 'suffix' | null;

/**
 * 'exact' when both name the same path. 'suffix' when one is the tail of the other, which
 * happens when the workspace is a subfolder of the audited repository, or the other way round.
 */
export function matchPath(docPath: string, findingPath: string): PathMatch {
  const doc = normalizePath(docPath);
  const finding = normalizePath(findingPath);
  if (!doc || !finding) return null;
  if (doc === finding) return 'exact';
  if (doc.endsWith('/' + finding) || finding.endsWith('/' + doc)) return 'suffix';
  return null;
}

export function baseName(p: string): string {
  const normalized = normalizePath(p);
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}
