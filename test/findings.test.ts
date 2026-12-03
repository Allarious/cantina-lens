import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { locate } from '../src/findings/locate.ts';
import { matchPath, normalizePath } from '../src/findings/match.ts';
import { parseFindingList } from '../src/findings/parse.ts';
import { CantinaApiError, extractRepositoryId, fetchFindings } from '../src/findings/source.ts';
import type { FetchLike } from '../src/findings/source.ts';
import { FindingsStore } from '../src/findings/store.ts';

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
