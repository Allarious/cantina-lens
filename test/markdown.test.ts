import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown } from '../src/shared/markdown.ts';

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
      '| File | Line |',
      '| --- | --- |',
      '| Vault.sol | 20 |',
    ].join('\n'),
  );
  assert.ok(html.includes('<h4>Summary</h4>'));
  assert.ok(html.includes('<p>The call is <strong>before</strong> the <code>balances</code> update, so it is <em>reentrant</em>.</p>'));
  assert.ok(html.includes('<ul><li>first</li><li>second <code>x</code></li></ul>'));
  assert.ok(html.includes('<ol><li>one</li><li>two</li></ol>'));
  assert.ok(html.includes('<pre data-lang="solidity"><code>if (a &lt; b) { call{value: 1}(&quot;&quot;); }</code></pre>'));
  assert.ok(html.includes('<blockquote>quoted</blockquote>'));
  assert.ok(html.includes('<table><thead><tr><th>File</th><th>Line</th></tr></thead><tbody><tr><td>Vault.sol</td><td>20</td></tr></tbody></table>'));
});

test('output is inert: no tags, links or images from the input survive', () => {
  const html = renderMarkdown(
    '<img src=x onerror=alert(1)> <script>x</script>\n[click](https://evil.example/?q=1) ![pic](https://evil.example/a.png)\n`<b>` and a_b*c',
  );
  assert.ok(!/<(img|script|a|b)[\s>]/i.test(html));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('click <span class="url">(https://evil.example/?q=1)</span>'));
  assert.ok(html.includes('<code>&lt;b&gt;</code>'));
});

test('a code fence that is still streaming renders as code', () => {
  assert.equal(renderMarkdown('```js\nconst a = 1;'), '<pre data-lang="js"><code>const a = 1;</code></pre>');
  assert.equal(renderMarkdown(''), '');
  assert.equal(renderMarkdown('2 * 3 * 4 and snake_case_name'), '<p>2 * 3 * 4 and snake_case_name</p>');
});
