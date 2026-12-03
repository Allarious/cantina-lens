// Entry point: loads findings, shows them in the side panel and on the code, and opens the
// side chat with the current selection.

import * as vscode from 'vscode';
import { ChatPanel } from './claude/chatPanel.ts';
import type { ChatSettings } from './claude/chatPanel.ts';
import type { Attachment } from './claude/prompt.ts';
import { Highlights } from './findings/highlights.ts';
import { normalizePath } from './findings/match.ts';
import { parseFindingList } from './findings/parse.ts';
import { extractRepositoryId, fetchFindings } from './findings/source.ts';
import { FindingsStore } from './findings/store.ts';
import { FindingsTree } from './findings/tree.ts';
import type { Node } from './findings/tree.ts';
import type { Finding } from './findings/types.ts';

const SECTION = 'cantinaLens';
const API_KEY_SECRET = 'cantinaLens.apiKey';
const VIEW_ID = 'cantinaLens.findings';

export interface CantinaLensApi {
  store: FindingsStore;
  highlights: Highlights;
  tree: FindingsTree;
  reload(): Promise<void>;
  chat(): ChatPanel | undefined;
}

export async function activate(context: vscode.ExtensionContext): Promise<CantinaLensApi> {
  const store = new FindingsStore();
  const highlights = new Highlights(store);
  const tree = new FindingsTree(store);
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
  const openChat = (): ChatPanel => ChatPanel.show(context, chatSettings);

  const updateChrome = (): void => {
    const count = store.findings.length;
    void vscode.commands.executeCommand('setContext', 'cantinaLens.highlightsOn', highlights.enabled);
    view.badge = count ? { value: count, tooltip: `${count} Cantina findings` } : undefined;
    view.description = store.origin || undefined;
    tree.hasWebLinks = setting('source') === 'api' && extractRepositoryId(setting('repositoryId')) !== null;
    if (count === 0) {
      status.hide();
      return;
    }
    status.text = `$(${highlights.enabled ? 'eye' : 'eye-closed'}) Cantina ${count}`;
    status.tooltip = highlights.enabled
      ? `${count} Cantina findings highlighted. Click to hide.`
      : `${count} Cantina findings loaded, highlights hidden. Click to show.`;
    status.show();
  };
  store.onChange(updateChrome);
  context.subscriptions.push(highlights.onDidToggle(updateChrome));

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
        const repositoryId = extractRepositoryId(setting('repositoryId'));
        const apiKey = await context.secrets.get(API_KEY_SECRET);
        if (!repositoryId || !apiKey) {
          store.set([], '');
          return;
        }
        const result = await vscode.window.withProgress({ location: { viewId: VIEW_ID } }, () =>
          fetchFindings({ baseUrl: setting('apiBaseUrl') || 'https://cantina.xyz', repositoryId, apiKey }),
        );
        store.set(result.findings, 'Cantina');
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
        store.set([], '');
        return;
      }
      const parsed = parseFindingList(JSON.parse(new TextDecoder().decode(bytes)));
      store.set(parsed.findings, vscode.workspace.asRelativePath(uri, false));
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

  const discussSelection = (): void => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage('Cantina Lens: open a file and select the code to discuss.');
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
    openChat().attach(attachments);
  };

  const connect = async (): Promise<void> => {
    const repositoryInput = await vscode.window.showInputBox({
      title: 'Connect to Cantina (1/2)',
      prompt: 'Repository ID, or the URL of the repository on Cantina',
      value: setting('repositoryId'),
      ignoreFocusOut: true,
      validateInput: (value) => (extractRepositoryId(value) ? undefined : 'Expected a repository UUID or a URL containing one'),
    });
    const repositoryId = repositoryInput ? extractRepositoryId(repositoryInput) : null;
    if (!repositoryId) return;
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
    await config().update('repositoryId', repositoryId, target);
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

  const openOnCantina = (arg: unknown): void => {
    const finding = findingOf(arg);
    const repositoryId = extractRepositoryId(setting('repositoryId'));
    if (!finding || finding.number === null || !repositoryId) return;
    const base = (setting('apiBaseUrl') || 'https://cantina.xyz').replace(/\/+$/, '');
    void vscode.env.openExternal(vscode.Uri.parse(`${base}/code/${repositoryId}/findings/${finding.number}`));
  };

  const register = (id: string, handler: (...args: any[]) => unknown): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  };
  register('cantinaLens.reload', reload);
  register('cantinaLens.toggleHighlights', () => highlights.setEnabled(!highlights.enabled));
  register('cantinaLens.hideHighlights', () => highlights.setEnabled(false));
  register('cantinaLens.showHighlights', () => highlights.setEnabled(true));
  register('cantinaLens.connect', connect);
  register('cantinaLens.clearApiKey', async () => {
    await context.secrets.delete(API_KEY_SECRET);
    void vscode.window.showInformationMessage('Cantina Lens: the stored API key was removed.');
    await reload();
  });
  register('cantinaLens.pickFindingsFile', pickFindingsFile);
  register('cantinaLens.openLocation', openLocation);
  register('cantinaLens.revealFinding', async (arg: unknown) => {
    const finding = findingOf(arg);
    const node = finding && tree.nodeFor(finding.id);
    if (node) await view.reveal(node, { select: true, focus: true, expand: true });
  });
  register('cantinaLens.discussSelection', discussSelection);
  register('cantinaLens.discussFinding', (arg: unknown) => {
    const finding = findingOf(arg);
    if (finding) openChat().attach([{ kind: 'finding', finding }]);
  });
  register('cantinaLens.openOnCantina', openOnCantina);
  register('cantinaLens.openChat', openChat);
  register('cantinaLens.newChat', () => openChat().reset());

  watch();
  await reload();

  return { store, highlights, tree, reload, chat: () => ChatPanel.current };
}

export function deactivate(): void {}
