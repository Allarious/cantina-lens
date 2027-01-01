import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ImportSession, importFromBrowser } from '../src/findings/importer.ts';
import type { ImportUi } from '../src/findings/importer.ts';
import { locate } from '../src/findings/locate.ts';
import { matchPath, normalizePath } from '../src/findings/match.ts';
import { parseFindingList, parseFindingsText } from '../src/findings/parse.ts';
import { CantinaApiError, extractRepositoryId, fetchFindings } from '../src/findings/source.ts';
import type { FetchLike } from '../src/findings/source.ts';
import { FindingsStore } from '../src/findings/store.ts';
import { isClosed } from '../src/findings/types.ts';

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const sample = JSON.parse(fixture('workspace/.cantina/findings.json'));
const vault = fixture('workspace/src/Vault.sol').split('\n');

test('parses the API list shape', () => {
  const list = parseFindingList(sample);
  assert.equal(list.findings.length, 5);
  assert.equal(list.total, 5);
  assert.equal(list.next, null);
  const first = list.findings[0]!;
  assert.equal(first.number, 1);
  assert.equal(first.severity, 'high');
  assert.equal(first.createdBy, 'sample-researcher');
  assert.deepEqual(first.labels, ['reentrancy']);
  assert.deepEqual(first.relatedFiles[0]!.lines, { start: 18, end: 23 });
});

test('accepts a bare array and snake_case keys, and reads the cursor', () => {
  const list = parseFindingList([
    { id: 'a', title: 'T', severity: 'Gas Optimization', related_files: [{ path: './src/A.sol', lines: { start: 9, end: 3 } }] },
  ]);
  assert.equal(list.findings[0]!.severity, 'gas_optimization');
  assert.deepEqual(list.findings[0]!.relatedFiles[0], {
    path: 'src/A.sol',
    lines: { start: 3, end: 9 },
    language: undefined,
    relevantContent: null,
  });
  assert.equal(parseFindingList({ findings: [], nextValue: 'cursor-2' }).next, 'cursor-2');
});

test('skips entries that are not findings and drops unsafe paths', () => {
  const list = parseFindingList([
    null,
    'text',
    { title: 'no id' },
    { id: 'ok', title: 'Kept', severity: 'weird', relatedFiles: [{ path: '../../etc/passwd' }, { path: 'src/B.sol' }, { lines: {} }] },
  ]);
  assert.equal(list.skipped, 3);
  assert.equal(list.findings[0]!.severity, 'unknown');
  assert.deepEqual(list.findings[0]!.relatedFiles.map((f) => f.path), ['src/B.sol']);
  assert.equal(list.findings[0]!.relatedFiles[0]!.lines, null);
  assert.throws(() => parseFindingList({ nope: true }), /findings/);
});

test('a list that holds a finding twice keeps the first and counts the rest', () => {
  const list = parseFindingList([
    { id: 'a', title: 'First' },
    { id: 'b', title: 'Other' },
    { id: 'a', title: 'Again' },
    // No id of its own: the number stands in, and repeats are caught the same way.
    { number: 7, title: 'Numbered' },
    { number: 7, title: 'Numbered again' },
  ]);
  assert.deepEqual(list.findings.map((finding) => finding.title), ['First', 'Other', 'Numbered']);
  assert.equal(list.duplicates, 2);
  assert.equal(list.skipped, 0);
});

test('values a hand-written file gets slightly wrong are still read', () => {
  const list = parseFindingList([
    { id: 42, number: '7', title: '  Reentrancy\n in   withdraw\t', relatedFiles: [{ path: 'src/A.sol', lines: { start: '12', end: ' 14 ' } }] },
    { id: ' padded ', title: 'Padded id' },
    // Nothing but white space is no title, and these are not line numbers.
    { id: 'blank', title: ' \n ' },
    { id: 'odd', title: 'Odd lines', relatedFiles: [{ path: 'a.sol', lines: { start: '1e3' } }, { path: 'b.sol', lines: { start: '-4' } }, { path: 'c.sol', lines: { start: '' } }] },
  ]);
  assert.equal(list.skipped, 1);
  const [first, padded, odd] = list.findings;
  assert.equal(first!.id, '42');
  assert.equal(first!.number, 7);
  assert.equal(first!.title, 'Reentrancy in withdraw');
  assert.deepEqual(first!.relatedFiles[0]!.lines, { start: 12, end: 14 });
  assert.equal(padded!.id, 'padded');
  assert.deepEqual(odd!.relatedFiles.map((file) => file.lines), [null, null, null]);
});

test('a findings file that is not JSON is explained by name', () => {
  assert.deepEqual(parseFindingsText('\uFEFF{ "findings": [] }\n', 'f.json'), { findings: [] });
  assert.throws(() => parseFindingsText('', '.cantina/findings.json'), /^Error: \.cantina\/findings\.json is empty\./);
  assert.throws(() => parseFindingsText(' \n', 'f.json'), /is empty/);
  assert.throws(() => parseFindingsText('{ not json', '.cantina/findings.json'), /^Error: \.cantina\/findings\.json is not valid JSON \(/);
  // The reason quotes the file; a long one is cut.
  try {
    parseFindingsText(`{ ${'x'.repeat(5000)}`, 'f.json');
    assert.fail('should have thrown');
  } catch (err) {
    assert.ok((err as Error).message.length < 300);
  }
});

test('normalizes and matches paths', () => {
  assert.equal(normalizePath('.\\src\\\\Vault.sol'), 'src/Vault.sol');
  assert.equal(normalizePath('/src/../Vault.sol'), '');
  assert.equal(matchPath('src/Vault.sol', 'src/Vault.sol'), 'exact');
  assert.equal(matchPath('contracts/src/Vault.sol', 'src/Vault.sol'), 'suffix');
  assert.equal(matchPath('Vault.sol', 'src/Vault.sol'), 'suffix');
  assert.equal(matchPath('src/MyVault.sol', 'Vault.sol'), null);
  assert.equal(matchPath('src/Vault.sol', 'test/Vault.sol'), null);
});

test('locates each kind of anchor in the sample contract', () => {
  const [reentrancy, moved, noSnapshot, , removed] = parseFindingList(sample).findings;
  const at = (finding: typeof reentrancy) => {
    const file = finding!.relatedFiles[0]!;
    return locate(vault, file.lines, file.relevantContent);
  };
  // Reported at 18-23 and still there (zero-based 17-22).
  assert.deepEqual(at(reentrancy), { startLine: 17, endLine: 22, anchor: 'exact' });
  // Reported at 12-14, the code is now at 25-27.
  assert.deepEqual(at(moved), { startLine: 24, endLine: 26, anchor: 'moved' });
  // No snapshot: the reported line is taken as it is.
  assert.deepEqual(at(noSnapshot), { startLine: 30, endLine: 30, anchor: 'unverified' });
  // The snapshot is not in the file any more.
  assert.deepEqual(at(removed), { startLine: 4, endLine: 5, anchor: 'stale' });
});

test('locate handles zero-based numbering, duplicates, short snippets and bad ranges', () => {
  const doc = ['a();', 'transferAll(owner);', 'b();', 'transferAll(owner);', '}'];
  // Zero-based line numbers still land on the right line.
  assert.deepEqual(locate(doc, { start: 1, end: 1 }, 'transferAll(owner);'), { startLine: 1, endLine: 1, anchor: 'exact' });
  // Moved code that appears twice: the occurrence nearest the reported line wins.
  assert.deepEqual(locate(doc, { start: 5, end: 5 }, 'transferAll(owner);'), { startLine: 3, endLine: 3, anchor: 'moved' });
  // Indentation changes do not break the match.
  assert.equal(locate(doc, { start: 2, end: 2 }, '\t\ttransferAll(owner);\n')!.anchor, 'exact');
  // A lone brace is too generic to go looking for.
  assert.deepEqual(locate(doc, { start: 2, end: 2 }, '}'), { startLine: 1, endLine: 1, anchor: 'stale' });
  // Ranges past the end are kept inside the file.
  assert.deepEqual(locate(doc, { start: 40, end: 44 }), { startLine: 4, endLine: 4, anchor: 'stale' });
  assert.deepEqual(locate(doc, { start: 0, end: 0 }), { startLine: 0, endLine: 0, anchor: 'unverified' });
  // No lines and no snapshot: nothing to highlight.
  assert.equal(locate(doc, null), null);
  assert.equal(locate(doc, null, 'transferAll(owner);')!.startLine, 1);
  assert.equal(locate([], { start: 1, end: 1 }), null);
});

test('the store finds findings by file and notifies listeners', () => {
  const store = new FindingsStore();
  let calls = 0;
  const stop = store.onChange(() => calls++);
  store.set(parseFindingList(sample).findings, 'sample');
  assert.equal(calls, 1);
  assert.deepEqual(store.forPath('src/Vault.sol').map((m) => m.finding.number), [1, 2, 3, 5]);
  assert.equal(store.forPath('src/Vault.sol')[0]!.exactPath, true);
  assert.equal(store.forPath('packages/core/src/Oracle.sol').length, 2);
  assert.equal(store.forPath('packages/core/src/Oracle.sol')[0]!.exactPath, false);
  assert.equal(store.forPath('src/Other.sol').length, 0);
  assert.equal(store.get('0b9f3c1e-6c0e-4a43-9a52-1f6f0d6a1a04')!.number, 4);
  stop();
  store.set([], '');
  assert.equal(calls, 1);
});

test('the store can hide rejected, duplicate, spam and withdrawn findings', () => {
  const store = new FindingsStore();
  const statuses = ['rejected', 'Duplicate', 'spam', 'withdrawn', 'acknowledged'];
  // The sample's findings with other statuses; finding 5 keeps "fixed", which is not closed.
  const findings = parseFindingList(sample).findings.map((finding, i) =>
    i < 4 ? { ...finding, status: statuses[i]!.toLowerCase() } : finding,
  );
  assert.deepEqual(findings.map(isClosed), [true, true, true, true, false]);
  assert.equal(isClosed({ ...findings[4]!, status: 'not a duplicate' }), false);
  store.set(findings, 'sample');
  assert.equal(store.hiddenCount, 0);

  let calls = 0;
  store.onChange(() => calls++);
  store.setHideClosed(true);
  assert.equal(calls, 1);
  assert.deepEqual(store.findings.map((f) => f.number), [5]);
  assert.equal(store.hiddenCount, 4);
  // Hidden findings are not highlighted, but a link to one still resolves.
  assert.deepEqual(store.forPath('src/Vault.sol').map((m) => m.finding.number), [5]);
  assert.equal(store.forPath('src/Oracle.sol').length, 0);
  assert.equal(store.get('0b9f3c1e-6c0e-4a43-9a52-1f6f0d6a1a01')!.number, 1);
  store.setHideClosed(true);
  assert.equal(calls, 1, 'no change, no notification');

  // The choice applies to findings loaded later too.
  store.set(findings.slice(0, 2), 'sample');
  assert.equal(store.findings.length, 0);
  assert.equal(store.hiddenCount, 2);
  store.setHideClosed(false);
  assert.equal(store.findings.length, 2);
  assert.equal(store.hiddenCount, 0);
});

const REPO = '27a8ef5c-1b2d-4c3e-9f4a-5b6c7d8e9f00';

test('fetchFindings follows the cursor and sends the key only as a bearer header', async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const pages: Record<string, unknown> = {
    '': { findings: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], nextValue: 'c2', filteredTotal: 3 },
    c2: { findings: [{ id: 'b', title: 'B again' }, { id: 'c', title: 'C' }], nextValue: null, filteredTotal: 3 },
  };
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const cursor = new URL(url).searchParams.get('next') ?? '';
    return { ok: true, status: 200, text: async () => JSON.stringify(pages[cursor]) };
  };
  const result = await fetchFindings({ baseUrl: 'https://cantina.xyz/', repositoryId: REPO, apiKey: 'k-123', fetch });
  assert.deepEqual(result.findings.map((f) => f.id), ['a', 'b', 'c']);
  assert.equal(result.total, 3);
  assert.equal(result.truncated, false);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url, `https://cantina.xyz/api/v0/repositories/${REPO}/findings?limit=100&with_files=true`);
  assert.match(calls[1]!.url, /&next=c2$/);
  assert.equal(calls[0]!.headers.Authorization, 'Bearer k-123');
  assert.ok(!calls.some((call) => call.url.includes('k-123')));
});

test('fetchFindings refuses plain HTTP and bad IDs before sending anything', async () => {
  let sent = 0;
  const fetch: FetchLike = async () => {
    sent++;
    return { ok: true, status: 200, text: async () => '{"findings":[]}' };
  };
  await assert.rejects(fetchFindings({ baseUrl: 'http://cantina.example', repositoryId: REPO, apiKey: 'k', fetch }), /https/);
  await assert.rejects(fetchFindings({ baseUrl: 'https://cantina.xyz', repositoryId: 'not-a-uuid', apiKey: 'k', fetch }), /UUID/);
  assert.equal(sent, 0);
});

test('fetchFindings explains API errors and stops at the page limit', async () => {
  const status = (code: number): FetchLike => async () => ({ ok: false, status: code, text: async () => '' });
  await assert.rejects(
    fetchFindings({ baseUrl: 'https://cantina.xyz', repositoryId: REPO, apiKey: 'k', fetch: status(401) }),
    (err: unknown) => err instanceof CantinaApiError && err.status === 401 && /API key/.test(err.message),
  );
  await assert.rejects(
    fetchFindings({ baseUrl: 'https://cantina.xyz', repositoryId: REPO, apiKey: 'k', fetch: status(404) }),
    /404/,
  );
  let n = 0;
  const endless: FetchLike = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ findings: [{ id: `f${n}`, title: 'T' }], nextValue: `c${++n}` }),
  });
  const result = await fetchFindings({ baseUrl: 'https://cantina.xyz', repositoryId: REPO, apiKey: 'k', fetch: endless, maxPages: 3 });
  assert.equal(result.findings.length, 3);
  assert.equal(result.truncated, true);
});

test('extractRepositoryId accepts an ID or a URL', () => {
  assert.equal(extractRepositoryId(`https://cantina.xyz/code/${REPO.toUpperCase()}/findings/4`), REPO);
  assert.equal(extractRepositoryId(` ${REPO} `), REPO);
  assert.equal(extractRepositoryId('my-repo'), null);
});

// The shape the live API returned for a researcher's browser session (values invented).
const livePage = (ids: string[], nextValue?: string): string =>
  JSON.stringify({
    findings: ids.map((id, i) => ({
      id,
      number: i + 1,
      attributedTo: 'team-1',
      title: `Finding ${id}`,
      description: 'text',
      reward: null,
      status: 'new',
      severity: 'low',
      likelihood: null,
      impact: 'low',
      relatedFiles: [{ id: `rf-${id}`, path: 'src/A.sol', language: 'Solidity', lines: { start: 6, end: 8 }, relevantContent: 'a\nb\nc' }],
      labels: [{ id: 'l1', name: 'Not an issue', description: '', color: 'red', isSystem: false }],
      createdBy: { userId: 'u1', name: 'Sam Example', username: 'sam', teamId: null, isBot: false },
      createdAt: '2026-12-03T00:00:00Z',
      locked: false,
    })),
    filteredTotal: 3,
    ...(nextValue ? { nextValue } : {}),
  });

test('parses the shape the live API returns', () => {
  const list = parseFindingList(JSON.parse(livePage(['a'])));
  assert.equal(list.next, null);
  assert.equal(list.total, 3);
  const [finding] = list.findings;
  assert.equal(finding!.createdBy, 'sam');
  assert.deepEqual(finding!.labels, ['Not an issue']);
  assert.deepEqual(finding!.relatedFiles[0]!.lines, { start: 6, end: 8 });
  assert.equal(finding!.relatedFiles[0]!.language, 'Solidity');
});

/** A user who hands over the given texts in order; `undefined` means they cancel. */
function scriptedUi(texts: Array<string | undefined>): ImportUi & { opened: string[]; problems: Array<string | undefined> } {
  const ui = {
    opened: [] as string[],
    problems: [] as Array<string | undefined>,
    open: async (url: string) => void ui.opened.push(url),
    read: async (_page: number, problem?: string) => {
      ui.problems.push(problem);
      return texts.shift();
    },
  };
  return ui;
}

test('imports every page through the browser and keeps the findings as Cantina sent them', async () => {
  const ui = scriptedUi([livePage(['a', 'b'], 'cursor-2'), livePage(['c'])]);
  const result = await importFromBrowser('https://cantina.xyz', REPO, ui);
  assert.deepEqual(ui.opened, [
    `https://cantina.xyz/api/v0/repositories/${REPO}/findings?limit=100&with_files=true`,
    `https://cantina.xyz/api/v0/repositories/${REPO}/findings?limit=100&with_files=true&next=cursor-2`,
  ]);
  assert.equal(result!.findings.length, 3);
  assert.equal(result!.total, 3);
  assert.equal(result!.truncated, false);
  // Untouched API objects, including fields the extension does not use.
  assert.equal((result!.findings[0] as { attributedTo: string }).attributedTo, 'team-1');
});

test('a wrong paste is explained and can be retried; cancelling imports nothing', async () => {
  const ui = scriptedUi(['<html>Sign in</html>', '{"message":"Unauthorized"}', livePage(['a'])]);
  const result = await importFromBrowser('https://cantina.xyz', REPO, ui);
  assert.equal(result!.findings.length, 1);
  assert.equal(ui.opened.length, 1);
  assert.equal(ui.problems[0], undefined);
  assert.match(ui.problems[1]!, /not the findings page/);
  assert.match(ui.problems[2]!, /Cantina answered "Unauthorized"/);

  const cancelled = scriptedUi([livePage(['a'], 'c2'), undefined]);
  assert.equal(await importFromBrowser('https://cantina.xyz', REPO, cancelled), undefined);
});

test('pasting the same page twice is caught, and endless paging stops', async () => {
  const session = new ImportSession();
  assert.deepEqual(session.add(livePage(['a', 'b'], 'c2')), { added: 2, next: 'c2' });
  assert.throws(() => session.add(livePage(['a', 'b'], 'c2')), /already imported/);
  assert.deepEqual(session.add(livePage(['b', 'c'])), { added: 1, next: null });
  assert.equal(session.result(false).findings.length, 3);
  // A repository with no findings is a valid, empty import.
  assert.deepEqual(new ImportSession().add('{"findings":[],"filteredTotal":0}'), { added: 0, next: null });

  let n = 0;
  const endless: ImportUi = { open: async () => {}, read: async () => livePage([`f${n}`], `c${++n}`) };
  const result = await importFromBrowser('https://cantina.xyz', REPO, endless, 3);
  assert.equal(result!.findings.length, 3);
  assert.equal(result!.truncated, true);
  await assert.rejects(importFromBrowser('http://cantina.example', REPO, endless), /https/);
});
