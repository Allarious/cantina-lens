// Runs test/integration/suite.cjs inside the VS Code installed on this machine.
//
// It uses a throwaway profile and a copy of the sample workspace, so your own settings,
// extensions and the fixture files are left alone. A VS Code window opens for a few seconds.
// The Claude CLI is replaced by test/fixtures/fake-claude.mjs: no account or network is used.

import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// The copy of the extension to load. Defaults to this folder; point it at an unpacked .vsix to
// check that the packaged files are enough on their own.
const extension = process.env.CANTINA_LENS_EXTENSION_DIR ? resolve(process.env.CANTINA_LENS_EXTENSION_DIR) : root;
const code = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
if (!existsSync(code)) {
  console.error(`VS Code not found at ${code}. Set VSCODE_BIN to its executable.`);
  process.exit(2);
}

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'cl-')));
const profile = join(scratch, 'p');
const workspace = join(scratch, 'workspace');
const results = join(scratch, 'results.json');
const calls = join(scratch, 'claude-calls.jsonl');
cpSync(join(root, 'test/fixtures/workspace'), workspace, { recursive: true });
mkdirSync(join(profile, 'User'), { recursive: true });
writeFileSync(
  join(profile, 'User/settings.json'),
  JSON.stringify({
    'cantinaLens.claudePath': join(root, 'test/fixtures/fake-claude.mjs'),
    'security.workspace.trust.enabled': false,
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'workbench.startupEditor': 'none',
  }),
);

// Started from inside another Electron app or a VS Code terminal, these would change how Code starts.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key !== 'ELECTRON_RUN_AS_NODE' && !key.startsWith('VSCODE_')),
);
env.CANTINA_LENS_TEST_OUT = results;
env.CANTINA_LENS_TEST_WORKSPACE = workspace;
env.FAKE_CLAUDE_LOG = calls;

const child = spawn(
  code,
  [
    `--extensionDevelopmentPath=${extension}`,
    `--extensionTestsPath=${join(root, 'test/integration/suite.cjs')}`,
    `--user-data-dir=${profile}`,
    `--extensions-dir=${join(profile, 'extensions')}`,
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    '--new-window',
    workspace,
  ],
  { env, stdio: ['ignore', 'pipe', 'pipe'] },
);
let output = '';
child.stdout.on('data', (chunk) => (output += chunk));
child.stderr.on('data', (chunk) => (output += chunk));
const timer = setTimeout(() => {
  console.error('Timed out after 120s; closing VS Code.');
  child.kill('SIGKILL');
}, 120_000);

child.on('close', (exitCode) => {
  clearTimeout(timer);
  const report = existsSync(results) ? JSON.parse(readFileSync(results, 'utf8')) : null;
  for (const name of report?.passed ?? []) console.log(`✔ ${name}`);
  if (report?.ok && exitCode === 0) {
    console.log(`\n${report.passed.length} integration checks passed in VS Code ${report.vscode}.`);
    rmSync(scratch, { recursive: true, force: true });
    process.exit(0);
  }
  console.error(`\n✖ ${report?.error ?? 'VS Code exited before the suite reported a result.'}`);
  console.error(`exit code ${exitCode}; files kept in ${scratch}`);
  if (!report) console.error(output.slice(-3000));
  process.exit(1);
});
