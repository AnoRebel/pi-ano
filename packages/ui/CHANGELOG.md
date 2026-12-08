# @anorebel/pi-ano-ui

## 0.2.0

### Patch Changes

- 920867a: New `@anorebel/pi-ano-subagents`: a lean `subagent` tool adapted from GaganSD's pi-subagents (MIT). One run takes 1–4 tasks in inspect (read-only) or edit mode, each in a fresh in-process Pi session; `/subagents` steers, replies to or stops them. Child sessions load automode's relay carrier and automode itself, so their approvals and `ask_user_question` reach the owning session. It stays inactive (no tool, command or skill) while npm `pi-subagents` is installed.
  
  The SUBAGENTS panel now shows pi-ano-subagents runs (`pi-ano:subagents:runs:v1`) and still reads pi-subagents when that is the provider. `pi-ano install` includes the new package; `pi-ano migrate` replaces `npm:pi-subagents` (with a backup, a warning listing what is not carried over, and `pi-ano revert`). The unwired subagent drill-in client (`createSubagentClient`, `createSubagentView`, `parseFleet`) is removed from `@anorebel/pi-ano-ui`.
- fb1e68c: Rich tool cards from pi-slate with zero added model context (drawn through Pi's
  `registerToolRenderer`; no tool is re-registered): syntax-highlighted diff cards for edit
  and write, grouped consecutive reads, `[image-N]` paste tokens with a sidebar peek, tokens/sec and
  the running MCP server/tool in the status line, each behind an Appearance toggle (on by default).
  Removes the never-mounted surface registry, action registry, old transcript/diff text cards and
  media helpers. Adds `shiki` and `diff` as dependencies.
- @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- 5fffcab: The `/diff` and `/stash` overlays center in the main column beside the pi-ano sidebar instead of covering it. `mainColumn()` in shared reads the sidebar's published geometry for any package. The diff-review header shows `~` for the home directory.
- 5fffcab: TODOS, SUBAGENTS and DIAGNOSTICS start expanded, listing their items under the summary; `/ui panel <name>` expands or collapses any sidebar panel.
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
  - @anorebel/pi-ano-shared@0.1.1
