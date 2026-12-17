import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeBlocks, renderMarkdown } from '../src/shared/markdown.ts';
import { parseReference, shortLabel } from '../src/shared/reference.ts';

test('renders the Markdown a reply usually contains', () => {
  const html = renderMarkdown(
    [
      '## Summary',
      'The call is **before** the `balances` update, so it is *reentrant*.',
      '',
      '- first',
      '- second `x`',
      '',
      '1. one',
      '2. two',
      '',
      '```solidity',
      'if (a < b) { call{value: 1}(""); }',
      '```',
      '> quoted',
      '',
      '| Function | Line |',
      '| --- | --- |',
      '| withdraw | 20 |',
    ].join('\n'),
  );
  assert.ok(html.includes('<h4>Summary</h4>'));
  assert.ok(html.includes('<p>The call is <strong>before</strong> the <code>balances</code> update, so it is <em>reentrant</em>.</p>'));
  assert.ok(html.includes('<ul><li>first</li><li>second <code>x</code></li></ul>'));
  assert.ok(html.includes('<ol><li>one</li><li>two</li></ol>'));
  assert.ok(html.includes('<pre data-lang="solidity"><code>if (a &lt; b) { call{value: 1}(&quot;&quot;); }</code></pre>'));
  assert.ok(html.includes('<blockquote>quoted</blockquote>'));
  assert.ok(html.includes('<table><thead><tr><th>Function</th><th>Line</th></tr></thead><tbody><tr><td>withdraw</td><td>20</td></tr></tbody></table>'));
});

test('output is inert: no tags, links or images from the input survive', () => {
  const html = renderMarkdown(
    '<img src=x onerror=alert(1)> <script>x</script>\n[click](https://evil.example/?q=1) ![pic](https://evil.example/a.png)\n`<b>` and a_b*c',
  );
  assert.ok(!/<(img|script|a|b)[\s>]/i.test(html));
  assert.ok(!/\b(href|src|on\w+)=/i.test(html.replace(/&lt;.*?&gt;/g, '')));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('click <span class="url">(https://evil.example/?q=1)</span>'));
  assert.ok(html.includes('<code>&lt;b&gt;</code>'));
});

test('a code fence that is still streaming renders as code', () => {
  assert.equal(renderMarkdown('```js\nconst a = 1;'), '<pre data-lang="js"><code>const a = 1;</code></pre>');
  assert.equal(renderMarkdown(''), '');
  assert.equal(renderMarkdown('2 * 3 * 4 and snake_case_name'), '<p>2 * 3 * 4 and snake_case_name</p>');
});

/** The links in rendered HTML, as [path, start, end, visible text]. */
function links(html: string): Array<[string, string | undefined, string | undefined, string]> {
  return [...html.matchAll(/<a class="ref"[^>]*?data-path="([^"]*)"(?: data-start="(\d+)")?(?: data-end="(\d+)")?[^>]*>(.*?)<\/a>/g)].map(
    (m) => [m[1]!, m[2], m[3], m[4]!.replace(/<[^>]+>/g, '')],
  );
}

test('references to code become links, however the reply writes them', () => {
  const long = 'packages/contracts-bedrock/src/libraries/BridgeHookDecoder.sol';
  assert.deepEqual(
    links(
      renderMarkdown(
        [
          // A Markdown link whose text repeats its target is shown once, and short.
          `Defined at [${long}:177](${long}:177).`,
          'The call is at `src/Vault.sol:20`, lines src/Vault.sol:18-23, in Vault.sol.',
          '- [`withdraw`](src/Vault.sol#L18-L23) and (lib/Math.t.sol:7:3)',
          '| **src/a.rs:5** |',
          '| --- |',
          '| b.go#L9 |',
        ].join('\n'),
      ),
    ),
    // The link shows the file name and the lines. Where it goes is the whole path.
    [
      [long, '177', '177', 'BridgeHookDecoder.sol:177'],
      ['src/Vault.sol', '20', '20', 'Vault.sol:20'],
      ['src/Vault.sol', '18', '23', 'Vault.sol:18-23'],
      ['Vault.sol', undefined, undefined, 'Vault.sol'],
      ['src/Vault.sol', '18', '23', 'withdraw'],
      ['lib/Math.t.sol', '7', '7', 'Math.t.sol:7'],
      ['src/a.rs', '5', '5', 'a.rs:5'],
      ['b.go', '9', '9', 'b.go:9'],
    ],
  );
  const html = renderMarkdown(`[${long}:177](${long}:177) and \`${long}:140\``);
  assert.equal(html.split(long).length, 5, 'the whole path is in each link\'s target and tooltip, never in the text');
  assert.ok(html.includes(`title="Open ${long}:177">BridgeHookDecoder.sol:177</a>`));
  assert.ok(html.includes('<code>BridgeHookDecoder.sol:140</code></a>'));
});

test('two files with the same name keep the folders that tell them apart', () => {
  const html = renderMarkdown(
    'Compare `packages/l1/src/Bridge.sol:10` with packages/l2/src/Bridge.sol:12-14, and src/Vault.sol:3. ' +
      'Also /Users/me/repo/packages/l1/src/Bridge.sol:40, the same file as the first.',
  );
  assert.deepEqual(
    links(html).map((link) => link[3]),
    ['l1/src/Bridge.sol:10', 'l2/src/Bridge.sol:12-14', 'Vault.sol:3', 'l1/src/Bridge.sol:40'],
  );
  assert.equal(shortLabel({ path: 'a/b/C.sol', startLine: 5, endLine: 9 }), 'C.sol:5-9');
  assert.equal(shortLabel({ path: 'a/b/C.sol' }, ['a/b/C.sol', 'x/y/D.sol']), 'C.sol');
  assert.equal(shortLabel({ path: 'a/C.sol', startLine: 1 }, ['b/C.sol']), 'a/C.sol:1');
  assert.equal(shortLabel({ path: 'C.sol', startLine: 1 }, ['b/C.sol']), 'C.sol:1');
  // Text that would pass for a slot marker is dropped before rendering.
  assert.equal(renderMarkdown('a\u00000\u0000b src/Vault.sol:2').includes('\u0000'), false);
});

test('what is not a file is not a link, and a link never carries an address', () => {
  const html = renderMarkdown(
    [
      'Uses `msg.sender`, `balances[msg.sender]`, msg.value and abi.encode, e.g. in version 0.8.20 at a 1.5 ratio.',
      '`foo(a.sol:1)` is code, not a reference.',
      'See https://github.com/a/b/blob/main/src/Vault.sol#L20 and [the site](https://evil.example/Vault.sol:12).',
      '[x](javascript:alert(1)) [y](command:workbench.action.terminal.new) [z](../../etc/passwd) [w](file:///etc/passwd)',
      '```',
      'src/Vault.sol:20 inside a code block stays as it is',
      '```',
    ].join('\n'),
  );
  assert.deepEqual(links(html), []);
  // A link is only ever a path and line numbers for the extension to check: no address to follow.
  const link = renderMarkdown('[a "quoted" <b>](src/Vault.sol:20) and src/Vault.sol:21');
  assert.ok(!/\bhref=/.test(link));
  assert.ok(!/<b>/.test(link));
  assert.equal(links(link).length, 2);
});

test('parses the forms a reference takes', () => {
  assert.deepEqual(parseReference('src/Vault.sol:18-23'), { path: 'src/Vault.sol', startLine: 18, endLine: 23 });
  assert.deepEqual(parseReference('./src/Vault.sol:20'), { path: 'src/Vault.sol', startLine: 20, endLine: 20 });
  assert.deepEqual(parseReference('src/Vault.sol#L18-L23'), { path: 'src/Vault.sol', startLine: 18, endLine: 23 });
  assert.deepEqual(parseReference('src/Vault.sol:L20'), { path: 'src/Vault.sol', startLine: 20, endLine: 20 });
  assert.deepEqual(parseReference('src/Vault.sol:23-18'), { path: 'src/Vault.sol', startLine: 23, endLine: 23 });
  assert.deepEqual(parseReference('/abs/repo/src/Vault.sol:7'), { path: '/abs/repo/src/Vault.sol', startLine: 7, endLine: 7 });
  assert.deepEqual(parseReference('Vault.sol'), { path: 'Vault.sol' });
  assert.deepEqual(parseReference('src/Makefile', true), { path: 'src/Makefile' });
  for (const not of ['msg.sender', 'e.g.', 'src/Makefile', '../secrets.sol:1', 'https://a.example/x.sol', '0.8.20', 'a b.sol:1', '']) {
    assert.equal(parseReference(not), undefined, not);
  }
  assert.equal(parseReference('../../etc/passwd', true), undefined);
});

test('codeBlocks gives the text of each fenced block, in the order they are drawn', () => {
  const source = [
    'Before.',
    '```solidity',
    'if (a < b) { call{value: 1}(""); }',
    '',
    '  indented();',
    '```',
    '- a list',
    '```',
    'second',
    '```',
    '> ``` is not a fence inside a quote',
    'and `inline` code is not a block',
  ].join('\r\n');
  assert.deepEqual(codeBlocks(source), ['if (a < b) { call{value: 1}(""); }\n\n  indented();', 'second']);
  assert.equal(renderMarkdown(source).split('<pre').length - 1, 2);
  assert.deepEqual(codeBlocks('no code here'), []);
});

test('codeBlocks takes a fence that was never closed to the end, as it is drawn', () => {
  const source = 'Look:\n```js\nlet a = 1;\nlet b = 2;';
  assert.deepEqual(codeBlocks(source), ['let a = 1;\nlet b = 2;']);
  assert.ok(renderMarkdown(source).includes('let a = 1;\nlet b = 2;</code></pre>'));
});
