// What a key pressed in the side chat does. Kept apart from the webview's script so that the
// decision can be tested without a browser.

export interface KeyPress {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  /** True while an input method is composing a character: its keys belong to it, not to the chat. */
  isComposing?: boolean;
}

export interface KeyContext {
  /** Claude is writing a reply. */
  busy: boolean;
  /** What is in the input box now. */
  input: string;
  /** The messages the user sent so far, oldest first. */
  sent: readonly string[];
}

export type KeyAction =
  | { type: 'send' }
  | { type: 'stop' }
  /** Put `text` in the input box, to be edited and sent again. */
  | { type: 'recall'; text: string }
  /** The key is taken, so that it does nothing else, but nothing happens. */
  | { type: 'ignore' };

/** The last message the user typed, skipping the ones that went out with attachments and no words. */
export function lastSent(sent: readonly string[]): string | undefined {
  for (let i = sent.length - 1; i >= 0; i--) {
    const text = sent[i];
    if (text?.trim()) return text;
  }
  return undefined;
}

/**
 * What `press` does in the chat, or undefined when the key keeps its ordinary meaning
 * (typing, moving the cursor, a new line).
 */
export function keyAction(press: KeyPress, context: KeyContext): KeyAction | undefined {
  if (press.isComposing) return undefined;
  const modified = press.altKey || press.ctrlKey || press.metaKey;
  switch (press.key) {
    case 'Enter':
      // Shift+Enter is a new line. While a reply is being written Enter is swallowed: it must
      // neither stop the reply, which the Send button would, nor add a line by accident.
      if (press.shiftKey) return undefined;
      return context.busy ? { type: 'ignore' } : { type: 'send' };
    case 'Escape':
      // With no reply in progress Escape is left alone, for whatever else listens to it.
      return context.busy && !modified && !press.shiftKey ? { type: 'stop' } : undefined;
    case 'ArrowUp': {
      // Only in an empty box: anywhere else the arrow moves the cursor, and what was typed
      // must never be replaced.
      if (modified || press.shiftKey || context.input !== '') return undefined;
      const text = lastSent(context.sent);
      return text === undefined ? undefined : { type: 'recall', text };
    }
    default:
      return undefined;
  }
}
