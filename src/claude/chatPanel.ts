// The side chat: a panel that opens beside the code and talks to the Claude CLI.

import * as vscode from 'vscode';
import { attachmentFiles, attachmentKey, attachmentLabel, buildPrompt, defaultQuestion, systemPrompt } from './prompt.ts';
import type { Attachment, ChatMode } from './prompt.ts';
import { runClaude } from './runner.ts';
import type { RunHandle } from './runner.ts';
import { modelLabel } from './stream.ts';
import { conversationMarkdown } from './transcript.ts';
import type { ChatEvent } from './stream.ts';
import { codeBlocks } from '../shared/markdown.ts';
import type { CodeReference } from '../shared/reference.ts';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  /** The mode a user message was sent in. The mode can change mid-conversation, so each message keeps its own. */
  mode?: ChatMode;
  /** Labels of what was attached to a user message. */
  chips?: string[];
  /** Tool calls made while answering, for example "Read src/Vault.sol". */
  tools?: string[];
  error?: boolean;
  /** Small print under an answer. */
  note?: string;
  pending?: boolean;
  /** The reply was stopped or failed, so its question can be sent again. */
  retry?: boolean;
  /** The reply is the error of a CLI that was not found or did not start: it offers its setting. */
  settings?: boolean;
  /**
   * On a reply: the one file attached to the conversation when it was written, if there was
   * exactly one. "line 20" in the reply then links to that file. A reply keeps its own, so
   * attaching a second file later does not change what an earlier reply points at.
   */
  file?: string;
}

export interface ChatSettings {
  claudePath: string;
  model: string;
  /** Folder Claude works in; undefined when no folder is open. */
  cwd: string | undefined;
}

/** Opens a reference to code that was clicked in the chat. `chatColumn` is where the chat sits. */
export type OpenReference = (ref: CodeReference, chatColumn: vscode.ViewColumn | undefined) => Promise<boolean>;

const SIGN_IN_HINT =
  'The Claude CLI is not signed in. Open a terminal, run "claude", sign in with /login, then send this again.';

/** The setting that says where the Claude CLI is. "Open Settings" on a failed start shows it. */
export const CLAUDE_PATH_SETTING = 'cantinaLens.claudePath';

/** What the "Show progress" button sends. The tutor's instructions name this request. */
export const PROGRESS_REQUEST = 'Show progress.';

/**
 * A conversation as it stood when its panel was closed. Kept in memory only, so it lasts until
 * the window is reloaded and never reaches the disk.
 */
interface ClosedChat {
  messages: ChatMessage[];
  attachments: Attachment[];
  files: string[];
  mode: ChatMode;
  sessionId: string | undefined;
  model: string | undefined;
  lastSent: { question: string; attachments: Attachment[]; mode: ChatMode } | undefined;
}

/** workspaceState key: "tutor" when the chat was last in tutor mode in this workspace. */
export const CHAT_MODE_STATE_KEY = 'cantinaLens.chatMode';

export class ChatPanel {
  static current: ChatPanel | undefined;
  /** What the last panel held when it was closed. The next panel to open picks it up. */
  private static closed: ClosedChat | undefined;

  static show(context: vscode.ExtensionContext, settings: () => ChatSettings, open: OpenReference): ChatPanel {
    if (ChatPanel.current) {
      ChatPanel.current.panel.reveal(ChatPanel.current.panel.viewColumn, false);
      return ChatPanel.current;
    }
    ChatPanel.current = new ChatPanel(context, settings, open);
    return ChatPanel.current;
  }

  readonly messages: ChatMessage[] = [];
  /** Resolves once the webview's script has loaded and asked for its first state. */
  readonly ready: Promise<void>;
  /** How many messages the webview last reported having drawn. */
  rendered = 0;
  /** The mode the webview last reported showing. */
  renderedMode: ChatMode | undefined;
  /** How many links to code the webview last reported having drawn. */
  renderedLinks = 0;
  /** How many messages the webview last reported having marked as sent in tutor mode. */
  renderedTutorTags = 0;
  /** How many "Copy" controls the webview last reported having drawn. */
  renderedCopyButtons = 0;
  /** How many "Send again" buttons the webview last reported having drawn. */
  renderedRetryButtons = 0;
  /** How many "Open Settings" buttons the webview last reported having drawn. */
  renderedSettingsButtons = 0;
  /** Whether the webview last reported showing the "Copy chat" button. */
  renderedCopyChatButton = false;
  /** Whether the webview last reported showing the "Show progress" button. */
  renderedProgressButton = false;
  /** The model name the webview last reported showing in its header; empty when it shows none. */
  renderedModel = '';
  /** The key the webview last reported having been given by `pressKey`, and its input box after it. */
  keyed: { key: string; input: string } | undefined;

  private readonly panel: vscode.WebviewPanel;
  private attachments: Attachment[] = [];
  private chatMode: ChatMode = 'discuss';
  /** The last message as it went out, kept so that it can be sent again as it was. */
  private lastSent: { question: string; attachments: Attachment[]; mode: ChatMode } | undefined;
  /** Every file attached to this conversation so far. */
  private readonly files = new Set<string>();
  private sessionId: string | undefined;
  /**
   * The model answering this conversation, as the CLI named it when it began a reply. Unknown
   * until then: the setting may be empty or an alias, so anything shown earlier would be a guess.
   */
  private answeringModel: string | undefined;
  private run: RunHandle | undefined;
  private idle: Array<() => void> = [];
  /** Set once the panel is closed: nothing may be posted to its webview after that. */
  private disposed = false;
  private readonly settings: () => ChatSettings;
  private readonly open: OpenReference;
  /** Where the mode is kept for this workspace. Only the mode: no part of a conversation is stored. */
  private readonly state: vscode.Memento;

  private constructor(context: vscode.ExtensionContext, settings: () => ChatSettings, open: OpenReference) {
    this.settings = settings;
    this.open = open;
    this.state = context.workspaceState;
    // Closing the panel is easy to do by accident. The conversation that was in it comes back.
    const closed = ChatPanel.closed;
    ChatPanel.closed = undefined;
    if (closed) {
      this.messages.push(...closed.messages);
      this.attachments = closed.attachments;
      for (const file of closed.files) this.files.add(file);
      this.chatMode = closed.mode;
      this.sessionId = closed.sessionId;
      this.answeringModel = closed.model;
      this.lastSent = closed.lastSent;
    } else if (this.state.get<string>(CHAT_MODE_STATE_KEY) === 'tutor') {
      // No conversation to come back to, after a window reload for example: the chat starts in
      // the mode last used in this workspace. Anything but "tutor" in the store is the ordinary mode.
      this.chatMode = 'tutor';
    }
    const roots = ['dist', 'media'].map((dir) => vscode.Uri.joinPath(context.extensionUri, dir));
    this.panel = vscode.window.createWebviewPanel(
      'cantinaLens.chat',
      'Side Chat · Claude',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: roots },
    );
    this.panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icon.svg');
    this.panel.webview.html = html(this.panel.webview, context.extensionUri);

    let markReady: () => void = () => {};
    this.ready = new Promise((resolve) => (markReady = resolve));
    this.panel.webview.onDidReceiveMessage((message: WebviewMessage) => {
      switch (message.type) {
        case 'ready':
          this.sync();
          markReady();
          break;
        case 'rendered':
          this.rendered = message.count ?? 0;
          this.renderedMode = message.mode === 'tutor' ? 'tutor' : 'discuss';
          this.renderedLinks = message.links ?? 0;
          this.renderedTutorTags = message.tutorTags ?? 0;
          this.renderedCopyButtons = message.copyButtons ?? 0;
          this.renderedRetryButtons = message.retryButtons ?? 0;
          this.renderedSettingsButtons = message.settingsButtons ?? 0;
          this.renderedCopyChatButton = message.copyChatButton === true;
          this.renderedProgressButton = message.progressButton === true;
          this.renderedModel = typeof message.model === 'string' ? message.model : '';
          break;
        case 'keyed':
          if (typeof message.key === 'string') this.keyed = { key: message.key, input: String(message.input ?? '') };
          break;
        case 'open':
          // What arrives is text from a reply. Only its shape is trusted here; whether the
          // file may be opened is decided where it is resolved against the workspace.
          if (typeof message.path === 'string' && message.path.length < 1000) {
            void this.openReference({
              path: message.path,
              startLine: lineNumber(message.startLine),
              endLine: lineNumber(message.endLine),
            });
          }
          break;
        case 'copy':
          // The webview says which reply and which block; the text comes from the conversation
          // kept here, not from the page.
          void this.copy(message.index, message.block);
          break;
        case 'copyAll':
          // The webview only says "all of it"; the text is the conversation kept here.
          void this.copyConversation();
          break;
        case 'mode':
          this.setMode(message.mode === 'tutor' ? 'tutor' : 'discuss');
          break;
        case 'send':
          void this.send(message.text ?? '');
          break;
        case 'cancel':
          this.stop();
          break;
        case 'retry':
          // The webview only says "again"; what is sent again is what this side kept.
          void this.retry();
          break;
        case 'openSettings':
          // The webview only says "settings"; which setting is shown is fixed here.
          void this.openClaudeSetting();
          break;
        case 'progress':
          // The webview only says "progress"; the words that go to Claude are chosen here.
          void this.showProgress();
          break;
        case 'new':
          this.reset();
          break;
        case 'removeAttachment':
          if (typeof message.index === 'number') {
            this.attachments.splice(message.index, 1);
            this.sync();
          }
          break;
      }
    });
    this.panel.onDidDispose(() => {
      this.disposed = true;
      // A reply cut short by closing the panel is a stopped reply: it can be sent again. It is
      // settled here, not when the CLI exits, because by then another panel may hold it.
      const last = this.messages[this.messages.length - 1];
      if (this.run && last?.pending) {
        last.pending = false;
        last.note = 'Stopped.';
        last.retry = true;
      }
      this.run?.cancel();
      if (ChatPanel.current !== this) return;
      ChatPanel.current = undefined;
      ChatPanel.closed = {
        messages: [...this.messages],
        attachments: this.attachments,
        files: [...this.files],
        mode: this.chatMode,
        sessionId: this.sessionId,
        model: this.answeringModel,
        lastSent: this.lastSent,
      };
    });
  }

  /** Closes the panel. The conversation is kept for the next time the side chat is opened. */
  close(): void {
    this.panel.dispose();
  }

  get pendingAttachments(): readonly Attachment[] {
    return this.attachments;
  }

  get busy(): boolean {
    return this.run !== undefined;
  }

  /** Opens code that a reply points at, in the editor next to the chat. */
  openReference(ref: CodeReference): Promise<boolean> {
    return this.open(ref, this.panel.viewColumn);
  }

/**
   * Copies a finished reply, or one code block of it, to the clipboard: the Markdown as Claude
   * wrote it, or the code without its fence. The clipboard is written here, never read.
   */
  async copy(index: unknown, block?: unknown): Promise<boolean> {
    const message = typeof index === 'number' ? this.messages[index] : undefined;
    if (!message || message.role !== 'assistant' || message.pending) return false;
    const text = block === undefined ? message.text : typeof block === 'number' ? codeBlocks(message.text)[block] : undefined;
    if (!text) return false;
    await vscode.env.clipboard.writeText(text);
    return true;
  }

  /**
   * Copies the whole conversation to the clipboard as Markdown: who said what, what was
   * attached to each message, and the model that answered. A reply still being written goes in
   * as far as it has got, marked as unfinished. The clipboard is written here, never read.
   */
  async copyConversation(): Promise<boolean> {
    const text = conversationMarkdown(this.messages, this.answeringModel);
    if (!text) return false;
    await vscode.env.clipboard.writeText(text);
    return true;
  }

  /**
   * Opens the Settings editor on the setting that says where the Claude CLI is. The setting's
   * name is a constant: nothing from a reply or from the webview chooses what is opened.
   */
  async openClaudeSetting(): Promise<void> {
    await vscode.commands.executeCommand('workbench.action.openSettings', CLAUDE_PATH_SETTING);
  }

  /** The model answering this conversation, once a reply has begun; undefined before that. */
  get model(): string | undefined {
    return this.answeringModel;
  }

  get mode(): ChatMode {
    return this.chatMode;
  }

  /**
   * Switches between answering and tutoring. It applies from the next message on and the
   * conversation carries over, so the tutor knows what was already discussed. The mode goes
   * out with each message, not with the system prompt, which a conversation cannot change.
   */
  setMode(mode: ChatMode): void {
    if (this.chatMode === mode) return;
    this.chatMode = mode;
    void this.state.update(CHAT_MODE_STATE_KEY, mode);
    this.sync();
  }

  /** Adds context to the next message and puts the cursor in the input box. */
  attach(items: readonly Attachment[]): void {
    const have = new Set(this.attachments.map(attachmentKey));
    for (const item of items) {
      if (have.has(attachmentKey(item))) continue;
      have.add(attachmentKey(item));
      this.attachments.push(item);
    }
    this.sync();
    void this.panel.webview.postMessage({ type: 'focus' });
  }

  /**
   * Presses `key` in the chat's input box, as the keyboard would. For the integration tests,
   * which cannot reach a webview's keyboard; `keyed` says when the webview has dealt with it.
   */
  pressKey(key: string): void {
    this.keyed = undefined;
    void this.panel.webview.postMessage({ type: 'key', key });
  }

  /** Stops the reply that is being written, if there is one. */
  stop(): void {
    this.run?.cancel();
  }

  reset(): void {
    this.run?.cancel();
    this.messages.length = 0;
    this.attachments = [];
    this.files.clear();
    this.sessionId = undefined;
    this.answeringModel = undefined;
    this.lastSent = undefined;
    this.sync();
  }

  whenIdle(): Promise<void> {
    return this.run ? new Promise((resolve) => this.idle.push(resolve)) : Promise.resolve();
  }

  async send(text: string): Promise<void> {
    if (this.run) return;
    const attachments = this.attachments;
    if (!text.trim() && attachments.length === 0) return;
    this.attachments = [];
    const mode = this.chatMode;
    const question = text.trim() || defaultQuestion(mode);
    this.lastSent = { question, attachments, mode };
    await this.dispatch(question, attachments, mode);
  }

  /**
   * Sends the last question again when its reply was stopped or failed: the same text, with
   * what was attached to it and in the mode it first went out in. The failed exchange is
   * replaced, not repeated. What is waiting in the input box for the next message stays there.
   */
  async retry(): Promise<boolean> {
    const last = this.messages[this.messages.length - 1];
    if (this.run || !this.lastSent || last?.role !== 'assistant' || !last.retry) return false;
    this.messages.splice(-2);
    const { question, attachments, mode } = this.lastSent;
    await this.dispatch(question, attachments, mode);
    return true;
  }

  /**
   * Asks the tutor where the session stands: the skill map with a level per subskill. It is an
   * ordinary message in tutor mode, sent for the user so that they need not remember the words.
   * It goes out on its own: what is attached for the next message stays in the input box.
   */
  async showProgress(): Promise<boolean> {
    if (this.run || this.chatMode !== 'tutor' || !this.messages.some((m) => m.mode === 'tutor')) return false;
    this.lastSent = { question: PROGRESS_REQUEST, attachments: [], mode: 'tutor' };
    await this.dispatch(PROGRESS_REQUEST, [], 'tutor');
    return true;
  }

  private async dispatch(question: string, attachments: readonly Attachment[], mode: ChatMode): Promise<void> {
    this.messages.push({ role: 'user', text: question, mode, chips: attachments.map(attachmentLabel) });
    for (const attachment of attachments) for (const file of attachmentFiles(attachment)) this.files.add(file);
    const reply: ChatMessage = { role: 'assistant', text: '', tools: [], pending: true };
    if (this.files.size === 1) [reply.file] = this.files;
    this.messages.push(reply);

    // What was known before this turn, to go back to if the turn fails before a model answers.
    const modelBefore = this.answeringModel;
    const { claudePath, model, cwd } = this.settings();
    if (!cwd) {
      reply.pending = false;
      reply.error = true;
      reply.retry = true;
      reply.text = 'Open the repository folder first: Claude reads the code from the workspace folder.';
      this.sync();
      return;
    }
    this.run = runClaude(
      {
        claudePath,
        cwd,
        prompt: buildPrompt(question, attachments, mode),
        resume: this.sessionId,
        model: model || undefined,
        appendSystemPrompt: systemPrompt(),
      },
      (event) => this.onEvent(reply, event, modelBefore),
    );
    this.sync();
    await this.run.finished;
  }

  private onEvent(reply: ChatMessage, event: ChatEvent, modelBefore: string | undefined): void {
    if (this.disposed) {
      // The panel was closed while Claude was answering, and the reply is already settled as
      // stopped. All that is left is to let go of the run.
      if (event.type === 'done') {
        this.run = undefined;
        for (const resolve of this.idle.splice(0)) resolve();
      }
      return;
    }
    switch (event.type) {
      case 'init': {
        this.sessionId = event.sessionId;
        // The CLI names the model at the start of every reply. It can differ from the last
        // reply's when the setting changed in between, so the header follows it.
        const model = modelLabel(event.model);
        if (model && model !== this.answeringModel) {
          this.answeringModel = model;
          this.sync();
        }
        return;
      }
      case 'text':
        reply.text += event.text;
        void this.panel.webview.postMessage({ type: 'delta', text: event.text });
        return;
      case 'tool': {
        const label = event.detail ? `${event.name} ${event.detail}` : event.name;
        reply.tools?.push(label);
        void this.panel.webview.postMessage({ type: 'tool', label });
        return;
      }
      case 'done':
        reply.pending = false;
        if (event.sessionId) this.sessionId = event.sessionId;
        if (event.cancelled) {
          reply.note = 'Stopped.';
          reply.retry = true;
        } else if (event.isError) {
          reply.error = true;
          reply.retry = true;
          if (event.cliMissing) reply.settings = true;
          // The CLI names a model even when it is signed out or the turn fails before any
          // answer. A reply with no text, or one the CLI wrote itself to report an error
          // ("Not logged in"), was written by no model, so the name is taken back.
          if (!reply.text || event.errorKind) this.answeringModel = modelBefore;
          if (!reply.text) reply.text = event.result || 'Claude returned an error.';
          else if (event.result && event.result !== reply.text) reply.note = event.result;
          if (event.errorKind === 'authentication_failed' || /not logged in/i.test(event.result)) {
            reply.note = SIGN_IN_HINT;
          }
        } else if (!reply.text) {
          reply.text = event.result;
        }
        this.run = undefined;
        this.sync();
        for (const resolve of this.idle.splice(0)) resolve();
        return;
    }
  }

  private sync(): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage({
      type: 'state',
      messages: this.messages,
      attachments: this.attachments.map(attachmentLabel),
      busy: this.busy,
      mode: this.chatMode,
      model: this.answeringModel ?? '',
    });
  }
}

interface WebviewMessage {
  type?: string;
  text?: string;
  index?: number;
  block?: unknown;
  count?: number;
  mode?: string;
  links?: number;
  tutorTags?: number;
  copyButtons?: number;
  retryButtons?: number;
  settingsButtons?: number;
  copyChatButton?: unknown;
  progressButton?: unknown;
  model?: unknown;
  key?: unknown;
  input?: unknown;
  path?: unknown;
  startLine?: unknown;
  endLine?: unknown;
}

function lineNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function html(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'chat.js'));
  const style = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'chat.css'));
  const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  // Nothing but this extension's own script and stylesheet may load: no network, no inline code.
  const csp = `default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${style}">
  <title>Side Chat</title>
</head>
<body>
  <header>
    <span class="heading">
      <span class="title">Side chat</span>
      <span id="model" class="model" hidden title="The model answering in this chat, as the Claude CLI reports it"></span>
    </span>
    <span class="actions">
      <button id="progress" class="quiet" hidden title="Ask the tutor for your progress: the skill map so far, with a level for each subskill">Show progress</button>
      <button id="copyAll" class="quiet" hidden title="Copy the whole conversation as Markdown">Copy chat</button>
      <button id="tutor" class="quiet toggle" aria-pressed="false" title="Tutor mode: Claude teaches the attached code by asking you questions, one at a time">Tutor</button>
      <button id="new" class="quiet" title="Start a new conversation">New chat</button>
    </span>
  </header>
  <main id="messages" aria-live="polite"></main>
  <footer>
    <div id="chips" class="chips"></div>
    <div class="composer">
      <textarea id="input" rows="3" placeholder="Ask about the attached code or finding…"></textarea>
      <button id="send">Send</button>
    </div>
    <div id="hint" class="hint"></div>
  </footer>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
