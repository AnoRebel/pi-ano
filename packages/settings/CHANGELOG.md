# @anorebel/pi-ano-settings

## 0.17.0

### Patch Changes

- Updated dependencies [3ee055d]
  - @anorebel/pi-ano-ui@0.17.0
  - @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [97f7497]
  - @anorebel/pi-ano-ui@0.16.0
  - @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- a231eaa: Docs: new screenshots for `/btw`, `/goal`, live sub-agent cards and the roster, a Fusion council, and the jobs dock; refreshed screenshots with the slate sidebar and compact footer. The settings README now credits the Jobs tab to pi-ano-misc instead of pi-background-tasks.
- 90530a9: Settings hub rows keep a gap between a long label and its value, and the label column grows to 40 columns on wide screens.
- Updated dependencies [a231eaa]
  - @anorebel/pi-ano-ui@0.15.1
  - @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- 3904ead: Background shell jobs in pi-ano-misc, replacing `pi-background-tasks`' process side: one `background` tool (`run`, `logs`, `status`, `wait`, `kill`; ~290 tokens) whose jobs run detached in their own process group, keep going after Pi quits, and wake the agent with the exit code, duration and output tail when they end. A later session in the project adopts them and delivers an orphaned wake-up once. `/jobs` and Shift+↓ open a dock (live output, stop with confirmation, stop all, rerun, copy the log path); a `bg 1 running · 2 done` segment shows in pi-ano-ui's status line (click opens the dock) or Pi's footer, a JOBS sidebar panel lists them, and the hub's Jobs tab lists them with persistence, log cap, retention, footer and shortcut settings (`jobs.json`). The Jobs tab's pi-background-tasks rows now appear only when that package answers.
- Updated dependencies [3904ead]
  - @anorebel/pi-ano-ui@0.15.0
  - @anorebel/pi-ano-shared@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [50ae6a9]
- Updated dependencies [c908439]
  - @anorebel/pi-ano-ui@0.14.0
  - @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- 249dd06: Docs: the skill covers ACP templates and the optional partial output of failed runs; the settings hub README lists the Subagents tab.
- @anorebel/pi-ano-shared@0.13.1
  - @anorebel/pi-ano-ui@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-shared@0.13.0
  - @anorebel/pi-ano-ui@0.13.0

## 0.12.0

### Patch Changes

- 845bed6: A Subagents tab in `/settings-hub`: whether failed runs pass their last text to the main agent (`failureOutput`, on by default), `@name` mentions, and the stop-waiting key.
- Updated dependencies [845bed6]
- Updated dependencies [8198580]
- Updated dependencies [64c8a6c]
  - @anorebel/pi-ano-shared@0.12.0
  - @anorebel/pi-ano-ui@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-shared@0.11.1
  - @anorebel/pi-ano-ui@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-shared@0.11.0
  - @anorebel/pi-ano-ui@0.11.0

## 0.10.1

### Patch Changes

- Updated dependencies [98605cd]
  - @anorebel/pi-ano-ui@0.10.1
  - @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [1fc2d17]
  - @anorebel/pi-ano-ui@0.10.0
  - @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Minor Changes

- 142e354: The settings hub's General tab can choose the program Ctrl+G (Pi's external editor) opens: Default (`$VISUAL`/`$EDITOR`, the resolved value shown, removes `externalEditor`), editors found on PATH (nvim, vim, nano, hx, micro, `emacs -nw`, kak, `code --wait`, `cursor --wait`, `zed --wait`, `subl -w`), or a custom command. Custom commands are checked (one line, no NUL); a program missing from PATH or quotes Pi will not interpret only warn. Saved with the other User defaults into `settings.json` atomically, keeping every other key; Pi and Pi-Bolt read it at startup and on `/reload`, so the hub offers Ctrl+R after Save. Shared gains `onPath` (moved from diff-review, which re-exports it).

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0
  - @anorebel/pi-ano-ui@0.9.0

## 0.8.0

### Minor Changes

- 6bc4423: New optional package `@anorebel/pi-ano-memory`, off by default: a TypeScript port of pi-sleep-agent. It captures observations while you work, consolidates them in the background into provisional candidates (with Pi's current model, a chosen model or a CLI such as `claude -p`), and keeps permanent memory only after you promote it with `/sleep review` or `/sleep promote`. Safety follows upstream: redaction, quarantine, provenance rules, refusal as a verdict. Approved and provisional memory is injected as one cache-stable block within a character budget (default 3,000). The settings hub gains a Memory tab, and `pi-ano install` installs the package (still off); `migrate` leaves it alone.

### Patch Changes

- 2aabed0: `/diff` can use your own diff tools, both optional and off by default (Settings → Appearance → Git diff, or `pi-ano/diff.json`; changes apply at once). A **formatter** (delta, diff-so-fancy or a custom command, `{width}` = pane width) colours each file's diff in the overlay; only SGR colours from its output are shown, and any failure falls back to the built-in diff with a one-line note. A **viewer app** (lazygit, `hunk diff`, `tig status`, gitui or custom) takes over the terminal in the repository root from `/diff`, the `[Git diff]` button or `o` in the overlay, the way Pi runs its external editor; `/diff --builtin` always opens the overlay. Shared gains `splitCommand` (moved from memory, which re-exports it) and `GIT_CHANGED_EVENT`, which the UI's FILES panel listens to after a viewer app exits. The settings README notes the new Appearance group.
- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0
  - @anorebel/pi-ano-ui@0.8.0

## 0.7.0

### Minor Changes

- 7686867: Settings hub: rows whose change only applies after a reload are marked ↻. After changing one, the footer says "↻ Reload needed · Ctrl+R" and a Reload now button appears; Ctrl+R closes the hub and reloads Pi (the same as /reload).
- 9897100: Settings hub: a Sessions tab when session hoarder is installed — turn backups on or off, choose how often a copy is saved, see location and size on disk, and prune superseded copies nothing points to.

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-shared@0.7.0
  - @anorebel/pi-ano-ui@0.7.0

## 0.6.2

### Patch Changes

- Updated dependencies [5bd4092]
  - @anorebel/pi-ano-ui@0.6.2
  - @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- 4856a70: Fixes for Pi 1.10 and local installs. A click or drag on transcript text no longer lands on the sidebar row beside it, so text selection works again, and the mouse wheel no longer lays out the whole transcript on every step: the sidebar split now uses the host's own container mouse handler, so Pi hit-tests by column. The working row names a tool call while the model streams it ("Calling codemode") instead of staying on "Working". Sidebar focus moves to `ctrl+alt+f` (plannotator uses `ctrl+alt+p`). `/settings-hub` recognises the host's editor even when pi-ano resolves its own pi-tui copy. Development and tests now run against Pi 1.10.
- Updated dependencies [4856a70]
  - @anorebel/pi-ano-ui@0.6.1
  - @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [2c144e6]
- Updated dependencies [25c5687]
- Updated dependencies [677806c]
  - @anorebel/pi-ano-ui@0.6.0
  - @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [52f22ea]
- Updated dependencies [00eba7e]
- Updated dependencies [7fa3c17]
- Updated dependencies [85ab7f9]
- Updated dependencies [648feb5]
  - @anorebel/pi-ano-ui@0.5.0
  - @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-shared@0.4.3
  - @anorebel/pi-ano-ui@0.4.3

## 0.4.2

### Patch Changes

- dafcee9: MCP tab lists the servers pi-mcp-adapter actually loads (live status, imports such as Claude Code, ~/.agents files, adapter overrides, Pi's `enabled: false`), and global servers are no longer labelled Project. MCP activity recognises calls through the adapter's `mcp` proxy. The `[Git diff]` button moves beside the command hints above the editor when the UI package is loaded, freeing the row below it.
- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-ui@0.4.2
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-shared@0.4.1
  - @anorebel/pi-ano-ui@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0
  - @anorebel/pi-ano-ui@0.4.0

## 0.3.0

### Minor Changes

- 43ad222: The settings hub gets an Enter behaviour for every row. Choices open a searchable picker with descriptions and the current value marked; model rows list the signed-in models grouped by provider; text, number and secret rows get an inline input with validation (secrets masked, never shown); list rows get a multi-select that enables, disables and reorders with keys or the mouse; actions run at once; read-only rows are dimmed, tagged and say where to change them. Owner tabs apply immediately with a `✓` line and Undo; changes that relax a protection ask first through the owner's new `confirm()`. The Models tab edits the session model and thinking level, and saves the default model, default thinking and Ctrl+P models through Pi's settings (probed per method for older hosts). Automode edits the gate, mode (Allow all confirmed, session only), classifier model and threshold; Ask edits placement, the legacy tool and notifications; Search edits provider order, keys, ranking and off-topic models and limits; MCP server rows prepare pi-mcp-adapter's own enable/disable command; Jobs stop actions ask first. The shared `SettingsRow` contract adds kinds (`model`, `text`, `number`, `secret`, `list`, `action`) and fields additively; `saveDialogPlacement` writes one dialog's placement. The picker and inputs are exported from `@anorebel/pi-ano-settings/editors`.

### Patch Changes

- bc3db79: The settings hub draws about 5× faster (the 300-model picker 6–18×) and reuses an unchanged frame, which matters most on Pi-Bolt's JIT-off runtime.
- d6b75ae: When the tabs don't all fit, the hub shows as many as fit around the current tab, with ‹ › for the rest, instead of only the current tab's name.
- Updated dependencies [43ad222]
  - @anorebel/pi-ano-shared@0.3.0
  - @anorebel/pi-ano-ui@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [920867a]
- Updated dependencies [fb1e68c]
  - @anorebel/pi-ano-ui@0.2.0
  - @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- 7138fa2: The hub's Helpers tab works: pringled registers it as a settings owner. Removed hub tabs and handoffs nothing provides (`/ui settings`, `/atelier`, `/permissions`, `/remote`, the empty UI and Subagents tabs) and the Atelier-era owner adapters, the hub's unused appearance and helpers drafts, row reordering, and the unused display types in shared.
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
- Updated dependencies [5fffcab]
  - @anorebel/pi-ano-shared@0.1.1
  - @anorebel/pi-ano-ui@0.1.1
