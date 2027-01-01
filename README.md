# Cantina Lens

A VS Code extension for audits: Cantina findings shown on the code they affect, and a side chat
with Claude about the code you select.

## What it does

- **Findings panel.** A "Cantina Lens" icon in the activity bar lists the repository's findings by
  severity. Clicking a finding opens the file at the affected lines. Rest the pointer on a
  finding to read who reported it, its labels and the start of its description without opening
  anything.
- **Highlights.** The affected lines are tinted by severity in the editor, with the finding on
  hover. Toggle them with the eye button in the panel, the status bar item, or
  "Cantina Lens: Toggle Finding Highlights". The choice is remembered for each workspace, so
  highlights you hid stay hidden when the window is reloaded or reopened.
- **Next and previous finding.** "Go to Next Finding in File" (`⌃⌥]`, or `Alt+F11` on Windows
  and Linux) moves the cursor to the next finding below it in the open file, and "Go to Previous
  Finding in File" (`⌃⌥[`, or `Shift+Alt+F11`) to the one above, much as F8 steps through
  problems. Both wrap round at the end of the file, and the status bar says "finding 2 of 4".
  They work with the highlights hidden too.
- **Findings in this file.** The status bar item shows the number of findings loaded and, when
  the file in front has some, how many of them are in it: "Cantina 12 · 2 in file". A finding
  reported at several places in the file counts once.
- **Hide closed findings.** "Hide Rejected, Duplicate, Spam and Withdrawn Findings" (in the
  panel's `…` menu, or the command palette) takes those findings out of the list and the
  highlights, so only the ones still in play remain. The panel's title says how many are hidden
  ("3 closed hidden"); the matching "Show …" command brings them back. The choice is remembered
  for each workspace.
- **Group by file.** "Group Findings by File" (same menu) lists the findings under the file they
  point at instead of under their severity: files sorted by path, each file's findings in the
  order they come in the code, with a dot in the colour of the severity. A finding that touches
  two files is listed under both, and clicking it opens its place in the file it is listed
  under. "Group Findings by Severity" switches back. The choice is remembered for each workspace.
- **Group by status.** "Group Findings by Status" (same menu) lists the findings under their
  status instead: New, In review, Disputed, Confirmed, Acknowledged and Fixed in that order,
  then any other status, then rejected, duplicate, spam and withdrawn. Within a status the most
  severe findings come first, each with a dot in the colour of its severity and the severity
  written next to it. The menu always offers the two groupings the panel is not in.
- **Filter the list.** The funnel at the top of the panel ("Filter Findings…" in the command
  palette) narrows the list to the findings that contain every word you type, in any order and
  any case, in their title, number, reporter, labels, file path, severity or status. The
  description is not searched. The panel's title shows the filter and the count ("filter
  "oracle": 2 of 14"); "Clear Findings Filter", next to the funnel, shows everything again.
  Only the list is narrowed: highlights and the status bar still cover every finding. The filter
  lasts until the window is reloaded.
- **Copy a finding.** Right-click a finding in the panel → "Copy Finding as Markdown" to put its
  title, severity, status, reporter, labels, code locations and description on the clipboard,
  ready to paste into notes or a report draft. "Copy Finding Location" on the same menu copies
  where the finding points, as `path:line` or `path:start-end` relative to the repository, one
  place per line; on one of a finding's places it copies that place alone. The clipboard is only
  written, never read.
- **Side chat.** Select code, then right-click → "Discuss Selection with Claude" (`⌥⌘L`). A chat
  opens beside the editor with the selection attached, together with any findings that touch
  those lines. Findings can also be sent to the chat from the panel or from a highlight's hover.
  Closing the chat does not lose the conversation: open it again in the same window and it is
  back as you left it, until you press "New chat" or reload the window.
  "Open Side Chat" (`⌥⌘'`) brings the chat up from anywhere, with or without a selection.
- **Links to code.** When a reply points at code, click the reference to open the file with
  those lines selected. A link shows the file name and the lines (`Vault.sol:18-23`), however long
  the path is; hover for the whole path. Folders appear only when a reply refers to two files with
  the same name. The chips for attached code and the "Read …" lines under a reply are links too.
  When exactly one file is attached to the conversation, "line 20" or "lines 18-23" with no file
  name links to that file as well; with more than one file, or when the reply names another file,
  it stays text, because the chat would have to guess.
- **Tutor mode.** Select code, then right-click → "Teach Me This Code (Socratic Tutor)" (`⌥⌘;`).
  Instead of explaining the code, Claude teaches it by asking you questions. See
  [Tutor mode](#tutor-mode).
- **Keyboard shortcuts.** The three chat shortcuts sit on neighbouring keys of a US keyboard:
  `⌥⌘L` discusses the selection, `⌥⌘;` teaches it, `⌥⌘'` opens the side chat. On Windows and
  Linux they are `Ctrl+Alt+L`, `Ctrl+Alt+;` and `Ctrl+Alt+'`. Change any of them under
  Keyboard Shortcuts (search for "Cantina Lens").
  Inside the chat, `Enter` sends and `Shift+Enter` starts a new line; `Esc` stops the reply
  Claude is writing; `↑` in an empty input box brings back your last message for editing.

Highlights follow the code. Cantina reports line numbers plus the code it saw there; if your
checkout is at a different commit the extension looks for that code and highlights it where it is
now. A dashed grey marker means the reported code is no longer in the file.

## Install

```bash
npm install
npm run package
code --install-extension cantina-lens.vsix
```

`npm run package` builds `cantina-lens.vsix`, a single file that holds the whole extension.
Anyone can install that file the same way, or from VS Code's Extensions panel with
"Install from VSIX…". In Cursor, use `cursor --install-extension`. Reload open windows afterwards.
To update, pull, then run the last two commands again. [CHANGELOG.md](CHANGELOG.md) lists what changed.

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
  than 100 findings take one copy per page. Run it again to refresh: once findings are imported it
  remembers the repository and goes straight to the browser. To switch to another repository, run
  "Cantina Lens: Import Findings from Another Repository…" (also in the panel's `…` menu).
  The panel's title says how old the import is ("imported 3 days ago"), and the status bar item's
  tooltip gives the date and time, so stale findings are easy to spot.
- **A file**: `.cantina/findings.json` in the workspace, in the shape the Cantina API returns
  (`{ "findings": [...] }`, or a bare array). The browser import writes this file. A file you
  write or merge by hand is read forgivingly: a finding that appears twice (same `id`) is listed
  once, an `id` may be a number, and line numbers may be in quotes.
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

The header of the chat names the model that is answering, next to "Side chat". It is the name
the CLI reports when it begins a reply, so it appears with the first reply of a conversation and
not before. To use another model, set `cantinaLens.claudeModel`; the label follows from the next
reply on.

A reply is drawn as inert text: web links and images in it are not loaded or followed. The
one thing that can be clicked is a reference to a file, and it only ever opens a file that is
inside the folder you have open.

Under every finished reply is a **Copy** button that copies the reply as Markdown. A code block
in a reply shows its own **Copy** when you point at it, which copies the code alone. The
clipboard is only written, and only when you click.

**Copy chat** in the header copies the whole conversation as Markdown, for your notes or a
report draft: your messages and Claude's replies in order, with what was attached to each
message, the files Claude read and the model that answered. It appears once the chat has a
message. A reply that was stopped, failed or is still being written is marked as such.

A reply that you stopped, or that failed, has a **Send again** button under it. It sends the
same question again with what was attached to it, in the mode it first went out in, and
replaces the failed exchange. Only the last exchange offers it.

If the chat says "Not logged in", run `claude` in a terminal and sign in with `/login`.

The CLI is looked for on your PATH and then where Claude Code installs itself (`~/.local/bin`,
`~/.claude/local`, Homebrew, and the npm, bun, volta, pnpm and nvm folders), because an editor
opened from the Dock does not always get your shell's PATH. If the chat still says "Could not
find the Claude CLI", the error has an **Open Settings** button that opens
`cantinaLens.claudePath`: run `which claude` in a terminal, put that path there, and press
**Send again**.

## Tutor mode

For code you want to understand, not just have explained. Select it and choose
"Teach Me This Code (Socratic Tutor)" from the right-click menu or the command palette, then
press Enter in the chat (or first type what you want to get out of it). The **Tutor** button in
the chat's header switches the mode on and off at any point in a conversation: it applies from
your next message, and the conversation carries over. Each message you sent in tutor mode
carries a small "Tutor" tag, so you can see afterwards which mode a question went out in.

The mode is remembered for each workspace: after a window reload or a restart, a new chat opens
in the mode you last used there, with the Tutor button already on if that was tutor mode. Only
the mode is kept. No part of a conversation is written to disk.

A question you ask in tutor mode ("why is this only unsafe when a hook is set?") is taught, not
answered: Claude works out the answer and leads you to it. For a straight answer say
`just tell me`, or switch Tutor off.

In tutor mode Claude:

- splits the code into a handful of subskills (what it is for, the state it touches, who can
  call it, the order of its effects, its edge cases, how it could be misused);
- starts with a few diagnostic questions to see what you already know;
- then asks one question at a time, tied to file and line, and does not hand you the answer:
  a wrong answer gets a narrower question, a right one sometimes gets pushback;
- keeps a skill map with a level from 0 to 5 per subskill, raised only on answers you actually
  gave, and re-tests earlier subskills without warning;
- leads you to a weakness in the code, or to an attached Cantina finding, without stating it first.

While tutor mode is on and a session is under way, the chat's header has a **Show progress**
button: it asks the tutor for the skill map so far, as a message of its own, and leaves whatever
you have attached for your next message where it is.

You can also say `show progress`, `harder`, `easier`, `just tell me` (a direct answer to the current
question only) and `save state` (a block you can paste into a new chat after `resume from:`)
at any time. "Discuss Selection with Claude" adds more code to the session without leaving the mode.

The approach follows Jane Street's
[socratic-tutor](https://github.com/janestreet/agent_skills/blob/master/socratic-tutor/SKILL.md)
agent skill, rewritten for reading code under audit. The same read-only limits apply as in the
ordinary chat.

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| `cantinaLens.source` | `file` | `file` or `api` |
| `cantinaLens.findingsFile` | `.cantina/findings.json` | Relative to the workspace folder |
| `cantinaLens.repositoryId` | | UUID from the repository's Cantina URL |
| `cantinaLens.apiBaseUrl` | `https://cantina.xyz` | User settings only |
| `cantinaLens.claudePath` | `claude` | A full path or a name. User settings only |
| `cantinaLens.claudeModel` | | For example `sonnet` or `opus` |

`apiBaseUrl` and `claudePath` cannot be set by a workspace, so a repository you open cannot
redirect your API key or choose which program is run.

## Troubleshooting

- **"Could not find the Claude CLI" in the side chat.** Press **Open Settings** under the error,
  run `which claude` in a terminal and put the path it prints in `cantinaLens.claudePath`, then
  press **Send again**. If `which claude` prints nothing, install Claude Code first. "Could not
  start the Claude CLI" means the path points at something that cannot be run: check it the
  same way.
- **"Not logged in" in the side chat.** Run `claude` in a terminal and sign in with `/login`.
- **The panel shows no findings.** Findings are read from `.cantina/findings.json` in the folder
  you have open, so open the repository's root folder, not a subfolder or a single file. If
  nothing was imported yet, run "Cantina Lens: Import Findings from Browser". If the panel's
  title says findings are hidden ("3 closed hidden") or a filter is set, run the matching
  "Show …" command or "Clear Findings Filter".
- **"… is not valid JSON" or "… is empty".** The findings file could not be read, and the
  findings loaded before stay in the panel. Fix the file at the place the message names, or run
  "Cantina Lens: Import Findings from Browser" to write it again.
- **Findings are listed but no line is tinted.** Highlights may be switched off for this
  workspace: run "Cantina Lens: Toggle Finding Highlights", or click the Cantina item in the
  status bar. A dashed grey marker instead of a tint means the reported code is no longer in
  the file.

## Development

```bash
npm run check             # type-check, unit tests, build
npm run test:integration  # drives the extension inside your installed VS Code
npm run package           # builds the .vsix
```

The integration run opens a VS Code window for a few seconds, three times: once for the suite,
then twice more to check what is remembered after a restart (VS Code keeps no storage during a
test run, so that check uses two ordinary launches and the helper in `test/integration/restart`).
It uses a throwaway profile and a stand-in for the Claude CLI, so it needs no account.

Layout: `src/findings` (parsing, locating, panel, highlights), `src/claude` (CLI runner, prompt,
chat panel), `src/webview` (the chat's UI), `src/shared` (Markdown and code references, used by
both sides), `test/fixtures/workspace` (the sample).
