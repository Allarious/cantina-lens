// Runs inside the side chat's webview. It draws the state the extension sends and reports
// what the user does; the conversation itself lives in the extension (chatPanel.ts).

import { escapeHtml, referenceLink, renderMarkdown } from '../shared/markdown.ts';
import { parseReference, shortLabel } from '../shared/reference.ts';
import { keyAction, type KeyPress } from '../shared/keys.ts';

type Mode = 'discuss' | 'tutor';

interface Message {
  role: 'user' | 'assistant';
  text: string;
  mode?: Mode;
  chips?: string[];
  tools?: string[];
  error?: boolean;
  note?: string;
  pending?: boolean;
  retry?: boolean;
  /** The Claude CLI was not found or did not start. */
  settings?: boolean;
  /** The one file the conversation was about when this reply was written, if exactly one. */
  file?: string;
}

interface State {
  messages: Message[];
  attachments: string[];
  busy: boolean;
  mode: Mode;
  /** The model answering, as the CLI named it; empty until a reply has begun. */
  model: string;
}

/** What changes on screen with the mode. */
const MODE_TEXT: Record<Mode, { placeholder: string; hint: string }> = {
  discuss: {
    placeholder: 'Ask about the attached code or finding…',
    hint: 'Enter to send · Shift+Enter for a new line · Esc stops a reply · ↑ in an empty box brings back your last message · Claude can read this repository but not change it',
  },
  tutor: {
    placeholder: 'Answer the question, or press Enter to start on the attached code…',
    hint: 'Tutor mode: one question at a time · you can say “show progress”, “harder”, “easier”, “just tell me” or “save state”',
  },
};

type Incoming =
  | ({ type: 'state' } & State)
  | { type: 'delta'; text: string }
  | { type: 'tool'; label: string }
  | { type: 'focus' }
  /** The integration tests press a key this way: they cannot reach the keyboard of a webview. */
  | { type: 'key'; key: string };

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const host = acquireVsCodeApi();
const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const list = byId('messages');
const chipBar = byId('chips');
const input = byId<HTMLTextAreaElement>('input');
const sendButton = byId<HTMLButtonElement>('send');
const newButton = byId<HTMLButtonElement>('new');
const tutorButton = byId<HTMLButtonElement>('tutor');
const progressButton = byId<HTMLButtonElement>('progress');
const copyAllButton = byId<HTMLButtonElement>('copyAll');
const hint = byId('hint');
const modelLabel = byId('model');

let state: State = { messages: [], attachments: [], busy: false, mode: 'discuss', model: '' };
/** Parts of the reply being streamed, kept so a delta redraws one element, not the list. */
let liveBody: HTMLElement | null = null;
let liveTools: HTMLElement | null = null;
let livePending: HTMLElement | null = null;
let frame = 0;

function el(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * `text` as a link to the code it names, when it names code; plain text otherwise. The link
 * shows the file name and lines, and its tooltip the whole path.
 */
function linked(text: string, lenient = false): HTMLElement {
  const span = el('span', undefined, text);
  const ref = parseReference(text, lenient);
  // The link is built from escaped text: nothing in `text` reaches the page as HTML.
  if (ref) span.innerHTML = referenceLink(ref, escapeHtml(shortLabel(ref)));
  return span;
}

/** A tool call, such as "Read src/Vault.sol". The file that was read can be opened. */
function toolLine(label: string): HTMLElement {
  const line = el('div', 'tool');
  const read = /^(Read )(\S+)$/.exec(label);
  if (read) line.append(read[1] ?? '', linked(read[2] ?? '', true));
  else line.textContent = label;
  return line;
}

function chipRow(labels: string[], removable: boolean): HTMLElement {
  const row = el('div', 'chips');
  labels.forEach((label, index) => {
    // A chip for attached code, like src/Vault.sol:20-21, jumps back to that code.
    const chip = el('span', 'chip');
    chip.append(linked(label));
    if (removable) {
      const remove = el('button', 'remove', '×');
      remove.title = 'Remove';
      remove.addEventListener('click', () => host.postMessage({ type: 'removeAttachment', index }));
      chip.append(remove);
    }
    row.append(chip);
  });
  return row;
}

/**
 * A "Copy" control for reply `message`, or for code block `block` of it. It carries only those
 * two numbers: the extension looks the text up in the conversation it keeps.
 */
function copyButton(message: number, block?: number): HTMLElement {
  const button = el('button', 'quiet copy', 'Copy');
  button.title = block === undefined ? 'Copy this reply as Markdown' : 'Copy this code';
  button.dataset.message = String(message);
  if (block !== undefined) button.dataset.block = String(block);
  return button;
}

function nearBottom(): boolean {
  return list.scrollHeight - list.scrollTop - list.clientHeight < 60;
}

function renderAll(): void {
  const stick = nearBottom();
  liveBody = liveTools = livePending = null;
  const nodes: HTMLElement[] = [];
  if (state.messages.length === 0) {
    const empty = el('div', 'empty');
    empty.append(
      el('p', undefined, 'Select code in the editor and choose “Discuss Selection with Claude”, or pick a finding in the Cantina Lens panel.'),
      el('p', undefined, 'The selection, and any Cantina findings that touch it, come along as context.'),
      el('p', undefined, 'To learn a piece of code instead of asking about it, choose “Teach Me This Code” or switch on Tutor above: Claude then asks you questions until you can explain the code yourself.'),
    );
    nodes.push(empty);
  }
  state.messages.forEach((message, index) => {
    const wrap = el('div', `msg ${message.role}${message.error ? ' error' : ''}`);
    if (message.chips?.length) wrap.append(chipRow(message.chips, false));
    if (message.role === 'user') {
      // The Tutor button shows the mode of the next message. This shows the mode this one went
      // out in, which is what decides whether Claude answered it or taught it.
      if (message.mode === 'tutor') {
        const tag = el('span', 'mode-tag', 'Tutor');
        tag.title = 'Sent in tutor mode';
        wrap.append(tag);
      }
      wrap.append(el('div', 'body', message.text));
    } else {
      const tools = el('div', 'tools');
      for (const tool of message.tools ?? []) tools.append(toolLine(tool));
      const body = el('div', 'body markdown');
      // renderMarkdown escapes its input; nothing in a reply reaches the page as live HTML.
      body.innerHTML = renderMarkdown(message.text, message.file);
      wrap.append(tools, body);
      if (message.pending) {
        const pending = el('div', 'pending', message.text ? '' : 'Thinking…');
        wrap.append(pending);
        liveBody = body;
        liveTools = tools;
        livePending = pending;
      }
      if (message.note) wrap.append(el('div', 'note', message.note));
      // Only a finished reply can be copied: one still streaming would copy half an answer.
      const row = el('div', 'reply-actions');
      if (!message.pending && message.text) {
        body.querySelectorAll('pre').forEach((pre, block) => pre.append(copyButton(index, block)));
        row.append(copyButton(index));
      }
      // Only the last exchange can be sent again: an older one has a conversation built on it.
      if (message.retry && !state.busy && index === state.messages.length - 1) {
        const again = el('button', 'quiet retry', 'Send again');
        again.title = 'Send the question again, with what was attached to it';
        row.append(again);
      }
      // A CLI that was not found is fixed in the settings, so the way there is next to the error.
      if (message.settings && message.error) {
        const settings = el('button', 'quiet settings', 'Open Settings');
        settings.title = 'Open the cantinaLens.claudePath setting, which says where the Claude CLI is';
        row.append(settings);
      }
      if (row.childElementCount) wrap.append(row);
    }
    nodes.push(wrap);
  });
  list.replaceChildren(...nodes);
  chipBar.replaceChildren(...chipRow(state.attachments, true).childNodes);
  chipBar.hidden = state.attachments.length === 0;
  sendButton.textContent = state.busy ? 'Stop' : 'Send';
  sendButton.classList.toggle('stop', state.busy);
  const tutoring = state.mode === 'tutor';
  tutorButton.textContent = tutoring ? 'Tutor: on' : 'Tutor';
  tutorButton.setAttribute('aria-pressed', String(tutoring));
  // There is progress to show once something was taught, and it can be asked for while tutor
  // mode is on: in the ordinary mode the same words would get an ordinary answer.
  progressButton.hidden = !tutoring || !state.messages.some((message) => message.mode === 'tutor');
  progressButton.disabled = state.busy;
  // An empty chat has nothing to copy.
  copyAllButton.hidden = state.messages.length === 0;
  // Set as text: the name comes from the CLI's output and is never read as HTML.
  modelLabel.textContent = state.model;
  modelLabel.hidden = !state.model;
  input.placeholder = MODE_TEXT[state.mode].placeholder;
  hint.textContent = MODE_TEXT[state.mode].hint;
  if (stick) list.scrollTop = list.scrollHeight;
  host.postMessage({
    type: 'rendered',
    count: list.querySelectorAll('.msg').length,
    mode: state.mode,
    links: list.querySelectorAll('a.ref').length,
    tutorTags: list.querySelectorAll('.msg.user .mode-tag').length,
    copyButtons: list.querySelectorAll('button.copy').length,
    retryButtons: list.querySelectorAll('button.retry').length,
    settingsButtons: list.querySelectorAll('button.settings').length,
    copyChatButton: !copyAllButton.hidden,
    progressButton: !progressButton.hidden,
    model: modelLabel.hidden ? '' : modelLabel.textContent,
  });
}

function drawLive(): void {
  frame = 0;
  const last = state.messages[state.messages.length - 1];
  if (!last || !liveBody) return;
  const stick = nearBottom();
  liveBody.innerHTML = renderMarkdown(last.text, last.file);
  if (livePending) livePending.textContent = '';
  if (stick) list.scrollTop = list.scrollHeight;
}

window.addEventListener('message', (event: MessageEvent<Incoming>) => {
  const message = event.data;
  const last = state.messages[state.messages.length - 1];
  switch (message.type) {
    case 'state':
      state = {
        messages: message.messages,
        attachments: message.attachments,
        busy: message.busy,
        mode: message.mode,
        model: typeof message.model === 'string' ? message.model : '',
      };
      renderAll();
      break;
    case 'delta':
      if (!last || last.role !== 'assistant') break;
      last.text += message.text;
      // Many deltas arrive per frame; draw once per frame.
      if (!frame) frame = requestAnimationFrame(drawLive);
      break;
    case 'tool':
      if (!last || last.role !== 'assistant') break;
      (last.tools ??= []).push(message.label);
      liveTools?.append(toolLine(message.label));
      if (livePending && !last.text) livePending.textContent = 'Reading the code…';
      break;
    case 'focus':
      input.focus();
      break;
    case 'key':
      if (typeof message.key !== 'string') break;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: message.key, bubbles: true, cancelable: true }));
      host.postMessage({ type: 'keyed', key: message.key, input: input.value });
      break;
  }
});

function submit(): void {
  if (state.busy) {
    host.postMessage({ type: 'cancel' });
    return;
  }
  if (!input.value.trim() && state.attachments.length === 0) return;
  host.postMessage({ type: 'send', text: input.value });
  input.value = '';
}

/** A click on a reference to code asks the extension to open it. The webview itself goes nowhere. */
function openReference(event: Event): void {
  const link = (event.target as HTMLElement | null)?.closest<HTMLElement>('a.ref');
  if (!link?.dataset.path) return;
  if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  host.postMessage({
    type: 'open',
    path: link.dataset.path,
    startLine: Number(link.dataset.start) || undefined,
    endLine: Number(link.dataset.end) || undefined,
  });
}
document.addEventListener('click', openReference);
document.addEventListener('keydown', openReference);

/** A click on "Copy" asks the extension to put that reply or code block on the clipboard. */
list.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement | null)?.closest<HTMLElement>('button.copy');
  if (!button?.dataset.message) return;
  host.postMessage({
    type: 'copy',
    index: Number(button.dataset.message),
    block: button.dataset.block === undefined ? undefined : Number(button.dataset.block),
  });
  button.textContent = 'Copied';
  setTimeout(() => (button.textContent = 'Copy'), 1500);
});

/** A click on "Send again" asks the extension to resend the question it kept. */
list.addEventListener('click', (event) => {
  if ((event.target as HTMLElement | null)?.closest('button.retry')) host.postMessage({ type: 'retry' });
});

/** A click on "Open Settings" asks the extension to show the setting for the CLI's path. */
list.addEventListener('click', (event) => {
  if ((event.target as HTMLElement | null)?.closest('button.settings')) host.postMessage({ type: 'openSettings' });
});

sendButton.addEventListener('click', submit);
newButton.addEventListener('click', () => host.postMessage({ type: 'new' }));
progressButton.addEventListener('click', () => host.postMessage({ type: 'progress' }));
/** "Copy chat" asks the extension for the whole conversation; the text never passes through here. */
copyAllButton.addEventListener('click', () => {
  host.postMessage({ type: 'copyAll' });
  copyAllButton.textContent = 'Copied';
  setTimeout(() => (copyAllButton.textContent = 'Copy chat'), 1500);
});
tutorButton.addEventListener('click', () =>
  host.postMessage({ type: 'mode', mode: state.mode === 'tutor' ? 'discuss' : 'tutor' }),
);
/** The key as the chat sees it, with what it needs to know to decide what the key does. */
function actionFor(event: KeyboardEvent, inInput: boolean): ReturnType<typeof keyAction> {
  const press: KeyPress = event;
  return keyAction(press, {
    busy: state.busy,
    // Outside the input box only Escape means anything, and it does not look at the text.
    input: inInput ? input.value : ' ',
    sent: state.messages.filter((message) => message.role === 'user').map((message) => message.text),
  });
}

input.addEventListener('keydown', (event) => {
  const action = actionFor(event, true);
  if (!action) return;
  event.preventDefault();
  // Escape is handled once, here: the listener on the document below must not see it again.
  event.stopPropagation();
  switch (action.type) {
    case 'send':
      submit();
      break;
    case 'stop':
      host.postMessage({ type: 'cancel' });
      break;
    case 'recall':
      input.value = action.text;
      // The cursor goes to the end, where editing a recalled message usually starts.
      input.setSelectionRange(action.text.length, action.text.length);
      break;
    case 'ignore':
      break;
  }
});

/** Escape stops the reply wherever the focus is in the chat, not only in the input box. */
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || actionFor(event, false)?.type !== 'stop') return;
  event.preventDefault();
  host.postMessage({ type: 'cancel' });
});

renderAll();
host.postMessage({ type: 'ready' });
