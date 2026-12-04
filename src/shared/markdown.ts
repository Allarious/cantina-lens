// A small Markdown renderer for chat replies. It produces inert HTML: every piece of input is
// escaped, web links are shown as text and images are not loaded, so a reply cannot make the
// webview fetch anything or go anywhere.
//
// The one thing that is clickable is a reference to code (src/Vault.sol:20). It becomes an
// <a class="ref"> with no href: the chat's own script reports a click to the extension, which
// opens the file only if it is inside the workspace.

import { REFERENCE_IN_TEXT, parseReference, referenceLabel } from './reference.ts';
import type { CodeReference } from './reference.ts';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A link to code. `label` is HTML that is already escaped. */
export function referenceLink(ref: CodeReference, label: string): string {
  const lines =
    (ref.startLine ? ` data-start="${ref.startLine}"` : '') + (ref.endLine ? ` data-end="${ref.endLine}"` : '');
  const path = escapeHtml(ref.path);
  const title = escapeHtml(`Open ${referenceLabel(ref)}`);
  return `<a class="ref" role="link" tabindex="0" data-path="${path}"${lines} title="${title}">${label}</a>`;
}

function emphasis(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, '$1<em>$2</em>');
}

/** Running text. References to code written out in it, like src/Vault.sol:20, become links. */
function plain(text: string): string {
  // The characters a reference is made of are not changed by escaping, so it can be found afterwards.
  return emphasis(text).replace(REFERENCE_IN_TEXT, (found) => {
    const ref = parseReference(found);
    return ref ? referenceLink(ref, found) : found;
  });
}

/** A code span. One that is nothing but a reference, like `src/Vault.sol:20`, is a link. */
function codeSpan(inner: string, linked: boolean): string {
  const code = `<code>${escapeHtml(inner)}</code>`;
  const ref = linked ? parseReference(inner.trim()) : undefined;
  return ref ? referenceLink(ref, code) : code;
}

const CODE_SPAN = /(`[^`\n]+`)/g;
// A code span, or a Markdown link or image. The label of a link may hold code spans.
const TOKEN = /(`[^`\n]+`)|(!?)\[((?:`[^`\n]*`|[^\]\n`])+)\]\(([^)\s]+)\)/g;

/** The text of a link: code and emphasis, and no links of its own. */
function linkLabel(text: string): string {
  return text
    .split(CODE_SPAN)
    .map((part, index) => (index % 2 === 1 ? codeSpan(part.slice(1, -1), false) : emphasis(part)))
    .join('');
}

function inline(text: string): string {
  let out = '';
  let last = 0;
  // Code spans are taken as they come, so nothing inside them is treated as a link or emphasis.
  for (const match of text.matchAll(TOKEN)) {
    out += plain(text.slice(last, match.index));
    last = match.index + match[0].length;
    if (match[1]) {
      out += codeSpan(match[1].slice(1, -1), true);
      continue;
    }
    const label = linkLabel(match[3] ?? '');
    const target = match[4] ?? '';
    // A link whose target is a file in the repository jumps to the code. Any other target
    // (a web address, an image) stays text.
    const ref = match[2] ? undefined : parseReference(target, true);
    out += ref ? referenceLink(ref, label) : `${label} <span class="url">(${escapeHtml(target)})</span>`;
  }
  return out + plain(text.slice(last));
}

const FENCE = /^\s*```\s*([\w+#.-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = (): void => {
    if (paragraph.length) out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
    paragraph = [];
  };
  /** Consumes consecutive lines matching `pattern`, returning their captured text. */
  const take = (pattern: RegExp, from: number): { items: string[]; next: number } => {
    const items: string[] = [];
    let i = from;
    for (let m = pattern.exec(lines[i] ?? ''); m && i < lines.length; m = pattern.exec(lines[i] ?? '')) {
      items.push(m[1] ?? '');
      i++;
    }
    return { items, next: i };
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';

    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      i++;
      // A reply still streaming has not closed its fence yet: the rest is code.
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      i++;
      const lang = fence[1] ? ` data-lang="${escapeHtml(fence[1])}"` : '';
      out.push(`<pre${lang}><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      // Chat headings stay small: "#" renders as h3, deeper levels as h4 to h6.
      const level = Math.min((heading[1] ?? '#').length + 2, 6);
      out.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) {
      flush();
      out.push('<hr>');
      i++;
      continue;
    }

    if (TABLE_ROW.test(line) && TABLE_DIVIDER.test(lines[i + 1] ?? '')) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? '')) rows.push(cells(lines[i++] ?? ''));
      out.push(
        '<table><thead><tr>' +
          head.map((cell) => `<th>${inline(cell)}</th>`).join('') +
          '</tr></thead><tbody>' +
          rows.map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`).join('') +
          '</tbody></table>',
      );
      continue;
    }

    if (BULLET.test(line) || NUMBERED.test(line)) {
      flush();
      const ordered = !BULLET.test(line);
      const { items, next } = take(ordered ? NUMBERED : BULLET, i);
      i = next;
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</${tag}>`);
      continue;
    }

    if (QUOTE.test(line)) {
      flush();
      const { items, next } = take(QUOTE, i);
      i = next;
      out.push(`<blockquote>${items.map(inline).join('<br>')}</blockquote>`);
      continue;
    }

    if (line.trim() === '') flush();
    else paragraph.push(line);
    i++;
  }
  flush();
  return out.join('\n');
}
