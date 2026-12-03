// Bundles the extension host code (Node, CommonJS) and the side chat's webview script (browser).
import { build, context } from 'esbuild';

const watch = process.argv.includes('--watch');
const common = { bundle: true, sourcemap: true, target: 'es2022', logLevel: 'info' };

const targets = [
  {
    ...common,
    entryPoints: ['src/extension.ts'],
    // .cjs because package.json says "type": "module" and VS Code loads this with require().
    outfile: 'dist/extension.cjs',
    platform: 'node',
    format: 'cjs',
    external: ['vscode'],
  },
  {
    ...common,
    entryPoints: ['src/webview/chat.ts'],
    outfile: 'dist/chat.js',
    platform: 'browser',
    format: 'iife',
  },
];

if (watch) {
  for (const target of targets) await (await context(target)).watch();
} else {
  await Promise.all(targets.map((target) => build(target)));
}
