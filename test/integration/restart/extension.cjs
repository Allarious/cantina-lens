// Checks what Cantina Lens remembers from one session to the next.
//
// VS Code keeps no storage while it runs extension tests, so suite.cjs cannot see this. This
// helper is loaded next to the extension in two ordinary launches of the same workspace and
// profile (see launch.mjs): "remember" hides the highlights and the closed findings, groups the
// panel by file, switches the side chat to tutor mode and quits, "recall" checks that all four
// choices held. It does nothing unless launch.mjs started the window.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vscode = require('vscode');

exports.activate = async function activate() {
  const phase = process.env.CANTINA_LENS_TEST_PHASE;
  const out = process.env.CANTINA_LENS_TEST_OUT;
  if (!out || (phase !== 'remember' && phase !== 'recall')) return;

  const passed = [];
  let failure;
  try {
    const extension = vscode.extensions.getExtension('local-dev.cantina-lens');
    assert.ok(extension, 'the extension is present');
    const api = await extension.activate();
    assert.ok(api.store.findings.length > 0, 'findings are loaded');

    if (phase === 'remember') {
      assert.equal(api.highlights.enabled, true, 'highlights start shown in a workspace with no stored choice');
      await vscode.commands.executeCommand('cantinaLens.hideHighlights');
      assert.equal(api.highlights.enabled, false);
      passed.push('hiding the highlights is stored when the window closes');
      assert.equal(api.store.hidesClosed, false, 'closed findings are shown in a workspace with no stored choice');
      await vscode.commands.executeCommand('cantinaLens.hideClosed');
      assert.equal(api.store.hidesClosed, true);
      passed.push('hiding closed findings is stored when the window closes');
      assert.equal(api.tree.groupBy, 'severity', 'the panel is grouped by severity in a workspace with no stored choice');
      await vscode.commands.executeCommand('cantinaLens.groupByFile');
      assert.equal(api.tree.groupBy, 'file');
      passed.push('grouping the panel by file is stored when the window closes');
      await vscode.commands.executeCommand('cantinaLens.openChat');
      const chat = api.chat();
      assert.ok(chat, 'the side chat opened');
      await chat.ready;
      assert.equal(chat.mode, 'discuss', 'the chat starts in the ordinary mode in a workspace with no stored choice');
      chat.setMode('tutor');
      assert.equal(chat.mode, 'tutor');
      passed.push('switching the side chat to tutor mode is stored when the window closes');
    } else {
      assert.equal(api.savedHighlights(), false, 'the stored choice survived the restart');
      assert.equal(api.highlights.enabled, false, 'and it is applied when the extension starts');
      await vscode.commands.executeCommand('cantinaLens.showHighlights');
      assert.equal(api.highlights.enabled, true);
      passed.push('highlights hidden before a restart are still hidden after it');
      assert.equal(api.store.hidesClosed, true, 'closed findings are still hidden after the restart');
      await vscode.commands.executeCommand('cantinaLens.showClosed');
      assert.equal(api.store.hidesClosed, false);
      passed.push('closed findings hidden before a restart are still hidden after it');
      assert.equal(api.tree.groupBy, 'file', 'the panel is still grouped by file after the restart');
      await vscode.commands.executeCommand('cantinaLens.groupBySeverity');
      assert.equal(api.tree.groupBy, 'severity');
      passed.push('a panel grouped by file before a restart is still grouped by file after it');
      assert.equal(api.chat(), undefined, 'the side chat is not open after a restart');
      await vscode.commands.executeCommand('cantinaLens.openChat');
      const chat = api.chat();
      assert.ok(chat, 'the side chat opened');
      await chat.ready;
      assert.equal(chat.mode, 'tutor', 'a new chat starts in the mode last used before the restart');
      assert.equal(chat.messages.length, 0, 'and nothing of a conversation came back with it');
      const deadline = Date.now() + 10_000;
      while (chat.renderedMode !== 'tutor' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      assert.equal(chat.renderedMode, 'tutor', 'the Tutor button shows it');
      chat.setMode('discuss');
      passed.push('a side chat left in tutor mode before a restart opens in tutor mode after it');
    }
  } catch (err) {
    failure = String((err && err.stack) || err);
  }
  fs.writeFileSync(out, JSON.stringify({ ok: !failure, passed, error: failure, vscode: vscode.version }, null, 2));
  // An ordinary quit, so VS Code writes its state to disk the way it does for a user.
  await vscode.commands.executeCommand('workbench.action.quit');
};
