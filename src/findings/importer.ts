// Imports findings through the user's own browser, for accounts that cannot create an API key.
//
// The Cantina findings endpoint answers a signed-in browser session, so the extension opens the
// endpoint in the browser and the user hands back what the page shows (copy, or save to a file).
// The sign-in stays in the browser: no cookie, token or key is read here.

import { parseFinding, parseFindingList } from './parse.ts';
import type { ParsedList } from './parse.ts';
import { findingsUrl } from './source.ts';

export interface ImportUi {
  /** Opens a findings page in the user's browser. */
  open(url: string): Promise<void>;
  /**
   * Waits for the user to hand over the text of the page that was just opened. `problem` says what
   * was wrong with the previous attempt, if there was one. Returns undefined when the user cancels.
   */
  read(page: number, problem?: string): Promise<string | undefined>;
}

export interface ImportResult {
  /** The findings exactly as Cantina returned them, so the saved file has the API's own shape. */
  findings: unknown[];
  total: number | null;
  /** True when maxPages was reached before the last page. */
  truncated: boolean;
}

/** A problem the user can fix by trying again; the message is shown to them. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

const NOT_JSON =
  'That is not the findings page. In the browser tab, select everything and copy it. ' +
  'If the tab shows a sign-in page, sign in to Cantina and reload the tab first.';

/** Collects the pages of one import, ignoring findings it has already seen. */
export class ImportSession {
  private readonly items: unknown[] = [];
  private readonly seen = new Set<string>();
  private total: number | null = null;

  /** Adds the text of one page. Throws ImportError when the text is not a page of findings. */
  add(text: string): { added: number; next: string | null } {
    let payload: unknown;
    try {
      payload = JSON.parse(text.trim());
    } catch {
      throw new ImportError(NOT_JSON);
    }
    let list: ParsedList;
    try {
      list = parseFindingList(payload);
    } catch {
      throw new ImportError(describeOtherAnswer(payload));
    }
    const raw = Array.isArray(payload) ? payload : (payload as { findings: unknown[] }).findings;
    let added = 0;
    for (const item of raw) {
      const finding = parseFinding(item);
      if (!finding || this.seen.has(finding.id)) continue;
      this.seen.add(finding.id);
      this.items.push(item);
      added++;
    }
    if (list.findings.length > 0 && added === 0) {
      throw new ImportError('That page was already imported. Copy the page that just opened in the browser.');
    }
    this.total = list.total ?? this.total;
    return { added, next: list.next };
  }

  result(truncated: boolean): ImportResult {
    return { findings: this.items, total: this.total, truncated };
  }
}

/** Cantina answers errors as JSON too; show what it said rather than "not findings". */
function describeOtherAnswer(payload: unknown): string {
  const record = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
  const said = [record.message, record.error, record.detail].find((v) => typeof v === 'string' && v !== '');
  const hint = 'Check that you are signed in to Cantina in that browser and can open this repository, then reload the tab.';
  return said
    ? `Cantina answered "${String(said).slice(0, 200)}" instead of findings. ${hint}`
    : `That page does not contain findings. ${hint}`;
}

/**
 * Walks through the repository's findings pages (100 findings each): opens a page, waits for its
 * text, and moves to the next page while Cantina reports one. Returns undefined when cancelled.
 */
export async function importFromBrowser(
  baseUrl: string,
  repositoryId: string,
  ui: ImportUi,
  maxPages = 50,
): Promise<ImportResult | undefined> {
  const session = new ImportSession();
  let cursor: string | null = null;
  for (let page = 1; page <= maxPages; page++) {
    await ui.open(findingsUrl(baseUrl, repositoryId, cursor));
    let next: string | null = null;
    for (let problem: string | undefined; ; ) {
      const text = await ui.read(page, problem);
      if (text === undefined) return undefined;
      try {
        next = session.add(text).next;
        break;
      } catch (err) {
        if (!(err instanceof ImportError)) throw err;
        problem = err.message;
      }
    }
    if (!next || next === cursor) return session.result(false);
    cursor = next;
  }
  return session.result(true);
}
