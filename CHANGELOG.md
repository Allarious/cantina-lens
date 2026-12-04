# Changelog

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
