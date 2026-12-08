// The findings loaded for this workspace, indexed by file name so an editor can ask
// "which findings touch this file?" without scanning all of them.

import { baseName, matchPath } from './match.ts';
import { isClosed } from './types.ts';
import type { Finding, RelatedFile } from './types.ts';

export interface FileMatch {
  finding: Finding;
  file: RelatedFile;
  /** Position of `file` in `finding.relatedFiles`. */
  fileIndex: number;
  /** False when only the tail of the path matched. */
  exactPath: boolean;
}

export class FindingsStore {
  /** Everything loaded. */
  private everything: Finding[] = [];
  /** What the panel and the highlights show: `everything` less the closed findings when those are hidden. */
  private items: Finding[] = [];
  private closedHidden = false;
  private byId = new Map<string, Finding>();
  private byBaseName = new Map<string, Array<Omit<FileMatch, 'exactPath'>>>();
  private listeners = new Set<() => void>();

  /** Where the findings came from, for display ("Cantina API", a file name, or ""). */
  origin = '';
  /** When the findings were imported, if the file records it. Shown so stale findings stand out. */
  importedAt: Date | null = null;

  /** The findings shown, which leaves out closed ones while they are hidden. */
  get findings(): readonly Finding[] {
    return this.items;
  }

  /** How many loaded findings are left out of `findings` right now. */
  get hiddenCount(): number {
    return this.everything.length - this.items.length;
  }

  get hidesClosed(): boolean {
    return this.closedHidden;
  }

  /** Hides or shows rejected, duplicate, spam and withdrawn findings. */
  setHideClosed(hide: boolean): void {
    if (this.closedHidden === hide) return;
    this.closedHidden = hide;
    this.index();
  }

  /** Any loaded finding, shown or not, so a link to a hidden one still resolves. */
  get(id: string): Finding | undefined {
    return this.byId.get(id);
  }

  set(findings: Finding[], origin: string, importedAt: Date | null = null): void {
    this.everything = findings;
    this.origin = origin;
    this.importedAt = importedAt;
    this.byId = new Map(findings.map((finding) => [finding.id, finding]));
    this.index();
  }

  private index(): void {
    this.items = this.closedHidden ? this.everything.filter((finding) => !isClosed(finding)) : this.everything;
    this.byBaseName = new Map();
    for (const finding of this.items) {
      finding.relatedFiles.forEach((file, fileIndex) => {
        const key = baseName(file.path);
        const bucket = this.byBaseName.get(key);
        if (bucket) bucket.push({ finding, file, fileIndex });
        else this.byBaseName.set(key, [{ finding, file, fileIndex }]);
      });
    }
    for (const listener of this.listeners) listener();
  }

  /** Findings with a related file that is, or could be, the given workspace-relative path. */
  forPath(relativePath: string): FileMatch[] {
    const matches: FileMatch[] = [];
    for (const candidate of this.byBaseName.get(baseName(relativePath)) ?? []) {
      const kind = matchPath(relativePath, candidate.file.path);
      if (kind) matches.push({ ...candidate, exactPath: kind === 'exact' });
    }
    return matches;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
