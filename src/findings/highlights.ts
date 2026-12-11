// Paints the lines each finding affects, in every visible editor.

import * as vscode from 'vscode';
import { locate } from './locate.ts';
import type { Anchor } from './locate.ts';
import type { FindingsStore } from './store.ts';
import { SEVERITIES, SEVERITY_LABEL, findingLabel, locationLabel } from './types.ts';
import type { Finding, RelatedFile, Severity } from './types.ts';

export interface LocatedFinding {
  finding: Finding;
  file: RelatedFile;
  fileIndex: number;
  range: vscode.Range;
  anchor: Anchor;
}

/** RGB per severity; the alpha is applied where the colour is used. */
const SEVERITY_RGB: Record<Severity, string> = {
  critical: '209, 26, 42',
  high: '241, 76, 76',
  medium: '232, 145, 45',
  low: '215, 186, 61',
  informational: '55, 148, 255',
  gas_optimization: '177, 128, 215',
  unknown: '138, 138, 138',
};

const ANCHOR_NOTE: Record<Anchor, string> = {
  exact: '',
  moved: 'The code has moved since this was reported; the highlight follows it.',
  unverified: 'Cantina sent no code snapshot for this location, so the lines are shown as reported.',
  stale: 'The reported code is no longer in this file. The lines shown are where it used to be.',
};

export class Highlights implements vscode.Disposable {
  private on = true;
  private readonly bySeverity = new Map<Severity, vscode.TextEditorDecorationType>();
  private readonly stale: vscode.TextEditorDecorationType;
  private readonly cache = new Map<string, { version: number; located: LocatedFinding[] }>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private pending: ReturnType<typeof setTimeout> | undefined;
  private readonly changed = new vscode.EventEmitter<boolean>();
  readonly onDidToggle = this.changed.event;
  private readonly refreshed = new vscode.EventEmitter<void>();
  /** Fires when the findings may sit somewhere else than before: new findings, edited code, other editors. */
  readonly onDidRefresh = this.refreshed.event;
  private readonly store: FindingsStore;

  /** `enabled` is the starting state, so a choice remembered from an earlier session applies at once. */
  constructor(store: FindingsStore, enabled = true) {
    this.store = store;
    this.on = enabled;
    for (const severity of SEVERITIES) {
      const rgb = SEVERITY_RGB[severity];
      this.bySeverity.set(
        severity,
        vscode.window.createTextEditorDecorationType({
          isWholeLine: true,
          backgroundColor: `rgba(${rgb}, 0.14)`,
          borderColor: `rgba(${rgb}, 0.9)`,
          borderStyle: 'solid',
          borderWidth: '0 0 0 3px',
          overviewRulerColor: `rgba(${rgb}, 0.8)`,
          overviewRulerLane: vscode.OverviewRulerLane.Right,
        }),
      );
    }
    this.stale = vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      borderColor: 'rgba(138, 138, 138, 0.9)',
      borderStyle: 'dashed',
      borderWidth: '0 0 0 3px',
      overviewRulerColor: 'rgba(138, 138, 138, 0.6)',
      overviewRulerLane: vscode.OverviewRulerLane.Right,
    });

    const dropStore = store.onChange(() => {
      this.cache.clear();
      this.refreshAll();
    });
    this.subscriptions.push(
      { dispose: dropStore },
      vscode.window.onDidChangeVisibleTextEditors(() => this.refreshAll()),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length === 0) return;
        // Re-anchor after the typing settles rather than on every keystroke.
        clearTimeout(this.pending);
        this.pending = setTimeout(() => this.refreshAll(), 200);
      }),
      vscode.workspace.onDidCloseTextDocument((document) => this.cache.delete(document.uri.toString())),
    );
    this.refreshAll();
  }

  get enabled(): boolean {
    return this.on;
  }

  setEnabled(on: boolean): void {
    if (this.on === on) return;
    this.on = on;
    this.refreshAll();
    this.changed.fire(on);
  }

  /** Where each finding sits in this document right now. Independent of whether highlights are shown. */
  locatedIn(document: vscode.TextDocument): LocatedFinding[] {
    const key = document.uri.toString();
    const cached = this.cache.get(key);
    if (cached && cached.version === document.version) return cached.located;

    const located: LocatedFinding[] = [];
    const matches = this.store.forPath(vscode.workspace.asRelativePath(document.uri, false));
    if (matches.length > 0) {
      const docLines = document.getText().split(/\r?\n/);
      for (const match of matches) {
        const at = locate(docLines, match.file.lines, match.file.relevantContent);
        if (!at) continue;
        // A same-named file elsewhere in the tree that does not contain the code is not the file meant.
        if (!match.exactPath && at.anchor === 'stale') continue;
        located.push({
          finding: match.finding,
          file: match.file,
          fileIndex: match.fileIndex,
          range: new vscode.Range(at.startLine, 0, at.endLine, docLines[at.endLine]?.length ?? 0),
          anchor: at.anchor,
        });
      }
    }
    this.cache.set(key, { version: document.version, located });
    return located;
  }

  refreshAll(): void {
    for (const editor of vscode.window.visibleTextEditors) this.refresh(editor);
    this.refreshed.fire();
  }

  private refresh(editor: vscode.TextEditor): void {
    const located = this.on ? this.locatedIn(editor.document) : [];
    const groups = new Map<vscode.TextEditorDecorationType, vscode.DecorationOptions[]>();
    for (const type of [...this.bySeverity.values(), this.stale]) groups.set(type, []);
    for (const item of located) {
      const type = item.anchor === 'stale' ? this.stale : this.bySeverity.get(item.finding.severity);
      if (type) groups.get(type)?.push({ range: item.range, hoverMessage: hover(item) });
    }
    for (const [type, options] of groups) editor.setDecorations(type, options);
  }

  dispose(): void {
    clearTimeout(this.pending);
    for (const type of this.bySeverity.values()) type.dispose();
    this.stale.dispose();
    for (const subscription of this.subscriptions) subscription.dispose();
    this.changed.dispose();
    this.refreshed.dispose();
  }
}

function hover(item: LocatedFinding): vscode.MarkdownString {
  const { finding } = item;
  const md = new vscode.MarkdownString(undefined, true);
  // Only these two commands may be run from the hover's links.
  md.isTrusted = { enabledCommands: ['cantinaLens.discussFinding', 'cantinaLens.revealFinding'] };
  md.appendMarkdown(`**${SEVERITY_LABEL[finding.severity]}** · `);
  // Finding text is someone else's: appendText escapes it.
  md.appendText(findingLabel(finding));
  md.appendMarkdown('\n\n');
  md.appendText(`${finding.status.replace(/_/g, ' ')} · reported at ${locationLabel(item.file)}`);
  const note = ANCHOR_NOTE[item.anchor];
  if (note) md.appendMarkdown(`\n\n_${note}_`);
  const args = encodeURIComponent(JSON.stringify([finding.id]));
  md.appendMarkdown(
    `\n\n[$(comment-discussion) Discuss with Claude](command:cantinaLens.discussFinding?${args})` +
      ` &nbsp;·&nbsp; [$(list-tree) Show in list](command:cantinaLens.revealFinding?${args})`,
  );
  return md;
}
