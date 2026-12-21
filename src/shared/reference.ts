// Recognises references to code in chat text, such as src/Vault.sol:18-23, Vault.sol#L20 or
// ./lib/math.rs:7:3, so the chat can turn them into links that open the file.

export interface CodeReference {
  /** As written, without a leading "./". May be absolute: the extension decides what it may open. */
  path: string;
  /** One-based. Absent when the reference names only a file. */
  startLine?: number;
  endLine?: number;
}

// A path: optional "/" or "./", folders, then a file name with an extension.
const PATH = String.raw`(?:\/|\.{1,2}\/)?(?:[\w.@+~-]+\/)*[\w.@+~-]*[\w@+~-]\.[A-Za-z][A-Za-z0-9]{0,9}`;
// A line or a range of lines: ":20", ":18-23", ":20:5" (line and column), "#L20", "#L18-L23".
const LINE = String.raw`(?::L?(\d+)(?:[-–]L?(\d+))?(?::\d+)?|#L(\d+)(?:-L?(\d+))?)`;

const WHOLE = new RegExp(`^(${PATH})${LINE}?$`);
/** The target of a Markdown link names a file on purpose, so it need not have an extension. */
const WHOLE_LENIENT = new RegExp(String.raw`^((?:\/|\.{1,2}\/)?[\w.@+~/-]*[\w@+~-])${LINE}?$`);
/** A reference inside running text. It may not start or end in the middle of a word, a path or a URL. */
export const REFERENCE_IN_TEXT = new RegExp(String.raw`(?<![\w/.:@#-])${PATH}(?:${LINE}(?!\w)|(?![\w/]))`, 'g');

/**
 * A line or a range of lines named with no file: "line 20", "lines 18-23", "lines 18 to 23".
 * Which file is meant is not in the text, so it is a link only when the chat knows (see
 * renderMarkdown). The groups are named so the pattern can be joined to REFERENCE_IN_TEXT.
 */
export const BARE_LINES = String.raw`(?<![\w/.:@#-])[Ll]ines?\s+(?<bareStart>\d{1,7})(?:\s?(?:-|–|to|through)\s?(?<bareEnd>\d{1,7}))?(?![\w:#]|\.\w)`;

/** File types that are linked even as a bare name with no folder and no line, like "Vault.sol". */
const SOURCE_EXTENSIONS = new Set(
  (
    'sol vy yul huff fe rs go ts tsx js jsx mjs cjs py move cairo nr circom c h cc cpp hpp java kt swift rb php cs sh ' +
    'json toml yaml yml md txt lock sql proto html css'
  ).split(' '),
);

/**
 * The reference that `text` is, as a whole, or undefined when it is something else.
 * "msg.sender" and "e.g." are not references: a name with no folder and no line number
 * counts only when it ends in a source file extension.
 */
export function parseReference(text: string, lenient = false): CodeReference | undefined {
  const match = (lenient ? WHOLE_LENIENT : WHOLE).exec(text);
  if (!match) return undefined;
  const path = (match[1] ?? '').replace(/^\.\//, '');
  if (!/[A-Za-z]/.test(path)) return undefined;
  // Nothing in the repository is reached by climbing out of it.
  if (path.split('/').includes('..')) return undefined;
  const start = Number(match[2] ?? match[4] ?? 0);
  const end = Number(match[3] ?? match[5] ?? 0);
  if (!start) {
    const extension = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
    const plausible = lenient || path.includes('/') || SOURCE_EXTENSIONS.has(extension);
    return plausible ? { path } : undefined;
  }
  return { path, startLine: start, endLine: end >= start ? end : start };
}

/** "src/Vault.sol", "src/Vault.sol:20" or "src/Vault.sol:18-23". */
export function referenceLabel(ref: CodeReference): string {
  if (!ref.startLine) return ref.path;
  const lines = ref.endLine && ref.endLine !== ref.startLine ? `${ref.startLine}-${ref.endLine}` : `${ref.startLine}`;
  return `${ref.path}:${lines}`;
}

const segmentsOf = (path: string): string[] => path.split('/').filter(Boolean);
const tail = (segments: string[], count: number): string => segments.slice(-count).join('/');

/** Whether two paths can be the same file written two ways: src/Vault.sol, /repo/src/Vault.sol, Vault.sol. */
export function sameFile(a: string, b: string): boolean {
  const [one, other] = [segmentsOf(a.replace(/^\.\//, '')), segmentsOf(b.replace(/^\.\//, ''))];
  return one.length > 0 && other.length > 0 && tail(other, one.length) === tail(one, other.length);
}

/**
 * What a link to `ref` shows: the file name and the lines, like "Vault.sol:18-23". The folders
 * are left out, since the link's tooltip has the whole path. `paths` are the other files
 * referred to in the same message: if one of them has the same name, as many folders are kept
 * as it takes to tell the two apart.
 */
export function shortLabel(ref: CodeReference, paths: readonly string[] = []): string {
  const own = segmentsOf(ref.path);
  const rivals = [...new Set(paths)]
    .map(segmentsOf)
    // The same file written two ways (src/Vault.sol and /repo/src/Vault.sol) is not a rival.
    .filter((other) => tail(other, own.length) !== tail(own, other.length));
  let keep = 1;
  while (keep < own.length && rivals.some((other) => tail(other, keep) === tail(own, keep))) keep++;
  return referenceLabel({ ...ref, path: tail(own, keep) || ref.path });
}
