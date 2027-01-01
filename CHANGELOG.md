# Changelog

## 0.1.30 (2027-01-01)

- A findings file written or merged by hand loads more forgivingly. A finding that appears twice
  in the file (same `id`) is listed once instead of twice, an `id` written as a number and line
  numbers written in quotes are accepted, and a title with line breaks or runs of spaces is
  shown on one tidy line.
- When the findings file is empty or not valid JSON, the message names the file and says what
  to do, instead of JSON's own "Unexpected end of JSON input". As before, the findings already
  loaded stay in the panel.

## 0.1.29 (2026-12-31)

- **Copy Finding Location** on a finding's right-click menu in the panel copies where the
  finding points, as `path:line` or `path:start-end` relative to the repository: ready for a
  terminal, a search box or a note. A finding with several places copies one per line.
- The same entry on one of the places listed under a finding copies that place alone, and on a
  finding listed under a file (when the panel is grouped by file) its places in that file.

## 0.1.28 (2026-12-30)

- Keyboard in the side chat: **Esc** stops the reply Claude is writing, like the Stop button,
  wherever the focus is in the chat.
- **↑** in an empty input box brings back the last message you sent, so you can reword it and
  send it again. It never replaces text you have typed: once the box holds anything, the arrow
  moves the cursor as usual.

## 0.1.27 (2026-12-29)

- The findings panel has a third grouping: **Group Findings by Status** (the panel's `…` menu,
  or the command palette) lists the findings under New, In review, Confirmed, Fixed and so on,
  in the order a finding moves through a review, with rejected, duplicate, spam and withdrawn
  last. Within a status the most severe findings come first, each with a dot in the colour of
  its severity and the severity written next to it.
- The menu now offers the two groupings the panel is not in. The choice is remembered for each
  workspace, like before.

## 0.1.26 (2026-12-28)

- The side chat's header has a **Copy chat** button. It copies the whole conversation to the
  clipboard as Markdown: your messages and Claude's replies in order, what was attached to each
  message, the files Claude read, and the model that answered. Paste it into your notes or a
  report draft.
- The button appears once the chat has a message. A reply that was stopped, failed or is still
  being written is marked as such in the copy.

## 0.1.25 (2026-12-27)

- The side chat remembers its mode for each workspace. If you last used tutor mode in a
  repository, a new chat there opens in tutor mode after a window reload or a restart, with the
  **Tutor** button already on; the same goes for the ordinary mode. Before, every reload put the
  chat back in the ordinary mode.
- Only the mode is stored. Conversations still live in memory only and never reach the disk.

## 0.1.24 (2026-12-26)

- When the side chat cannot find or start the Claude CLI, the error now has an **Open Settings**
  button next to **Send again**. It opens the `cantinaLens.claudePath` setting, where the path
  that `which claude` prints goes. A reply that failed for another reason does not show it.
- The README has a Troubleshooting section: the CLI is not found, the chat is not signed in, the
  panel shows no findings, and findings are listed but no line is tinted.

## 0.1.23 (2026-12-25)

- The side chat says which Claude model is answering: a small label next to "Side chat" in the
  panel's header, such as `claude-opus-4-6`. It is the name the Claude CLI itself reports when
  it begins a reply, so it is right whether `cantinaLens.claudeModel` is empty, an alias like
  `opus`, or a full name.
- Before the first reply of a conversation the header names no model, and a turn that fails
  before any answer (the CLI signed out, for example) names none either. "New chat" clears the
  label; closing and reopening the chat keeps it.

## 0.1.22 (2026-12-24)

- Fixed: the side chat could answer "Could not find the Claude CLI" although `claude` works in
  your terminal. An editor opened from the Dock does not always get your shell's PATH. The chat
  now also looks where Claude Code installs itself: `~/.local/bin`, `~/.claude/local`, Homebrew,
  and the npm, bun, volta, pnpm and nvm folders. No setting is needed.
- `cantinaLens.claudePath` accepts `~`, as in `~/tools/claude`.
- The name is settled to a full path before anything runs, and PATH entries that are not full
  paths are skipped, so a file named `claude` inside the repository under review is never run.

## 0.1.21 (2026-12-24)

- New keyboard shortcuts: "Teach Me This Code" is `⌥⌘;` and "Open Side Chat" is `⌥⌘'`
  (`Ctrl+Alt+;` and `Ctrl+Alt+'` on Windows and Linux). With "Discuss Selection" on `⌥⌘L`, the
  three sit on neighbouring keys. Teaching needs the cursor in an editor; the chat opens from
  anywhere.
- Neither key is used by VS Code itself, and the test run now checks every shortcut of the
  extension against VS Code's defaults.

## 0.1.20 (2026-12-23)

- Closing the side chat no longer loses the conversation. Open it again in the same window
  ("Open Side Chat", or discuss a selection or a finding) and the messages are back, together
  with what was attached for your next message and the mode the chat was in. The next message
  continues the same Claude session.
- A reply that was still being written when the panel was closed comes back as a stopped reply,
  with "Send again" under it. "New chat" still starts from nothing, and the conversation is
  kept in memory only: reloading the window clears it.

## 0.1.19 (2026-12-22)

- New: while tutor mode is on and a tutoring session is under way, the side chat's header has a
  "Show progress" button. One click asks the tutor for your skill map so far, with a level for
  each subskill, so you need not remember the words to type.
- The request goes out as a tutor-mode message of its own: code or findings you have attached
  for your next message stay in the input box. The button is hidden in the ordinary mode and
  in a chat where nothing was taught yet, and greyed out while Claude is answering.

## 0.1.18 (2026-12-21)

- In the side chat, "line 20" or "lines 18-23" in a reply is now a link even when Claude leaves
  out the file, as long as the conversation has exactly one file attached: click it to open that
  file with those lines selected. The tooltip shows the file it goes to.
- Nothing is guessed: when more than one file is attached, or the reply itself names another
  file, such a line stays plain text.

## 0.1.17 (2026-12-20)

- New: filter the findings panel by text. Click the funnel at the top of the panel (or run
  "Filter Findings…") and type a few words: only the findings that contain every word in their
  title, number, reporter, labels, file path, severity or status stay in the list. The panel's
  title shows the filter and how many findings match ("filter "oracle": 2 of 14"), and a
  "Clear Findings Filter" button appears next to the funnel while a filter is on.
- The filter narrows the list only: highlights in the code and the status bar count are
  unchanged, and "Show Finding in List" on a finding the filter hides clears the filter.

## 0.1.16 (2026-12-18)

- New: in the side chat, a reply that you stopped or that failed now has a "Send again" button
  under it. It sends the same question again, with the code and findings that were attached to
  it and in the mode it first went out in, and replaces the failed exchange instead of adding a
  second copy. Handy after signing the Claude CLI back in, or after pressing Stop too early.

## 0.1.15 (2026-12-17)

- New: in the side chat, every finished reply has a "Copy" button under it that copies the
  reply as Markdown, and every code block in a reply shows its own "Copy" when you point at
  it, which copies the code alone. Handy for moving an explanation or a snippet into your notes.

## 0.1.14 (2026-12-16)

- In the side chat, every message you sent in tutor mode now carries a small "Tutor" tag. The
  Tutor button only shows the mode of your next message; the tag shows the mode a question
  actually went out in, also after you switch the mode mid-conversation.

## 0.1.13 (2026-12-15)

- New: list the findings by file instead of by severity. Choose "Group Findings by File" in the
  panel's `…` menu or the command palette: each file shows its findings in the order they come
  in the code, with a dot in the colour of the severity, and a finding that touches two files is
  listed under both. "Group Findings by Severity" switches back, and the choice is remembered
  for each workspace.

## 0.1.12 (2026-12-14)

- New: right-click a finding in the panel and choose "Copy Finding as Markdown" to copy its
  title, severity, status, reporter, labels, code locations and description, ready to paste
  into notes or a report draft. The link to the finding on Cantina is included when the
  repository is known.

## 0.1.11 (2026-12-11)

- The status bar item says how many findings are in the file you are reading, next to the
  total: "Cantina 12 · 2 in file". It follows the editor in front and the code as you edit it,
  and a file with no findings shows the total alone.

## 0.1.10 (2026-12-10)

- Rest the pointer on a finding in the panel to see who reported it, its labels and the start
  of its description, as well as its severity, status and code locations. Handy for deciding
  which finding to open. The text is shown as plain text, never as links or formatting.

## 0.1.9 (2026-12-09)

- New: step through the findings in the open file with "Go to Next Finding in File" (`⌃⌥]`, or
  `Alt+F11` on Windows and Linux) and "Go to Previous Finding in File" (`⌃⌥[`, or
  `Shift+Alt+F11`). They wrap round at the end of the file, and the status bar says which
  finding of how many you are on.

## 0.1.8 (2026-12-08)

- New: hide findings that are rejected, duplicate, spam or withdrawn, from the panel's `…` menu
  or the command palette. They disappear from the list and from the highlights, the panel says
  how many are hidden, and the choice is remembered for each workspace.

## 0.1.7 (2026-12-07)

- Fixed: switching Tutor on in the middle of a conversation had no effect, and Claude went on
  answering directly. The mode now goes out with every message, so the switch works at any
  point, in both directions.
- In tutor mode a direct question ("why is this only unsafe when ...?") is taught with
  questions, not answered. Say `just tell me` for a straight answer, or switch Tutor off.
- Ask "which mode is this?" and Claude tells you.

## 0.1.6 (2026-12-07)

- The Findings panel says how long ago the findings were imported, for example
  ".cantina/findings.json · imported 3 days ago", and the status bar item's tooltip gives the
  exact date and time. Stale findings are easy to spot before you trust them.

## 0.1.5 (2026-12-06)

- Hiding or showing the highlights is remembered for each workspace: highlights you hid stay
  hidden when the window is reloaded or reopened.

## 0.1.4 (2026-12-05)

- "Import Findings from Browser" no longer asks which repository when the loaded findings came
  from an earlier import: it goes straight to the browser to refresh them.
- New command "Import Findings from Another Repository…" (also in the panel's `…` menu) for
  switching to a different repository.

## 0.1.3 (2026-12-04)

- Links to code are short: `BridgeHookDecoder.sol:177` in place of the whole path, which is
  in the link's tooltip. Folders are shown only to tell apart two files with the same name.
  The same goes for the chips for attached code and the "Read …" lines.

## 0.1.2 (2026-12-04)

- Links to code in the side chat: a reference such as `src/Vault.sol:18-23` in a reply opens
  the file with those lines selected. It works however Claude writes it (as text, in backticks,
  or as a Markdown link), and a link whose text repeats its target is shown once.
- The chips for attached code and the "Read …" lines under a reply open their files too.

## 0.1.1 (2026-12-04)

- Tutor mode: "Teach Me This Code (Socratic Tutor)" on the selection, and a Tutor switch in the
  side chat. Claude teaches the code by asking questions, one at a time, and tracks what you
  have shown you understand. Based on the approach of Jane Street's socratic-tutor agent skill.
- `npm run package` now writes `cantina-lens.vsix`, so the install command stays the same
  from one version to the next.

## 0.1.0 (2026-12-03)

- Findings panel grouped by severity, with highlights on the affected lines that follow the
  code when it has moved.
- Side chat with Claude on selected code and on findings, through the Claude Code CLI with
  read-only tools.
- Findings from a file, from the Cantina API with a key, or imported through the browser.
