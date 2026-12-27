# @anorebel/pi-ano-ui

## 0.20.0

### Minor Changes

- d457d64: A message you send no longer waits for a long command: the running `bash` command goes on as a background job (also after 2 minutes, or on Ctrl+B) and waits end, with nothing stopped. Name sessions with `/rename` and let open Pi sessions message each other with `/tell`, `/sessions` and the `sessions` tool. Clear finished jobs, sub-agents, todos and diagnostics from the sidebar and the status line; finished jobs and runs also leave by themselves after 30 minutes. A sub-agent's live card shows once. The settings hub manages pi-lens when it is installed.

### Patch Changes

- Updated dependencies [d457d64]
  - @anorebel/pi-ano-shared@0.20.0

## 0.19.2

### Patch Changes

- @anorebel/pi-ano-shared@0.19.2

## 0.19.1

### Patch Changes

- @anorebel/pi-ano-shared@0.19.1

## 0.19.0

### Patch Changes

- Updated dependencies [fda23dc]
  - @anorebel/pi-ano-shared@0.19.0

## 0.18.1

### Patch Changes

- 8c7e026: Automode's gate checks a leading `@` in file paths both literally (Pi 1.11) and stripped (Pi 1.10), keeping the stricter decision, so a planted `@name` symlink can't route a write past it. Diff cards snapshot the path as Pi 1.11 writes it. Docs: tested on Pi-Bolt 1.7.0 (Pi 1.11).
- @anorebel/pi-ano-shared@0.18.1

## 0.18.0

### Minor Changes

- 9178f66: Merge fifteen packages into seven. `@anorebel/pi-ano-ui` now also holds the settings hub, the
  TODOS/SUBAGENTS/DIAGNOSTICS panel sources, the clipboard preview, the prompt stash and diff review;
  `@anorebel/pi-ano-automode` holds ask; `@anorebel/pi-ano-misc` holds the pringled helpers and memory.
  Commands, keys, settings tabs, config files and session data are unchanged, and each extension can
  still be switched off on its own with a filter in `settings.json`.
  
  `pi-ano migrate` and `pi-ano install` replace entries for the retired packages
  (`@anorebel/pi-ano-settings`, `-panels`, `-clipboard`, `-prompt-stash`, `-diff-review`, `-ask`,
  `-pringled`, `-memory`), and add automode before ui so the permission gate runs first. The settings
  owner API is `registerOwner` in `@anorebel/pi-ano-shared` (it was `@anorebel/pi-ano-settings/owners`).
  Pi-Bolt now compiles the pringled helpers too: misc no longer declares pi-feedback as a peer.

### Patch Changes

- Updated dependencies [9178f66]
  - @anorebel/pi-ano-shared@0.18.0

## 0.17.0

### Patch Changes

- 3ee055d: Pi 1.11 support: text selection, hover and click mapping in the input, and wheel scrolling of a long prompt read the editor's wrapped rows through Pi 1.11's `getVisualLayout` (Pi 1.10 and earlier keep `buildVisualLineMap`). Without this, on Pi 1.11 a mouse drag in the input, Shift+arrows continuing a drag, the selection highlight and image-token hover did nothing.
- @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Minor Changes

- 97f7497: Text selection in the input, on by default (`textSelection`, "Text selection" under Composer). Shift+arrows select by character, Ctrl/Alt+Shift by word, Shift+Home/End to the line edge, Shift+↑/↓ by line; in fullscreen a drag inside the input selects too. Backspace or Delete removes exactly the selection, typing or pasting replaces it, Ctrl+C copies it, and Pi's undo brings it back. A selection whose text changed underneath is dropped, never acted on. `composerSelection` keeps only Ctrl+A select-all, Ctrl+C prompt copy and the `[paste #N]` click. pi-ano-misc's Shift+↓ opens the jobs dock only from an empty input; with text, Shift+↓ extends the selection.

### Patch Changes

- @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- a231eaa: Docs: new screenshots for `/btw`, `/goal`, live sub-agent cards and the roster, a Fusion council, and the jobs dock; refreshed screenshots with the slate sidebar and compact footer. The settings README now credits the Jobs tab to pi-ano-misc instead of pi-background-tasks.
- @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Minor Changes

- 3904ead: Background shell jobs in pi-ano-misc, replacing `pi-background-tasks`' process side: one `background` tool (`run`, `logs`, `status`, `wait`, `kill`; ~290 tokens) whose jobs run detached in their own process group, keep going after Pi quits, and wake the agent with the exit code, duration and output tail when they end. A later session in the project adopts them and delivers an orphaned wake-up once. `/jobs` and Shift+↓ open a dock (live output, stop with confirmation, stop all, rerun, copy the log path); a `bg 1 running · 2 done` segment shows in pi-ano-ui's status line (click opens the dock) or Pi's footer, a JOBS sidebar panel lists them, and the hub's Jobs tab lists them with persistence, log cap, retention, footer and shortcut settings (`jobs.json`). The Jobs tab's pi-background-tasks rows now appear only when that package answers.

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-shared@0.15.0

## 0.14.0

### Minor Changes

- 50ae6a9: Compact footer (on by default): Pi's folder line joins its stats row when both fit; Appearance → Composer → Compact footer turns it off.

### Patch Changes

- c908439: Down/Left reach the sub-agent list when another extension (pi-queue-steer-factory, say) owns the editor. On Pi-Bolt the fullscreen sidebar no longer draws a second, full-height copy over the input and footer.
- @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- @anorebel/pi-ano-shared@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-shared@0.13.0

## 0.12.0

### Minor Changes

- 8198580: The TODOS panel shows progress (`2/5`), hides completed rows first when the list is longer than the panel (`+3 more (2 completed, 1 pending)`), and clears finished tasks at run boundaries: an all-done list as the run ends, leftover completed rows at your next prompt, consistently after `/reload`, resume and compaction. New stale todo reminder (on, Settings → UI → Todos): when rpiv-todo tasks stay open with no `todo` call for 3 turns, the next model request ends with a short list of them (~40 tokens plus ~10 per task, only while stale, never saved).

### Patch Changes

- 64c8a6c: Expanded sidebar panels no longer repeat their header summary in the body (Activity, Context, Workspace, Usage, Files when clean), and a summary too long for the header wraps instead of being cut off.
- Updated dependencies [845bed6]
  - @anorebel/pi-ano-shared@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-shared@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-shared@0.11.0

## 0.10.1

### Patch Changes

- 98605cd: With the `system` palette, diff cards take Pi's own theme colors (on Pi's `system` theme, the terminal's colors) and follow the terminal's light/dark, instead of guessing from the theme name.
- @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Minor Changes

- 1fc2d17: The sidebar drops the box around each panel. Each panel is now a header row (`▸`/`▾`, the title, and its summary on the right when it fits), with its lines indented under it and a blank row before the next panel. One thin rail runs down the inner edge, next to the transcript, the full height of the column; it is still the drag handle for resizing. The keyboard cursor is a `›` beside the rail, and the focus hint sits on a row under the panels. Clicks, the wheel, keyboard focus, the inspector, drag-to-resize and widget mode work as before. To keep the old frames, set `sidebarStyle: "boxed"` in `ui.json` or pick Appearance → Panel style → Boxed.

### Patch Changes

- @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0

## 0.8.0

### Minor Changes

- 2aabed0: `/diff` can use your own diff tools, both optional and off by default (Settings → Appearance → Git diff, or `pi-ano/diff.json`; changes apply at once). A **formatter** (delta, diff-so-fancy or a custom command, `{width}` = pane width) colours each file's diff in the overlay; only SGR colours from its output are shown, and any failure falls back to the built-in diff with a one-line note. A **viewer app** (lazygit, `hunk diff`, `tig status`, gitui or custom) takes over the terminal in the repository root from `/diff`, the `[Git diff]` button or `o` in the overlay, the way Pi runs its external editor; `/diff --builtin` always opens the overlay. Shared gains `splitCommand` (moved from memory, which re-exports it) and `GIT_CHANGED_EVENT`, which the UI's FILES panel listens to after a viewer app exits. The settings README notes the new Appearance group.

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-shared@0.7.0

## 0.6.2

### Patch Changes

- 5bd4092: Widget mode (`pane: "widget"`) no longer cuts panels off: when they are taller than the widget's third of the screen, the mouse wheel scrolls them and the last row says how much is hidden ("↓ 11 more · wheel to scroll"). Clicks still land on the panel row under the pointer after scrolling.
- @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- 4856a70: Fixes for Pi 1.10 and local installs. A click or drag on transcript text no longer lands on the sidebar row beside it, so text selection works again, and the mouse wheel no longer lays out the whole transcript on every step: the sidebar split now uses the host's own container mouse handler, so Pi hit-tests by column. The working row names a tool call while the model streams it ("Calling codemode") instead of staying on "Working". Sidebar focus moves to `ctrl+alt+f` (plannotator uses `ctrl+alt+p`). `/settings-hub` recognises the host's editor even when pi-ano resolves its own pi-tui copy. Development and tests now run against Pi 1.10.
- @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Minor Changes

- 2c144e6: Drag the sidebar's inner border with the mouse (fullscreen Pi) to resize it. The transcript reflows live while you drag and the new width (15–40%, keeping the transcript at least 32 columns) is saved to `ui.json` on release; a drag under `wide` mode or the `slate` preset switches to `full` / `quiet`, which honour the width. The fullscreen sidebar is no longer capped at 40 columns, so `wide` and large widths reach their full percentage on wide terminals.
- 25c5687: FILES sidebar panel: the working tree's git status (modified, added, deleted, renamed, untracked) with +/- line counts against HEAD, refreshed in the background after edit/write/bash calls and when the agent settles. Click a file for its status in the inspector. Hidden outside a git repo; `filesPanel` in ui.json or the Appearance tab turns it off.
- 677806c: Folded thinking runs timed live in this session now read `Thought for 12s` (and `Thinking…` while the run streams), on Pi 1.8 and Pi-Bolt 1.4. Restored sessions, and any host where the render hook can't apply, keep `Thought`.

### Patch Changes

- @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Minor Changes

- 52f22ea: Sidebar panels respond to the mouse and keyboard. In fullscreen Pi, clicking a panel header expands or collapses it, clicking a line opens it in an inspector with its full text, and the wheel scrolls a panel whose lines don't fit. `ctrl+alt+p` (or `/ui focus`) focuses the sidebar: ↑↓ move through headers and lines, Enter toggles a header or opens a line, `i`/→ opens the inspector (on a header: the whole panel), ← collapses, Esc or any other key returns to the editor. The last panel's border shows the key.
- 00eba7e: Ports more of pi-slate's input side. Layout presets (`layout`: workbench, quiet, slate) adjust the existing mode and sidebar width: quiet drops the sidebar below 100 columns or 30 rows, slate adds pi-slate's 20% rail of 28 to 40 columns. An image shelf above the composer shows the `[image-N]` under the caret with `[open]` and `[copy]` and the picture on Kitty/iTerm2 terminals (`imageShelf`, on); pointing at a token can peek it too (`imageHover`, off); a click never leaves the caret inside a token. A framed composer (`composer`: off, comfortable, compact) and prompt selection (`composerSelection`: Ctrl+A, Ctrl+C copy, click to expand `[paste #N]`) decorate whichever editor is mounted instead of replacing it; both are off by default. All are in the Appearance tab. Display and input only: nothing sent to the model changes.
- 85ab7f9: Themes: the UI package now ships 63 Pi themes (Catppuccin in every flavor and accent, Tokyo Night, Black Metal; adapted from pi-slate) and a live theme browser, `/ui theme`, also reachable from Settings → Appearance. A kept theme sets Pi's theme and the sidebar palette together. The new `appearance` setting (`/ui appearance auto|light|dark`) follows the terminal's light/dark appearance by default: it saves a light/dark pair in Pi's own `theme` setting, so Pi switches with the terminal, and pi-ano switches the theme during the session too. Works on Pi 1.8 and Pi-Bolt 1.4.
- 648feb5: Transcript extras, each with an on/off row in the UI settings (all on by default): folded thinking runs read "Thought" and the working row times a streaming run ("Thinking · 12s"); GitHub alert blockquotes (`> [!NOTE]`, `[!WARNING]`, …) in replies are drawn as colored callouts; a line under each agent run says how long it worked and what its tools did (expand tool output for the full call log); and the files the run changed with edit or write are listed under it. All rendering only: nothing is added to what the model sees.

### Patch Changes

- 7fa3c17: One working indicator: Pi's spinner row above the editor now shows the live activity (thinking, replying, running tools, tokens/sec, MCP call), and the status line above it no longer repeats "Working".
- @anorebel/pi-ano-shared@0.5.0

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
