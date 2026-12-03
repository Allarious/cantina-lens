// The side chat: a panel that opens beside the code and talks to the Claude CLI.

import * as vscode from 'vscode';
import { DEFAULT_QUESTION, SYSTEM_PROMPT, attachmentKey, attachmentLabel, buildPrompt } from './prompt.ts';
import type { Attachment } from './prompt.ts';
import { runClaude } from './runner.ts';
import type { RunHandle } from './runner.ts';
import type { ChatEvent } from './stream.ts';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  /** Labels of what was attached to a user message. */
  chips?: string[];
  /** Tool calls made while answering, for example "Read src/Vault.sol". */
  tools?: string[];
  error?: boolean;
  /** Small print under an answer. */
  note?: string;
  pending?: boolean;
}

export interface ChatSettings {
  claudePath: string;
  model: string;
  /** Folder Claude works in; undefined when no folder is open. */
  cwd: string | undefined;
}

const SIGN_IN_HINT =
  'The Claude CLI is not signed in. Open a terminal, run "claude", sign in with /login, then send this again.';

export class ChatPanel {
  static current: ChatPanel | undefined;

  static show(context: vscode.ExtensionContext, settings: () => ChatSettings): ChatPanel {
    if (ChatPanel.current) {
      ChatPanel.current.panel.reveal(ChatPanel.current.panel.viewColumn, false);
      return ChatPanel.current;
    }
    ChatPanel.current = new ChatPanel(context, settings);
    return ChatPanel.current;
  }

  readonly messages: ChatMessage[] = [];
  /** Resolves once the webview's script has loaded and asked for its first state. */
  readonly ready: Promise<void>;
  /** How many messages the webview last reported having drawn. */
  rendered = 0;

  private readonly panel: vscode.WebviewPanel;
  private attachments: Attachment[] = [];
  private sessionId: string | undefined;
  private run: RunHandle | undefined;
  private idle: Array<() => void> = [];
  private readonly settings: () => ChatSettings;

  private constructor(context: vscode.ExtensionContext, settings: () => ChatSettings) {
    this.settings = settings;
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
    this.panel.webview.onDidReceiveMessage((message: { type?: string; text?: string; index?: number; count?: number }) => {
      switch (message.type) {
        case 'ready':
          this.sync();
          markReady();
          break;
        case 'rendered':
          this.rendered = message.count ?? 0;
          break;
        case 'send':
          void this.send(message.text ?? '');
          break;
        case 'cancel':
          this.run?.cancel();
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
      this.run?.cancel();
      if (ChatPanel.current === this) ChatPanel.current = undefined;
    });
  }

  get pendingAttachments(): readonly Attachment[] {
    return this.attachments;
  }

  get busy(): boolean {
    return this.run !== undefined;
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

  reset(): void {
    this.run?.cancel();
    this.messages.length = 0;
    this.attachments = [];
    this.sessionId = undefined;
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
    const question = text.trim() || DEFAULT_QUESTION;
    this.messages.push({ role: 'user', text: question, chips: attachments.map(attachmentLabel) });
    const reply: ChatMessage = { role: 'assistant', text: '', tools: [], pending: true };
    this.messages.push(reply);

    const { claudePath, model, cwd } = this.settings();
    if (!cwd) {
      reply.pending = false;
      reply.error = true;
      reply.text = 'Open the repository folder first: Claude reads the code from the workspace folder.';
      this.sync();
      return;
    }
    this.run = runClaude(
      {
        claudePath,
        cwd,
        prompt: buildPrompt(question, attachments),
        resume: this.sessionId,
        model: model || undefined,
        appendSystemPrompt: SYSTEM_PROMPT,
      },
      (event) => this.onEvent(reply, event),
    );
    this.sync();
    await this.run.finished;
  }

  private onEvent(reply: ChatMessage, event: ChatEvent): void {
    switch (event.type) {
      case 'init':
        this.sessionId = event.sessionId;
        return;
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
        } else if (event.isError) {
          reply.error = true;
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
    void this.panel.webview.postMessage({
      type: 'state',
      messages: this.messages,
      attachments: this.attachments.map(attachmentLabel),
      busy: this.busy,
    });
  }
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
    <span class="title">Side chat</span>
    <button id="new" class="quiet" title="Start a new conversation">New chat</button>
  </header>
  <main id="messages" aria-live="polite"></main>
  <footer>
    <div id="chips" class="chips"></div>
    <div class="composer">
      <textarea id="input" rows="3" placeholder="Ask about the attached code or finding…"></textarea>
      <button id="send">Send</button>
    </div>
    <div class="hint">Enter to send · Shift+Enter for a new line · Claude can read this repository but not change it</div>
  </footer>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
