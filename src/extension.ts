// Entry point: loads findings, shows them in the side panel and on the code, and opens the
// side chat with the current selection.

import * as path from 'node:path';
import * as vscode from 'vscode';
import { ChatPanel } from './claude/chatPanel.ts';
import type { ChatSettings } from './claude/chatPanel.ts';
import type { Attachment, ChatMode } from './claude/prompt.ts';
import { importedAgo, parseImportedAt } from './findings/age.ts';
import { findingLocations, findingMarkdown } from './findings/copy.ts';
import { Highlights } from './findings/highlights.ts';
import { importFromBrowser } from './findings/importer.ts';
import type { ImportUi } from './findings/importer.ts';
import { normalizePath } from './findings/match.ts';
import { step } from './findings/navigate.ts';
import { parseFindingList, parseFindingsText } from './findings/parse.ts';
import { extractRepositoryId, fetchFindings } from './findings/source.ts';
import { statusSummary, statusText } from './findings/statusBar.ts';
import { FindingsStore } from './findings/store.ts';
import { FindingsTree } from './findings/tree.ts';
import { parseGroupBy } from './findings/group.ts';
import type { GroupBy, Node } from './findings/tree.ts';
import type { Finding } from './findings/types.ts';
import type { CodeReference } from './shared/reference.ts';

const DEFAULT_BASE_URL = 'https://cantina.xyz';

const SECTION = 'cantinaLens';
const API_KEY_SECRET = 'cantinaLens.apiKey';
const VIEW_ID = 'cantinaLens.findings';
/** workspaceState key: whether highlights are shown in this workspace, kept across window reloads. */
const HIGHLIGHTS_STATE_KEY = 'cantinaLens.highlightsOn';
/** workspaceState key: whether rejected, duplicate, spam and withdrawn findings are hidden here. */
const HIDE_CLOSED_STATE_KEY = 'cantinaLens.hideClosed';
/** workspaceState key: "file" when the panel lists findings by file here, otherwise by severity. */
const GROUP_BY_STATE_KEY = 'cantinaLens.groupBy';

export interface CantinaLensApi {
  store: FindingsStore;
  highlights: Highlights;
  tree: FindingsTree;
  reload(): Promise<void>;
  chat(): ChatPanel | undefined;
  /** The highlights choice stored for this workspace, or undefined when none was made yet. */
  savedHighlights(): boolean | undefined;
  /** The Findings panel's description and the status bar item, as shown now. */
  chrome(): { description: string | undefined; statusText: string; statusTooltip: string };
  /**
   * The browser import with its user interaction supplied by the caller. Without `repository` it
   * uses the loaded findings' repository, and asks only when that is not known.
   * Returns how many findings were saved.
   */
  importFromBrowser(ui: ImportUi, repository?: string): Promise<number | undefined>;
}

export async function activate(context: vscode.ExtensionContext): Promise<CantinaLensApi> {
  const store = new FindingsStore();
  // Set before anything is loaded, so hidden findings never flash up on a reload.
  store.setHideClosed(context.workspaceState.get<boolean>(HIDE_CLOSED_STATE_KEY) === true);
  // Someone who hid the highlights in this workspace should not have them come back on reload.
  const highlights = new Highlights(store, context.workspaceState.get<boolean>(HIGHLIGHTS_STATE_KEY) !== false);
  const tree = new FindingsTree(store, parseGroupBy(context.workspaceState.get<unknown>(GROUP_BY_STATE_KEY)));
  // The menu offers the two groupings the panel is not in.
  void vscode.commands.executeCommand('setContext', 'cantinaLens.groupBy', tree.groupBy);
  const view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: tree, showCollapseAll: true });
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  status.command = 'cantinaLens.toggleHighlights';
  context.subscriptions.push(highlights, view, status);

  const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(SECTION);
  const folder = (): vscode.WorkspaceFolder | undefined => vscode.workspace.workspaceFolders?.[0];
  const setting = (key: string): string => (config().get<string>(key) ?? '').trim();

  const chatSettings = (): ChatSettings => ({
    claudePath: setting('claudePath') || 'claude',
    model: setting('claudeModel'),
    cwd: folder()?.uri.fsPath,
  });
  const openChat = (): ChatPanel => ChatPanel.show(context, chatSettings, openReference);
  const baseUrl = (): string => (setting('apiBaseUrl') || DEFAULT_BASE_URL).replace(/\/+$/, '');

  /** The Cantina repository the loaded findings belong to, when known. Used for links to the web app. */
  let repositoryId: string | null = null;
  const show = (findings: Finding[], origin: string, repository: string | null, importedAt: Date | null = null): void => {
    repositoryId = repository;
    tree.hasWebLinks = repository !== null;
    store.set(findings, origin, importedAt);
  };

  const updateChrome = (): void => {
    const count = store.findings.length;
    const hidden = store.hiddenCount;
    void vscode.commands.executeCommand('setContext', 'cantinaLens.highlightsOn', highlights.enabled);
    void vscode.commands.executeCommand('setContext', 'cantinaLens.closedHidden', store.hidesClosed);
    // Everything loaded is hidden: the panel says so instead of "No findings loaded".
    void vscode.commands.executeCommand('setContext', 'cantinaLens.allHidden', count === 0 && hidden > 0);
    const filter = tree.filter;
    void vscode.commands.executeCommand('setContext', 'cantinaLens.filtered', filter !== '');
    // Findings are loaded but none matches: the panel says so and offers to clear the filter.
    void vscode.commands.executeCommand(
      'setContext',
      'cantinaLens.filterEmpty',
      filter !== '' && count > 0 && tree.shownCount === 0,
    );
    view.badge = count ? { value: count, tooltip: `${count} Cantina findings` } : undefined;
    const age = store.importedAt ? importedAgo(store.importedAt, new Date()) : '';
    // The filter is the user's own text, shown as a plain description; long ones are cut short.
    const filtered = filter
      ? `filter "${filter.length > 30 ? `${filter.slice(0, 30)}…` : filter}": ${tree.shownCount} of ${count}`
      : '';
    view.description =
      [store.origin, age, hidden ? `${hidden} closed hidden` : '', filtered].filter(Boolean).join(' · ') || undefined;
    if (count === 0) {
      status.hide();
      return;
    }
    // Counted by finding, not by place: a finding reported at two places in the file is one.
    const editor = vscode.window.activeTextEditor;
    const inFile = editor ? new Set(highlights.locatedIn(editor.document).map((item) => item.finding.id)).size : 0;
    const input = { highlightsOn: highlights.enabled, count, inFile };
    status.text = statusText(input);
    status.tooltip =
      statusSummary(input) +
      (hidden ? `\n${hidden} rejected, duplicate, spam or withdrawn findings hidden.` : '') +
      (store.importedAt ? `\nImported ${store.importedAt.toLocaleString()} (${age.replace(/^imported /, '')}).` : '');
    status.show();
  };
  store.onChange(updateChrome);
  // "imported 2 hours ago" ages while the window stays open: refresh it now and then.
  const ageTimer = setInterval(() => {
    if (store.importedAt) updateChrome();
  }, 5 * 60_000);
  context.subscriptions.push({ dispose: () => clearInterval(ageTimer) });
  context.subscriptions.push(
    // The count for "this file" follows the editor in front, and the code as it is edited.
    vscode.window.onDidChangeActiveTextEditor(updateChrome),
    highlights.onDidRefresh(updateChrome),
    highlights.onDidToggle(updateChrome),
    highlights.onDidToggle((on) => void context.workspaceState.update(HIGHLIGHTS_STATE_KEY, on)),
  );

  const findingsFile = (): vscode.Uri | undefined => {
    const file = setting('findingsFile') || '.cantina/findings.json';
    if (file.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(file)) return vscode.Uri.file(file);
    const root = folder();
    return root ? vscode.Uri.joinPath(root.uri, file) : undefined;
  };

  /** Loads findings from the configured source. Failures are shown and leave the current list in place. */
  const reload = async (): Promise<void> => {
    try {
      if (setting('source') === 'api') {
        const repository = extractRepositoryId(setting('repositoryId'));
        const apiKey = await context.secrets.get(API_KEY_SECRET);
        if (!repository || !apiKey) {
          show([], '', null);
          return;
        }
        const result = await vscode.window.withProgress({ location: { viewId: VIEW_ID } }, () =>
          fetchFindings({ baseUrl: baseUrl(), repositoryId: repository, apiKey }),
        );
        show(result.findings, 'Cantina', repository);
        if (result.truncated) {
          void vscode.window.showWarningMessage(
            `Cantina Lens: showing the first ${result.findings.length} findings; the repository has more.`,
          );
        }
        return;
      }
      const uri = findingsFile();
      let bytes: Uint8Array | undefined;
      try {
        bytes = uri ? await vscode.workspace.fs.readFile(uri) : undefined;
      } catch {
        bytes = undefined; // No findings file yet: an empty panel with its welcome text.
      }
      if (!uri || !bytes) {
        show([], '', null);
        return;
      }
      const payload = parseFindingsText(new TextDecoder().decode(bytes), vscode.workspace.asRelativePath(uri, false));
      // An imported file records which repository it came from.
      const recorded = payload as { repositoryId?: unknown; importedAt?: unknown } | null;
      show(
        parseFindingList(payload).findings,
        vscode.workspace.asRelativePath(uri, false),
        typeof recorded?.repositoryId === 'string' ? extractRepositoryId(recorded.repositoryId) : null,
        parseImportedAt(recorded?.importedAt),
      );
    } catch (err) {
      void vscode.window.showErrorMessage(`Cantina Lens: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      updateChrome();
    }
  };

  // Pick up a findings file that is added or rewritten while the editor is open.
  let watcher: vscode.FileSystemWatcher | undefined;
  const watch = (): void => {
    watcher?.dispose();
    watcher = undefined;
    const uri = findingsFile();
    const root = folder();
    if (!uri || !root || setting('source') === 'api') return;
    const relative = vscode.workspace.asRelativePath(uri, false);
    if (relative === uri.fsPath) return; // Outside the workspace: reload by hand.
    watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, relative));
    watcher.onDidChange(reload);
    watcher.onDidCreate(reload);
    watcher.onDidDelete(reload);
  };
  context.subscriptions.push(
    { dispose: () => watcher?.dispose() },
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(SECTION)) return;
      watch();
      void reload();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      watch();
      void reload();
    }),
  );

  /** A command can receive a tree node (context menu) or a finding ID (hover link). */
  const findingOf = (arg: unknown): Finding | undefined => {
    if (typeof arg === 'string') return store.get(arg);
    const node = arg as Partial<Node> | undefined;
    return node && 'finding' in node ? node.finding : undefined;
  };

  const exists = async (uri: vscode.Uri): Promise<boolean> => {
    try {
      return (await vscode.workspace.fs.stat(uri)).type === vscode.FileType.File;
    } catch {
      return false;
    }
  };

  /**
   * The workspace file a finding's path refers to. Tries the path as given, then drops leading
   * folders one at a time, for workspaces that are a subfolder of the audited repository.
   */
  const resolveFile = async (findingPath: string): Promise<vscode.Uri | undefined> => {
    const segments = normalizePath(findingPath).split('/').filter(Boolean);
    for (let skip = 0; skip < segments.length; skip++) {
      const tail = segments.slice(skip).join('/');
      for (const root of vscode.workspace.workspaceFolders ?? []) {
        const direct = vscode.Uri.joinPath(root.uri, tail);
        if (await exists(direct)) return direct;
      }
      const glob = `**/${tail.replace(/[[\]{}*?]/g, '[$&]')}`;
      const [hit] = await vscode.workspace.findFiles(glob, '**/node_modules/**', 1);
      if (hit) return hit;
    }
    return undefined;
  };

  /**
   * Opens code that a chat reply points at and selects the lines. The path is text Claude
   * wrote, possibly steered by the code under review, so it is only ever resolved to a file
   * inside the workspace. Returns whether a file was opened.
   */
  async function openReference(ref: CodeReference, chatColumn: vscode.ViewColumn | undefined): Promise<boolean> {
    let uri: vscode.Uri | undefined;
    if (path.isAbsolute(ref.path)) {
      // Claude sometimes cites the full path it read. Inside a workspace folder that is fine.
      for (const root of vscode.workspace.workspaceFolders ?? []) {
        const relative = path.relative(root.uri.fsPath, ref.path);
        if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
        const inside = vscode.Uri.joinPath(root.uri, relative.split(path.sep).join('/'));
        if (await exists(inside)) uri = inside;
      }
    }
    uri ??= await resolveFile(ref.path);
    if (!uri) {
      void vscode.window.showWarningMessage(`Cantina Lens: ${ref.path} is not in this workspace.`);
      return false;
    }
    const document = await vscode.workspace.openTextDocument(uri);
    // Next to the chat, not on top of it.
    const other = vscode.window.visibleTextEditors.find((e) => e.viewColumn !== undefined && e.viewColumn !== chatColumn);
    const viewColumn =
      other?.viewColumn ?? (chatColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One);
    const editor = await vscode.window.showTextDocument(document, { viewColumn, preview: true });
    if (ref.startLine) {
      const last = document.lineCount - 1;
      const start = Math.min(ref.startLine - 1, last);
      const end = Math.min(Math.max((ref.endLine ?? ref.startLine) - 1, start), last);
      const range = new vscode.Range(start, 0, end, document.lineAt(end).text.length);
      editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
    return true;
  }

  const openLocation = async (arg: unknown, index = 0): Promise<void> => {
    const finding = findingOf(arg);
    const file = finding?.relatedFiles[index];
    if (!finding || !file) return;
    const uri = await resolveFile(file.path);
    if (!uri) {
      void vscode.window.showWarningMessage(`Cantina Lens: ${file.path} is not in this workspace.`);
      return;
    }
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document, { preview: true });
    const located = highlights
      .locatedIn(document)
      .find((item) => item.finding.id === finding.id && item.fileIndex === index);
    if (!located) return;
    editor.selection = new vscode.Selection(located.range.start, located.range.start);
    editor.revealRange(located.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  };

  /**
   * Moves the cursor to the next (or previous) finding in the open file, as F8 does for
   * problems. Works with the highlights hidden too: the findings are still located.
   */
  const goToFinding = (direction: 1 | -1): void => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage('Cantina Lens: open a file to move between its findings.');
      return;
    }
    const located = highlights.locatedIn(editor.document);
    const next = step(
      located.map((item) => item.range.start.line),
      editor.selection.active.line,
      direction,
    );
    if (!next) {
      void vscode.window.setStatusBarMessage('Cantina Lens: no findings in this file.', 4000);
      return;
    }
    const at = new vscode.Position(next.line, 0);
    editor.selection = new vscode.Selection(at, at);
    const range = located.find((item) => item.range.start.line === next.line)?.range ?? new vscode.Range(at, at);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    // A count, not the finding's title: the title is someone else's text, and the status bar
    // would read "$(…)" in it as an icon.
    const end = direction === 1 ? 'first' : 'last';
    void vscode.window.setStatusBarMessage(
      `Cantina Lens: finding ${next.position} of ${next.total} in this file${next.wrapped && next.total > 1 ? ` (back to the ${end})` : ''}`,
      4000,
    );
  };

  /**
   * Opens the side chat with the selection attached. `tutor` also switches the chat to tutor
   * mode; without it the chat stays in the mode it is in, so more code can be added to a
   * tutoring session with the ordinary command.
   */
  const discussSelection = (mode?: ChatMode): void => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage(
        `Cantina Lens: open a file and select the code to ${mode === 'tutor' ? 'learn' : 'discuss'}.`,
      );
      return;
    }
    const { document, selection } = editor;
    // With nothing selected, the line the cursor is on.
    const range = selection.isEmpty ? document.lineAt(selection.active.line).range : selection;
    const endsAtLineStart = range.end.character === 0 && range.end.line > range.start.line;
    const attachments: Attachment[] = [
      {
        kind: 'code',
        path: vscode.workspace.asRelativePath(document.uri, false),
        startLine: range.start.line + 1,
        endLine: endsAtLineStart ? range.end.line : range.end.line + 1,
        language: document.languageId,
        text: document.getText(range),
      },
    ];
    // Findings that touch the selected lines come along as context.
    for (const item of highlights.locatedIn(document)) {
      if (item.range.intersection(range)) attachments.push({ kind: 'finding', finding: item.finding });
    }
    const chat = openChat();
    if (mode) chat.setMode(mode);
    chat.attach(attachments);
  };

  const connect = async (): Promise<void> => {
    const repositoryInput = await vscode.window.showInputBox({
      title: 'Connect to Cantina (1/2)',
      prompt: 'Repository ID, or the URL of the repository on Cantina',
      value: setting('repositoryId'),
      ignoreFocusOut: true,
      validateInput: (value) => (extractRepositoryId(value) ? undefined : 'Expected a repository UUID or a URL containing one'),
    });
    const repository = repositoryInput ? extractRepositoryId(repositoryInput) : null;
    if (!repository) return;
    const stored = await context.secrets.get(API_KEY_SECRET);
    const apiKey = await vscode.window.showInputBox({
      title: 'Connect to Cantina (2/2)',
      prompt: stored
        ? 'Cantina API key. Leave empty to keep the stored one.'
        : 'Cantina API key (Cantina → Settings → API keys). It is stored in your system keychain.',
      password: true,
      ignoreFocusOut: true,
    });
    if (apiKey === undefined) return;
    if (apiKey.trim()) await context.secrets.store(API_KEY_SECRET, apiKey.trim());
    else if (!stored) return;
    const target = folder() ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    await config().update('repositoryId', repository, target);
    await config().update('source', 'api', target);
    await reload();
  };

  const pickFindingsFile = async (): Promise<void> => {
    const [uri] =
      (await vscode.window.showOpenDialog({
        canSelectMany: false,
        defaultUri: folder()?.uri,
        filters: { JSON: ['json'] },
        openLabel: 'Use as findings file',
      })) ?? [];
    if (!uri) return;
    const relative = vscode.workspace.asRelativePath(uri, false);
    const target = folder() ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    await config().update('findingsFile', relative, target);
    await config().update('source', 'file', target);
    await reload();
  };

  /** The finding's page on Cantina, when the repository is known and the finding is numbered. */
  const webUrl = (finding: Finding): string | undefined =>
    finding.number === null || !repositoryId
      ? undefined
      : `${baseUrl()}/code/${repositoryId}/findings/${finding.number}`;

  const openOnCantina = (arg: unknown): void => {
    const finding = findingOf(arg);
    const url = finding && webUrl(finding);
    if (url) void vscode.env.openExternal(vscode.Uri.parse(url));
  };

  /** Writes to the clipboard only, and only when asked: the clipboard is never read here. */
  const copyFinding = async (arg: unknown): Promise<void> => {
    const finding = findingOf(arg);
    if (!finding) return;
    await vscode.env.clipboard.writeText(findingMarkdown(finding, webUrl(finding)));
    vscode.window.setStatusBarMessage(
      finding.number === null ? 'Copied the finding as Markdown' : `Copied finding #${finding.number} as Markdown`,
      3000,
    );
  };

  /**
   * A place row copies that place; a finding listed under a file copies its places in that
   * file; anything else copies every place the finding names. Write-only, like copyFinding.
   */
  const copyFindingLocation = async (arg: unknown): Promise<void> => {
    const finding = findingOf(arg);
    if (!finding) return;
    const node = typeof arg === 'string' ? undefined : (arg as Partial<Node> & { index?: number; file?: string });
    const text = findingLocations(finding, node?.kind === 'location' ? node.index : node?.file);
    if (!text) {
      vscode.window.setStatusBarMessage('This finding names no code location', 3000);
      return;
    }
    await vscode.env.clipboard.writeText(text);
    const count = text.split('\n').length;
    vscode.window.setStatusBarMessage(count === 1 ? `Copied ${text}` : `Copied ${count} locations`, 3000);
  };

  /**
   * Imports findings through the browser (see importer.ts) and saves them as the workspace's
   * findings file. `repository` skips the question about which repository. Without it, a refresh
   * of the findings already loaded goes straight to the browser, since the loaded file records
   * its repository; `ask` asks anyway, to import from a different repository.
   */
  const runImport = async (ui: ImportUi, repository?: string, ask = false): Promise<number | undefined> => {
    const target = findingsFile();
    if (!folder() || !target) {
      void vscode.window.showWarningMessage('Cantina Lens: open the repository folder first, so the findings have somewhere to go.');
      return undefined;
    }
    const known = ask ? null : repositoryId;
    const input =
      repository ??
      known ??
      (await vscode.window.showInputBox({
        title: 'Import Findings from Browser',
        prompt: 'URL of the repository on Cantina (any page of it), or its repository ID',
        value: repositoryId ?? setting('repositoryId'),
        ignoreFocusOut: true,
        validateInput: (value) => (extractRepositoryId(value) ? undefined : 'Expected a URL or ID containing the repository UUID'),
      }));
    const id = input ? extractRepositoryId(input) : null;
    if (!id) return undefined;

    const result = await importFromBrowser(baseUrl(), id, ui);
    if (!result) return undefined;

    const directory = vscode.Uri.joinPath(target, '..');
    await vscode.workspace.fs.createDirectory(directory);
    // Findings are confidential. In the extension's own folder, keep them out of the audited
    // repository's history with an ignore file that covers the whole folder.
    const ignore = vscode.Uri.joinPath(directory, '.gitignore');
    if (directory.path.endsWith('/.cantina') && !(await exists(ignore))) {
      await vscode.workspace.fs.writeFile(
        ignore,
        new TextEncoder().encode('# Cantina findings are confidential: nothing in this folder is committed.\n*\n'),
      );
    }
    const saved = {
      repositoryId: id,
      importedAt: new Date().toISOString(),
      filteredTotal: result.total ?? result.findings.length,
      findings: result.findings,
    };
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(JSON.stringify(saved, null, 2) + '\n'));
    if (setting('source') === 'api') await config().update('source', 'file', vscode.ConfigurationTarget.Workspace);
    await reload();

    const count = result.findings.length;
    const where = vscode.workspace.asRelativePath(target, false);
    if (result.truncated) {
      void vscode.window.showWarningMessage(`Cantina Lens: imported the first ${count} findings into ${where}; the repository has more.`);
    } else {
      void vscode.window.showInformationMessage(`Cantina Lens: imported ${count} findings into ${where}.`);
    }
    return count;
  };

  /** The real interaction: the system browser, then the clipboard or a saved copy of the page. */
  const browserUi: ImportUi = {
    open: async (url) => {
      await vscode.env.openExternal(vscode.Uri.parse(url));
    },
    read: async (page, problem) => {
      const mac = process.platform === 'darwin';
      const fromClipboard = 'Import from Clipboard';
      const fromFile = 'Choose Saved File…';
      const choice = await vscode.window.showInformationMessage(
        problem ? 'That did not work. Try again?' : `Page ${page} of the findings opened in your browser`,
        {
          modal: true,
          detail:
            (problem ? `${problem}\n\n` : '') +
            `In that browser tab, select everything (${mac ? '⌘A' : 'Ctrl+A'}) and copy (${mac ? '⌘C' : 'Ctrl+C'}), ` +
            `then choose "${fromClipboard}". Or save the page (${mac ? '⌘S' : 'Ctrl+S'}) and choose the saved file.\n\n` +
            'If the tab shows a sign-in page, sign in to Cantina and reload the tab first.',
        },
        fromClipboard,
        fromFile,
      );
      if (choice === fromClipboard) return vscode.env.clipboard.readText();
      if (choice !== fromFile) return undefined;
      const [file] = (await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: 'Import' })) ?? [];
      return file ? new TextDecoder().decode(await vscode.workspace.fs.readFile(file)) : undefined;
    },
  };

  const register = (id: string, handler: (...args: any[]) => unknown): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  };
  register('cantinaLens.reload', reload);
  register('cantinaLens.toggleHighlights', () => highlights.setEnabled(!highlights.enabled));
  register('cantinaLens.hideHighlights', () => highlights.setEnabled(false));
  register('cantinaLens.showHighlights', () => highlights.setEnabled(true));
  const hideClosed = (hide: boolean): void => {
    store.setHideClosed(hide);
    void context.workspaceState.update(HIDE_CLOSED_STATE_KEY, hide);
  };
  register('cantinaLens.hideClosed', () => hideClosed(true));
  register('cantinaLens.showClosed', () => hideClosed(false));
  const groupBy = (mode: GroupBy): void => {
    tree.setGroupBy(mode);
    void vscode.commands.executeCommand('setContext', 'cantinaLens.groupBy', mode);
    void context.workspaceState.update(GROUP_BY_STATE_KEY, mode);
  };
  const setFilter = (text: string): void => {
    tree.setFilter(text);
    updateChrome();
  };
  // Called with the text by tests; from the menu and the palette it asks for it.
  register('cantinaLens.filterFindings', async (arg: unknown) => {
    const text =
      typeof arg === 'string'
        ? arg
        : await vscode.window.showInputBox({
            title: 'Filter Findings',
            prompt: 'Show only the findings that contain every word. Leave empty to show all.',
            placeHolder: 'Words from the title, reporter, labels, file, severity or status',
            value: tree.filter,
          });
    if (text !== undefined) setFilter(text);
  });
  register('cantinaLens.clearFilter', () => setFilter(''));
  register('cantinaLens.groupByFile', () => groupBy('file'));
  register('cantinaLens.groupBySeverity', () => groupBy('severity'));
  register('cantinaLens.groupByStatus', () => groupBy('status'));
  register('cantinaLens.connect', connect);
  register('cantinaLens.importFromBrowser', () => runImport(browserUi));
  register('cantinaLens.importFromOtherRepository', () => runImport(browserUi, undefined, true));
  register('cantinaLens.clearApiKey', async () => {
    await context.secrets.delete(API_KEY_SECRET);
    void vscode.window.showInformationMessage('Cantina Lens: the stored API key was removed.');
    await reload();
  });
  register('cantinaLens.pickFindingsFile', pickFindingsFile);
  register('cantinaLens.openLocation', openLocation);
  register('cantinaLens.nextFinding', () => goToFinding(1));
  register('cantinaLens.previousFinding', () => goToFinding(-1));
  register('cantinaLens.revealFinding', async (arg: unknown) => {
    const finding = findingOf(arg);
    // "Show in list" from the code on a finding the filter hides: the filter gives way.
    if (finding && !tree.nodeFor(finding.id) && tree.filter && store.get(finding.id)) setFilter('');
    const node = finding && tree.nodeFor(finding.id);
    if (node) await view.reveal(node, { select: true, focus: true, expand: true });
  });
  register('cantinaLens.discussSelection', () => discussSelection());
  register('cantinaLens.teachSelection', () => discussSelection('tutor'));
  register('cantinaLens.discussFinding', (arg: unknown) => {
    const finding = findingOf(arg);
    if (finding) openChat().attach([{ kind: 'finding', finding }]);
  });
  register('cantinaLens.openOnCantina', openOnCantina);
  register('cantinaLens.copyFinding', copyFinding);
  register('cantinaLens.copyFindingLocation', copyFindingLocation);
  register('cantinaLens.openChat', openChat);
  register('cantinaLens.newChat', () => openChat().reset());

  watch();
  await reload();

  return {
    store,
    highlights,
    tree,
    reload,
    chat: () => ChatPanel.current,
    savedHighlights: () => context.workspaceState.get<boolean>(HIGHLIGHTS_STATE_KEY),
    chrome: () => ({ description: view.description, statusText: status.text, statusTooltip: String(status.tooltip ?? '') }),
    importFromBrowser: runImport,
  };
}

export function deactivate(): void {}
