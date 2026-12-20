// The text filter of the Findings panel: narrows a long list to the findings an auditor is
// after, by a word from the title, the reporter, a label, a file, the severity or the status.

import { SEVERITY_LABEL, findingLabel } from './types.ts';
import type { Finding } from './types.ts';

/** The filter as it is kept and shown: trimmed, with runs of white space collapsed. */
export function normalizeFilter(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/**
 * Everything the filter looks at, in lower case. The description is left out on purpose: it is
 * long, and a common word in it would match half the list.
 */
function haystack(finding: Finding): string {
  return [
    findingLabel(finding),
    finding.createdBy ?? '',
    ...finding.labels,
    SEVERITY_LABEL[finding.severity],
    finding.status.replace(/_/g, ' '),
    ...finding.relatedFiles.map((file) => file.path),
  ]
    .join('\n')
    .toLowerCase();
}

/**
 * Whether the finding matches: every word of the filter must appear somewhere in it, in any
 * order and in any case. The filter is plain text, never a pattern. An empty filter matches all.
 */
export function matchesFilter(finding: Finding, filter: string): boolean {
  const words = normalizeFilter(filter).toLowerCase().split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const text = haystack(finding);
  return words.every((word) => text.includes(word));
}

export function filterFindings(findings: readonly Finding[], filter: string): Finding[] {
  return findings.filter((finding) => matchesFilter(finding, filter));
}
