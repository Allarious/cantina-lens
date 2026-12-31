// A finding as a block of markdown, for pasting into notes, a report draft or a message.
// The description is already markdown and is kept as written. The short fields around it
// (title, status, reporter, labels, paths) were also written by someone else, so each is
// flattened to one line and its markdown characters are escaped: a title cannot smuggle a
// link, a heading or a second list item into the place the block is pasted.

import { SEVERITY_LABEL, locationLabel } from './types.ts';
import type { Finding } from './types.ts';

/** Control characters other than tab and line break: never wanted on a clipboard. */
export const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** One line of text that markdown shows literally. */
export function plain(text: string): string {
  return text
    .replace(CONTROL, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>|]/g, '\\$&');
}

/** A path inside a code span. A backtick would end the span early, so it is dropped. */
export function code(text: string): string {
  return `\`${text.replace(CONTROL, '').replace(/`/g, '').replace(/\s+/g, ' ').trim()}\``;
}

/**
 * `url` is the finding's page on Cantina, when the extension knows it. It comes from the
 * extension's own settings, not from the finding.
 */
export function findingMarkdown(finding: Finding, url?: string): string {
  const title = plain(finding.title) || '(untitled)';
  const lines = [`## ${finding.number === null ? title : `#${finding.number} ${title}`}`, ''];
  lines.push(`- **Severity:** ${SEVERITY_LABEL[finding.severity]}`);
  const status = plain(finding.status.replace(/_/g, ' '));
  if (status) lines.push(`- **Status:** ${status}`);
  const reporter = plain(finding.createdBy ?? '');
  if (reporter) lines.push(`- **Reported by:** ${reporter}`);
  const labels = finding.labels.map(plain).filter(Boolean);
  if (labels.length > 0) lines.push(`- **Labels:** ${labels.join(', ')}`);
  if (finding.relatedFiles.length > 0) {
    lines.push(`- **Code:** ${finding.relatedFiles.map((file) => code(locationLabel(file))).join(', ')}`);
  }
  if (url) lines.push(`- **Cantina:** <${url}>`);
  const description = finding.description.replace(CONTROL, '').replace(/\r\n?/g, '\n').trim();
  if (description) lines.push('', description);
  return `${lines.join('\n')}\n`;
}

/**
 * Where a finding points, one `path:line` or `path:start-end` per line, as Cantina reports it
 * (paths relative to the repository). `only` narrows it to one place by index, or to the
 * places in one file by path. A path is someone else's text: it is flattened to one line, so
 * it cannot add lines of its own to what gets pasted, for instance into a terminal.
 */
export function findingLocations(finding: Finding, only?: number | string): string {
  const files =
    typeof only === 'number'
      ? finding.relatedFiles.slice(only, only + 1)
      : typeof only === 'string'
        ? finding.relatedFiles.filter((file) => file.path === only)
        : finding.relatedFiles;
  const labels = files
    .map((file) => ({ ...file, path: file.path.replace(CONTROL, '').replace(/\s+/g, ' ').trim() }))
    .filter((file) => file.path !== '')
    .map(locationLabel);
  return [...new Set(labels)].join('\n');
}
