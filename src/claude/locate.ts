// Finds the Claude CLI. An editor started from the Dock or a launcher does not always get the
// shell's PATH, so a bare name is also looked for in the folders Claude Code installs itself in.
// Nothing here looks inside the workspace: the repository under review never chooses what runs.

import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

export interface LocateDeps {
  env: NodeJS.ProcessEnv;
  home: string;
  platform: NodeJS.Platform;
  /** True for a file the user may execute. */
  isExecutable(path: string): boolean;
  /** The names in a directory, or [] when it cannot be read. */
  list(dir: string): string[];
}

export interface Located {
  /** What to execute. */
  command: string;
  /** False when a bare name is neither on the PATH nor in an install folder. */
  found: boolean;
}

export function hostDeps(env: NodeJS.ProcessEnv = process.env): LocateDeps {
  return {
    env,
    home: env.HOME || env.USERPROFILE || homedir(),
    platform: process.platform,
    isExecutable(path) {
      try {
        accessSync(path, constants.X_OK);
        return statSync(path).isFile();
      } catch {
        return false;
      }
    },
    list(dir) {
      try {
        return readdirSync(dir);
      } catch {
        return [];
      }
    },
  };
}

const pathsFor = (platform: NodeJS.Platform): typeof posix => (platform === 'win32' ? win32 : posix);

function pathKey(env: NodeJS.ProcessEnv): string {
  return Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
}

/** The PATH's absolute folders. A relative or empty entry would mean the repository under review. */
export function pathDirs(deps: Pick<LocateDeps, 'env' | 'platform'>): string[] {
  const p = pathsFor(deps.platform);
  return (deps.env[pathKey(deps.env)] ?? '').split(p.delimiter).filter((dir) => dir !== '' && p.isAbsolute(dir));
}

/** Where Claude Code is installed by its own installer and by the usual package managers. */
export function installDirs(deps: Pick<LocateDeps, 'home' | 'platform' | 'list'>): string[] {
  const p = pathsFor(deps.platform);
  const { home } = deps;
  if (deps.platform === 'win32') return [p.join(home, '.local', 'bin'), p.join(home, '.claude', 'local')];
  const nvm = p.join(home, '.nvm', 'versions', 'node');
  const newestFirst = (a: string, b: string): number => b.localeCompare(a, undefined, { numeric: true });
  return [
    p.join(home, '.local', 'bin'), // the native installer
    p.join(home, '.claude', 'local'), // the older local install
    '/opt/homebrew/bin',
    '/usr/local/bin',
    p.join(home, '.npm-global', 'bin'),
    p.join(home, '.bun', 'bin'),
    p.join(home, '.volta', 'bin'),
    p.join(home, 'Library', 'pnpm'),
    p.join(home, '.local', 'share', 'pnpm'),
    ...deps.list(nvm).sort(newestFirst).map((version) => p.join(nvm, version, 'bin')),
  ];
}

/**
 * Turns the claudePath setting into what to execute. A path is taken as written (with `~`
 * opened up). A bare name is looked for on the PATH first, then in the install folders.
 */
export function locateClaude(setting: string, deps: LocateDeps = hostDeps()): Located {
  const p = pathsFor(deps.platform);
  const name = setting.trim() || 'claude';
  if (name === '~' || name.startsWith('~/') || name.startsWith('~\\')) {
    return { command: p.join(deps.home, name.slice(2)), found: true };
  }
  if (name.includes('/') || (deps.platform === 'win32' && name.includes('\\'))) return { command: name, found: true };

  const files = deps.platform === 'win32' && !/\.[a-z]+$/i.test(name) ? [`${name}.exe`, name] : [name];
  for (const dir of [...pathDirs(deps), ...installDirs(deps)]) {
    for (const file of files) {
      const candidate = p.join(dir, file);
      if (deps.isExecutable(candidate)) return { command: candidate, found: true };
    }
  }
  return { command: name, found: false };
}

/**
 * The environment for the CLI, with its own folder on the PATH. A CLI installed through a package
 * manager is a script that starts `node`, which sits beside it and may not be on the PATH either.
 */
export function withFolderOnPath(
  env: NodeJS.ProcessEnv,
  command: string,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const p = pathsFor(platform);
  if (!p.isAbsolute(command)) return env;
  const dir = p.dirname(command);
  const key = pathKey(env);
  const current = env[key] ?? '';
  if (current.split(p.delimiter).includes(dir)) return env;
  return { ...env, [key]: current === '' ? dir : dir + p.delimiter + current };
}
