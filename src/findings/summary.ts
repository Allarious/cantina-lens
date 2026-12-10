// The text shown when the pointer rests on a finding in the panel. Everything in it was
// written by someone else (title, description, reporter, labels), so this module only ever
// produces plain text: the caller must show it as a plain string, never as markdown or HTML.

import { SEVERITY_LABEL, findingLabel, locationLabel } from './types.ts';
import type { Finding } from './types.ts';

/** Long enough for the gist of a finding, short enough that the tooltip stays a tooltip. */
export const EXCERPT_LENGTH = 280;
const MAX_LABELS = 8;
const MAX_LOCATIONS = 6;

/**
 * The start of a markdown description as one line of plain text. Markdown markers are
 * dropped because the tooltip shows them literally, where they are only noise.
 */
export function excerpt(markdown: string, limit: number = EXCERPT_LENGTH): string {
  const text = markdown
    // Control characters (other than line breaks and tabs) have no business in a tooltip.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/^\s*(```|~~~).*$/gm, ' ')
    .replace(/^\s*(#{1,6}|>+)\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    // Not "__": it is far more often part of an identifier than emphasis.
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Count by code point, so a cut never lands inside a surrogate pair.
  const points = Array.from(text);
  if (points.length <= limit) return text;
  const cut = points.slice(0, limit).join('');
  // Prefer to end on a whole word, unless that would throw away most of the excerpt.
  const space = cut.lastIndexOf(' ');
  return `${(space > limit / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

function oneLine(text: string): string {
  return excerpt(text, 80);
}

/** Plain text, lines separated by "\n". */
export function findingTooltip(finding: Finding): string {
  const lines = [oneLine(findingLabel(finding)) || '(untitled)'];
  lines.push(
    [
      SEVERITY_LABEL[finding.severity],
      oneLine(finding.status.replace(/_/g, ' ')),
      finding.createdBy ? `reported by ${oneLine(finding.createdBy)}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  );
  const labels = finding.labels.map(oneLine).filter(Boolean);
  if (labels.length > 0) {
    const more = labels.length - MAX_LABELS;
    lines.push(`Labels: ${labels.slice(0, MAX_LABELS).join(', ')}${more > 0 ? ` and ${more} more` : ''}`);
  }
  const summary = excerpt(finding.description);
  if (summary) lines.push(summary);
  const files = finding.relatedFiles;
  if (files.length === 0) {
    lines.push('No code location');
  } else {
    lines.push(...files.slice(0, MAX_LOCATIONS).map(locationLabel));
    if (files.length > MAX_LOCATIONS) lines.push(`and ${files.length - MAX_LOCATIONS} more places`);
  }
  return lines.join('\n');
}
