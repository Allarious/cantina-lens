// A small Markdown renderer for chat replies. It produces inert HTML: every piece of input is
// escaped, web links are shown as text and images are not loaded, so a reply cannot make the
// webview fetch anything or go anywhere.
//
// The one thing that is clickable is a reference to code (src/Vault.sol:20). It becomes an
// <a class="ref"> with no href: the chat's own script reports a click to the extension, which
// opens the file only if it is inside the workspace. A link shows the file name and the lines
// (Vault.sol:20), with the whole path in its tooltip.
//
// "line 20" with no file is a link too, but only when the chat says which file the conversation
// is about and the reply names no other file. Otherwise it stays text: nothing is guessed.

import { BARE_LINES, REFERENCE_IN_TEXT, parseReference, referenceLabel, sameFile, shortLabel } from './reference.ts';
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

/**
 * The links of one message whose text is the reference itself. What they show depends on the
 * other files the message refers to (see shortLabel), which is only known once all of it has
 * been read, so each leaves a numbered slot that is filled in at the end.
 */
interface Slots extends Array<CodeReference> {
  /** The one file the conversation is about, when there is exactly one. */
  file?: string;
  /** Lines named with no file ("line 20"), as [first line, last line, the text as escaped HTML]. */
  bare?: Array<[number, number, string]>;
}
const SLOT = /\u0000(\d+)\u0000/g;
const BARE_SLOT = /\u0000b(\d+)\u0000/g;
const REFERENCE_OR_BARE_LINES = new RegExp(`${REFERENCE_IN_TEXT.source}|${BARE_LINES}`, 'g');

function shortLink(ref: CodeReference, slots: Slots, asCode: boolean): string {
  const slot = `\u0000${slots.push(ref) - 1}\u0000`;
  return referenceLink(ref, asCode ? `<code>${slot}</code>` : slot);
}

function fillSlots(html: string, slots: Slots): string {
  const paths = slots.map((ref) => ref.path);
  const file = slots.file;
  // "line 20" means the conversation's file only while the reply names no other file. Once it
  // does, the line could be in either, and a link to the wrong one is worse than none.
  const known = file !== undefined && paths.every((path) => sameFile(path, file));
  return html
    .replace(BARE_SLOT, (_, index: string) => {
      const [startLine, endLine, text] = slots.bare?.[Number(index)] ?? [0, 0, ''];
      return known && file !== undefined ? referenceLink({ path: file, startLine, endLine }, text) : text;
    })
    .replace(SLOT, (_, index: string) => {
      const ref = slots[Number(index)];
      return ref ? escapeHtml(shortLabel(ref, paths)) : '';
    });
}

function emphasis(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, '$1<em>$2</em>');
}

/** Running text. References to code written out in it, like src/Vault.sol:20, become links. */
function plain(text: string, slots: Slots): string {
  // The characters a reference is made of are not changed by escaping, so it can be found afterwards.
  const html = emphasis(text);
  if (slots.file === undefined) {
    return html.replace(REFERENCE_IN_TEXT, (found) => {
      const ref = parseReference(found);
      return ref ? shortLink(ref, slots, false) : found;
    });
  }
  // One pass for both, so that "line 20" is never looked for inside a link already made.
  return html.replace(REFERENCE_OR_BARE_LINES, (found: string, ...rest: unknown[]) => {
    const groups = rest[rest.length - 1] as { bareStart?: string; bareEnd?: string };
    if (groups.bareStart === undefined) {
      const ref = parseReference(found);
      return ref ? shortLink(ref, slots, false) : found;
    }
    const start = Number(groups.bareStart);
    const end = Number(groups.bareEnd ?? 0);
    if (!start) return found;
    // Whether it becomes a link is decided once the whole reply has been read (see fillSlots).
    const bare = (slots.bare ??= []);
    return `\u0000b${bare.push([start, end >= start ? end : start, found]) - 1}\u0000`;
  });
}

/** A code span. One that is nothing but a reference, like `src/Vault.sol:20`, is a link. */
function codeSpan(inner: string, slots?: Slots): string {
  const ref = slots ? parseReference(inner.trim()) : undefined;
  return ref && slots ? shortLink(ref, slots, true) : `<code>${escapeHtml(inner)}</code>`;
}

const CODE_SPAN = /(`[^`\n]+`)/g;
// A code span, or a Markdown link or image. The label of a link may hold code spans.
const TOKEN = /(`[^`\n]+`)|(!?)\[((?:`[^`\n]*`|[^\]\n`])+)\]\(([^)\s]+)\)/g;

/** The text of a link: code and emphasis, and no links of its own. */
function linkLabel(text: string): string {
  return text
    .split(CODE_SPAN)
    .map((part, index) => (index % 2 === 1 ? codeSpan(part.slice(1, -1)) : emphasis(part)))
    .join('');
}

function inlineText(text: string, slots: Slots): string {
  let out = '';
  let last = 0;
  // Code spans are taken as they come, so nothing inside them is treated as a link or emphasis.
  for (const match of text.matchAll(TOKEN)) {
    out += plain(text.slice(last, match.index), slots);
    last = match.index + match[0].length;
    if (match[1]) {
      out += codeSpan(match[1].slice(1, -1), slots);
      continue;
    }
    const label = match[3] ?? '';
    const target = match[4] ?? '';
    // A link whose target is a file in the repository jumps to the code. Any other target
    // (a web address, an image) stays text.
    const ref = match[2] ? undefined : parseReference(target, true);
    if (!ref) {
      out += `${linkLabel(label)} <span class="url">(${escapeHtml(target)})</span>`;
      continue;
    }
    // A label that only repeats where the link goes is shown in the short form, like any other
    // reference. A label with words of its own ([the update](src/Vault.sol#L22)) is kept.
    const bare = label.replace(/^`(.*)`$/, '$1').trim();
    const repeats = bare === target || parseReference(bare) !== undefined;
    out += repeats ? shortLink(ref, slots, label.startsWith('`')) : referenceLink(ref, linkLabel(label));
  }
  return out + plain(text.slice(last), slots);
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

/**
 * The text of each fenced code block in `source`, in order: block n here is the n-th <pre> that
 * renderMarkdown draws, which is how a "Copy" control on a block finds the text to copy.
 */
export function codeBlocks(source: string): string[] {
  const lines = source.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!FENCE.test(lines[i++] ?? '')) continue;
    const body: string[] = [];
    while (i < lines.length && !FENCE.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
    i++;
    blocks.push(body.join('\n'));
  }
  return blocks;
}

/**
 * `file` is the one file the conversation is about, if there is exactly one: with it, lines
 * named with no file ("line 20", "lines 18-23") link to that file.
 */
export function renderMarkdown(source: string, file?: string): string {
  // NUL marks a slot (see Slots), so none may come in with the text.
  const lines = source.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const slots: Slots = [];
  if (file) slots.file = file;
  const inline = (text: string): string => inlineText(text, slots);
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
  return fillSlots(out.join('\n'), slots);
}
