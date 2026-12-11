import assert from 'node:assert/strict';
import { test } from 'node:test';
import { statusSummary, statusText } from '../src/findings/statusBar.ts';

test('the status bar shows the number of findings loaded', () => {
  assert.equal(statusText({ highlightsOn: true, count: 12, inFile: 0 }), '$(eye) Cantina 12');
  assert.equal(statusText({ highlightsOn: false, count: 12, inFile: 0 }), '$(eye-closed) Cantina 12');
});

test('it adds how many are in the open file, when there are any', () => {
  assert.equal(statusText({ highlightsOn: true, count: 12, inFile: 2 }), '$(eye) Cantina 12 · 2 in file');
  assert.equal(statusText({ highlightsOn: false, count: 3, inFile: 3 }), '$(eye-closed) Cantina 3 · 3 in file');
});

test('the tooltip says what a click does and what is in this file', () => {
  assert.equal(
    statusSummary({ highlightsOn: true, count: 12, inFile: 0 }),
    '12 Cantina findings highlighted. Click to hide.',
  );
  assert.equal(
    statusSummary({ highlightsOn: false, count: 12, inFile: 2 }),
    '12 Cantina findings loaded, highlights hidden. Click to show.\n' +
      '2 of them are in this file. Step through with Go to Next Finding in File.',
  );
  assert.match(statusSummary({ highlightsOn: true, count: 12, inFile: 1 }), /\n1 of them is in this file\./);
});

test('one finding is not "findings"', () => {
  assert.equal(
    statusSummary({ highlightsOn: true, count: 1, inFile: 1 }),
    '1 Cantina finding highlighted. Click to hide.\nIt is in this file. Step through with Go to Next Finding in File.',
  );
});
