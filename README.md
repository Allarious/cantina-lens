# Cantina Lens

A VS Code extension for audits: Cantina findings shown on the code they affect, and a side chat
with Claude about the code you select.

## What it does

- **Findings panel.** A "Cantina Lens" icon in the activity bar lists the repository's findings by
  severity. Clicking a finding opens the file at the affected lines.
- **Highlights.** The affected lines are tinted by severity in the editor, with the finding on
  hover. Toggle them with the eye button in the panel, the status bar item, or
  "Cantina Lens: Toggle Finding Highlights".
- **Side chat.** Select code, then right-click → "Discuss Selection with Claude" (`⌥⌘L`). A chat
  opens beside the editor with the selection attached, together with any findings that touch
  those lines. Findings can also be sent to the chat from the panel or from a highlight's hover.

Highlights follow the code. Cantina reports line numbers plus the code it saw there; if your
checkout is at a different commit the extension looks for that code and highlights it where it is
now. A dashed grey marker means the reported code is no longer in the file.

## Install

```bash
npm install
npm run package
code --install-extension cantina-lens-0.1.0.vsix
```

`npm run package` builds `cantina-lens-0.1.0.vsix`, a single file that holds the whole extension.
Anyone can install that file the same way, or from VS Code's Extensions panel with
"Install from VSIX…". In Cursor, use `cursor --install-extension`. Reload open windows afterwards.

## Try it on the sample


With the extension installed, open the sample folder: a small contract with five sample findings.

```bash
code test/fixtures/workspace
```

To run from source without installing, press F5 in this folder, or:

```bash
npm run build
code --extensionDevelopmentPath="$PWD" test/fixtures/workspace
```

## Where findings come from

- **Your browser** (no API key needed): run "Cantina Lens: Import Findings from Browser" and paste
  the repository's Cantina URL. The findings page opens in your browser, where you are already
  signed in; copy it (select all, copy) and choose "Import from Clipboard". Repositories with more
  than 100 findings take one copy per page. Run it again to refresh.
- **A file**: `.cantina/findings.json` in the workspace, in the shape the Cantina API returns
  (`{ "findings": [...] }`, or a bare array). The browser import writes this file.
- **The Cantina API with a key**: run "Cantina Lens: Connect to Cantina with an API Key". Keys are
  created in Cantina under Settings → API keys by a Company Manager; researcher accounts do not
  have that page. The key is kept in the system keychain and is only sent to `cantinaLens.apiBaseUrl`.

Findings are confidential. The browser import adds a `.gitignore` inside `.cantina/` so git
does not pick the folder up in the repository you are auditing.

## The side chat and Claude

The chat runs the Claude Code CLI (`claude -p`) that is installed on your machine, signed in the
way you signed it in. Nothing else talks to Anthropic. Each chat is started with:

- read-only tools (`Read`, `Grep`, `Glob`): Claude can read the repository, not change it or run commands;
- `--setting-sources user` and `--strict-mcp-config`: settings, hooks and MCP servers inside the
  repository under review are not loaded.

If the chat says "Not logged in", run `claude` in a terminal and sign in with `/login`.

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| `cantinaLens.source` | `file` | `file` or `api` |
| `cantinaLens.findingsFile` | `.cantina/findings.json` | Relative to the workspace folder |
| `cantinaLens.repositoryId` | | UUID from the repository's Cantina URL |
| `cantinaLens.apiBaseUrl` | `https://cantina.xyz` | User settings only |
| `cantinaLens.claudePath` | `claude` | User settings only |
| `cantinaLens.claudeModel` | | For example `sonnet` or `opus` |

`apiBaseUrl` and `claudePath` cannot be set by a workspace, so a repository you open cannot
redirect your API key or choose which program is run.

## Development

```bash
npm run check             # type-check, unit tests, build
npm run test:integration  # drives the extension inside your installed VS Code
npm run package           # builds the .vsix
```

The integration run opens a VS Code window for a few seconds. It uses a throwaway profile and a
stand-in for the Claude CLI, so it needs no account.

Layout: `src/findings` (parsing, locating, panel, highlights), `src/claude` (CLI runner, prompt,
chat panel), `src/webview` (the chat's UI), `test/fixtures/workspace` (the sample).
