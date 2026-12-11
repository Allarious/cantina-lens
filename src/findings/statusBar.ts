// The words on the status bar item: how many findings are loaded and, when the file being
// read has some, how many of them are in it. Only counts go in, never text from a finding:
// the status bar would read "$(…)" in someone else's title as an icon.

export interface StatusInput {
  /** Whether the highlights are shown. */
  highlightsOn: boolean;
  /** Findings loaded and shown (hidden ones are not counted). */
  count: number;
  /** How many of those sit in the file of the active editor. */
  inFile: number;
}

const plural = (n: number): string => (n === 1 ? 'finding' : 'findings');

/** For example "$(eye) Cantina 12", or "$(eye) Cantina 12 · 2 in file". */
export function statusText({ highlightsOn, count, inFile }: StatusInput): string {
  return `$(${highlightsOn ? 'eye' : 'eye-closed'}) Cantina ${count}${inFile > 0 ? ` · ${inFile} in file` : ''}`;
}

/** The first lines of the tooltip: what is loaded, what a click does, what is in this file. */
export function statusSummary({ highlightsOn, count, inFile }: StatusInput): string {
  const loaded = highlightsOn
    ? `${count} Cantina ${plural(count)} highlighted. Click to hide.`
    : `${count} Cantina ${plural(count)} loaded, highlights hidden. Click to show.`;
  if (inFile <= 0) return loaded;
  const here = inFile === 1 ? '1 of them is in this file' : `${inFile} of them are in this file`;
  return `${loaded}\n${count === 1 ? 'It is in this file' : here}. Step through with Go to Next Finding in File.`;
}
