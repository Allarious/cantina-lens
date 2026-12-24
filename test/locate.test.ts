import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installDirs, locateClaude, pathDirs, withFolderOnPath } from '../src/claude/locate.ts';
import type { LocateDeps } from '../src/claude/locate.ts';

/** A machine that has exactly these executable files. */
function machine(files: string[], over: Partial<LocateDeps> = {}): LocateDeps {
  const set = new Set(files);
  return {
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    home: '/Users/sam',
    platform: 'darwin',
    isExecutable: (path) => set.has(path),
    list: (dir) => [...new Set(files.filter((file) => file.startsWith(`${dir}/`)).map((file) => file.slice(dir.length + 1).split('/')[0]!))],
    ...over,
  };
}

test('a path in the setting is taken as written, with ~ opened up', () => {
  const deps = machine([]);
  assert.deepEqual(locateClaude('/opt/tools/claude', deps), { command: '/opt/tools/claude', found: true });
  assert.deepEqual(locateClaude('  ~/bin/claude ', deps), { command: '/Users/sam/bin/claude', found: true });
  assert.deepEqual(locateClaude('./claude', deps), { command: './claude', found: true });
});

test('started from the Dock: not on the PATH, found where the installer puts it', () => {
  const deps = machine(['/Users/sam/.local/bin/claude']);
  assert.deepEqual(locateClaude('claude', deps), { command: '/Users/sam/.local/bin/claude', found: true });
  // An empty setting means the default name.
  assert.equal(locateClaude('', deps).command, '/Users/sam/.local/bin/claude');
});

test('the PATH wins over the install folders, and they are tried in a fixed order', () => {
  const both = machine(['/usr/bin/claude', '/Users/sam/.local/bin/claude']);
  assert.equal(locateClaude('claude', both).command, '/usr/bin/claude');
  const two = machine(['/opt/homebrew/bin/claude', '/Users/sam/.claude/local/claude']);
  assert.equal(locateClaude('claude', two).command, '/Users/sam/.claude/local/claude');
  assert.equal(installDirs(two)[0], '/Users/sam/.local/bin');
});

test('relative and empty PATH entries are never searched', () => {
  // Such an entry means the working directory, which is the repository under review.
  const deps = machine(['claude', './claude', 'bin/claude', '/claude'], { env: { PATH: ':.:bin:/usr/bin' } });
  assert.deepEqual(pathDirs(deps), ['/usr/bin']);
  assert.deepEqual(locateClaude('claude', deps), { command: 'claude', found: false });
});

test('under nvm the newest Node version is tried first', () => {
  const deps = machine(['/Users/sam/.nvm/versions/node/v9.11.2/bin/claude', '/Users/sam/.nvm/versions/node/v22.3.0/bin/claude']);
  assert.equal(locateClaude('claude', deps).command, '/Users/sam/.nvm/versions/node/v22.3.0/bin/claude');
});

test('on Windows the installer folder and claude.exe are found', () => {
  const deps = machine(['C:\\Users\\sam\\.local\\bin\\claude.exe'], {
    env: { Path: 'C:\\Windows;C:\\Windows\\System32' },
    home: 'C:\\Users\\sam',
    platform: 'win32',
  });
  assert.deepEqual(pathDirs(deps), ['C:\\Windows', 'C:\\Windows\\System32']);
  assert.deepEqual(locateClaude('claude', deps), { command: 'C:\\Users\\sam\\.local\\bin\\claude.exe', found: true });
});

test("the CLI's own folder is put on its PATH, once", () => {
  const env = { PATH: '/usr/bin:/bin', OTHER: 'kept' };
  assert.deepEqual(withFolderOnPath(env, '/Users/sam/.local/bin/claude', 'darwin'), { PATH: '/Users/sam/.local/bin:/usr/bin:/bin', OTHER: 'kept' });
  assert.equal(withFolderOnPath(env, '/usr/bin/claude', 'darwin'), env);
  assert.equal(withFolderOnPath(env, './claude', 'darwin'), env);
  assert.deepEqual(withFolderOnPath({}, '/opt/claude', 'darwin'), { PATH: '/opt' });
  // Windows spells the variable "Path": a second "PATH" beside it would be a coin toss.
  assert.deepEqual(withFolderOnPath({ Path: 'C:\\Windows' }, 'C:\\Tools\\claude.exe', 'win32'), { Path: 'C:\\Tools;C:\\Windows' });
});
