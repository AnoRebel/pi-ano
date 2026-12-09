# @anorebel/pi-ano-ui

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-shared@0.4.3

## 0.4.2

### Patch Changes

- dafcee9: MCP tab lists the servers pi-mcp-adapter actually loads (live status, imports such as Claude Code, ~/.agents files, adapter overrides, Pi's `enabled: false`), and global servers are no longer labelled Project. MCP activity recognises calls through the adapter's `mcp` proxy. The `[Git diff]` button moves beside the command hints above the editor when the UI package is loaded, freeing the row below it.
- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-shared@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0

## 0.3.0

### Patch Changes

- 43ad222: The settings hub gets an Enter behaviour for every row. Choices open a searchable picker with descriptions and the current value marked; model rows list the signed-in models grouped by provider; text, number and secret rows get an inline input with validation (secrets masked, never shown); list rows get a multi-select that enables, disables and reorders with keys or the mouse; actions run at once; read-only rows are dimmed, tagged and say where to change them. Owner tabs apply immediately with a `✓` line and Undo; changes that relax a protection ask first through the owner's new `confirm()`. The Models tab edits the session model and thinking level, and saves the default model, default thinking and Ctrl+P models through Pi's settings (probed per method for older hosts). Automode edits the gate, mode (Allow all confirmed, session only), classifier model and threshold; Ask edits placement, the legacy tool and notifications; Search edits provider order, keys, ranking and off-topic models and limits; MCP server rows prepare pi-mcp-adapter's own enable/disable command; Jobs stop actions ask first. The shared `SettingsRow` contract adds kinds (`model`, `text`, `number`, `secret`, `list`, `action`) and fields additively; `saveDialogPlacement` writes one dialog's placement. The picker and inputs are exported from `@anorebel/pi-ano-settings/editors`.
- Updated dependencies [43ad222]
  - @anorebel/pi-ano-shared@0.3.0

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
