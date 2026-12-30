import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyAction, lastSent } from '../src/shared/keys.ts';

const idle = { busy: false, input: '', sent: ['first', 'second'] };
const busy = { ...idle, busy: true };

test('Enter sends, Shift+Enter is a new line, and Enter waits while Claude answers', () => {
  assert.deepEqual(keyAction({ key: 'Enter' }, idle), { type: 'send' });
  assert.equal(keyAction({ key: 'Enter', shiftKey: true }, idle), undefined);
  // Swallowed: it neither sends nor stops, and adds no line.
  assert.deepEqual(keyAction({ key: 'Enter' }, busy), { type: 'ignore' });
  assert.equal(keyAction({ key: 'Enter', shiftKey: true }, busy), undefined);
});

test('Escape stops a reply in progress and is left alone otherwise', () => {
  assert.deepEqual(keyAction({ key: 'Escape' }, busy), { type: 'stop' });
  assert.deepEqual(keyAction({ key: 'Escape' }, { ...busy, input: 'half a question' }), { type: 'stop' });
  assert.equal(keyAction({ key: 'Escape' }, idle), undefined);
  assert.equal(keyAction({ key: 'Escape', metaKey: true }, busy), undefined);
  assert.equal(keyAction({ key: 'Escape', shiftKey: true }, busy), undefined);
});

test('Up in an empty input brings back the last message', () => {
  assert.deepEqual(keyAction({ key: 'ArrowUp' }, idle), { type: 'recall', text: 'second' });
  // Also while Claude answers: the next question can be prepared meanwhile.
  assert.deepEqual(keyAction({ key: 'ArrowUp' }, busy), { type: 'recall', text: 'second' });
});

test('Up never replaces what was typed', () => {
  assert.equal(keyAction({ key: 'ArrowUp' }, { ...idle, input: 'x' }), undefined);
  // A space or a new line is typed text too.
  assert.equal(keyAction({ key: 'ArrowUp' }, { ...idle, input: ' ' }), undefined);
  assert.equal(keyAction({ key: 'ArrowUp' }, { ...idle, input: '\n' }), undefined);
});

test('Up with a modifier, or with nothing sent yet, keeps its ordinary meaning', () => {
  for (const modifier of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey'] as const) {
    assert.equal(keyAction({ key: 'ArrowUp', [modifier]: true }, idle), undefined, modifier);
  }
  assert.equal(keyAction({ key: 'ArrowUp' }, { ...idle, sent: [] }), undefined);
  assert.equal(keyAction({ key: 'ArrowUp' }, { ...idle, sent: ['', '  \n'] }), undefined);
});

test('a message sent with attachments and no words is skipped', () => {
  assert.equal(lastSent(['why is this safe?', '', '   ']), 'why is this safe?');
  assert.equal(lastSent([]), undefined);
  // The text comes back as it was typed, lines and spaces included.
  assert.equal(lastSent(['  two\nlines  ']), '  two\nlines  ');
});

test('keys pressed while an input method composes belong to it', () => {
  for (const key of ['Enter', 'Escape', 'ArrowUp']) {
    assert.equal(keyAction({ key, isComposing: true }, busy), undefined, key);
  }
});

test('other keys are not the chat\'s business', () => {
  for (const key of ['a', 'ArrowDown', 'Tab', 'Backspace']) {
    assert.equal(keyAction({ key }, busy), undefined, key);
    assert.equal(keyAction({ key }, idle), undefined, key);
  }
});
