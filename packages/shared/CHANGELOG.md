# @anorebel/pi-ano-shared

## 0.20.0

### Minor Changes

- d457d64: A message you send no longer waits for a long command: the running `bash` command goes on as a background job (also after 2 minutes, or on Ctrl+B) and waits end, with nothing stopped. Name sessions with `/rename` and let open Pi sessions message each other with `/tell`, `/sessions` and the `sessions` tool. Clear finished jobs, sub-agents, todos and diagnostics from the sidebar and the status line; finished jobs and runs also leave by themselves after 30 minutes. A sub-agent's live card shows once. The settings hub manages pi-lens when it is installed.

## 0.19.2

No changes in this release.

## 0.19.1

No changes in this release.

## 0.19.0

### Minor Changes

- fda23dc: Starting sub-agents is easier and works headless. A task's `mode` defaults to inspect (read-only; edit is never assumed). `acp: "claude"` (or `codex`, `gemini`, `opencode`) on a task runs it through that agent with no `subagents.json`, and the task's `model` and `thinking` are passed as the agent's session options (`session/set_config_option`); `subagents.json` `acp.<name>.options` sets fixed ones. Argument repair reads `model: "inspect"` as mode, accepts one task at the top level (also Claude Code's field names), moves a top-level `cwd` into the tasks and drops `timeoutMs` on run. Automode lets read-only sub-agent calls, sub-agent `report.md` reads and `SKILL.md` reads through without a dialog, so they also work in print mode and editors without prompts.
  
  Agents can talk to each other and to the main agent under automode: `contact_agent`, `message`, `board`, `diff` and `remember` no longer ask (or get refused in print mode), nor do `reply`, `steer`, `followUp`, read-only nested runs and councils. Whether a call is read-only is now decided from the agent it resolves to, custom ones and profiles included. Sub-agents load automode in print mode too; before, they ran there without its checks. A question the main agent already answered no longer wakes it again, and the planners of `/goal` and missions know your own agents. A council started by the agent in an editor (RPC) shows its cost question there.

## 0.18.1

No changes in this release.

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

## 0.17.0

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.1

No changes in this release.

## 0.15.0

### Minor Changes

- 3904ead: Background shell jobs in pi-ano-misc, replacing `pi-background-tasks`' process side: one `background` tool (`run`, `logs`, `status`, `wait`, `kill`; ~290 tokens) whose jobs run detached in their own process group, keep going after Pi quits, and wake the agent with the exit code, duration and output tail when they end. A later session in the project adopts them and delivers an orphaned wake-up once. `/jobs` and Shift+↓ open a dock (live output, stop with confirmation, stop all, rerun, copy the log path); a `bg 1 running · 2 done` segment shows in pi-ano-ui's status line (click opens the dock) or Pi's footer, a JOBS sidebar panel lists them, and the hub's Jobs tab lists them with persistence, log cap, retention, footer and shortcut settings (`jobs.json`). The Jobs tab's pi-background-tasks rows now appear only when that package answers.

## 0.14.0

No changes in this release.

## 0.13.1

No changes in this release.

## 0.13.0

No changes in this release.

## 0.12.0

### Patch Changes

- 845bed6: A Subagents tab in `/settings-hub`: whether failed runs pass their last text to the main agent (`failureOutput`, on by default), `@name` mentions, and the stop-waiting key.

## 0.11.1

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.1

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

### Minor Changes

- 142e354: The settings hub's General tab can choose the program Ctrl+G (Pi's external editor) opens: Default (`$VISUAL`/`$EDITOR`, the resolved value shown, removes `externalEditor`), editors found on PATH (nvim, vim, nano, hx, micro, `emacs -nw`, kak, `code --wait`, `cursor --wait`, `zed --wait`, `subl -w`), or a custom command. Custom commands are checked (one line, no NUL); a program missing from PATH or quotes Pi will not interpret only warn. Saved with the other User defaults into `settings.json` atomically, keeping every other key; Pi and Pi-Bolt read it at startup and on `/reload`, so the hub offers Ctrl+R after Save. Shared gains `onPath` (moved from diff-review, which re-exports it).
- d232d4d: `/feedback`'s browser review is now an optional ~195 MB add-on instead of a pringled dependency, so a fresh `bunx @anorebel/pi-ano install` drops from about 220 MB to about 25 MB. pi-feedback is an optional peer of pringled. When difit is missing, `/feedback` explains the add-on and offers to install it, then continues. You can also install it with `pi-ano install --feedback`, manage it with `pi-ano feedback install|remove|status`, or use the **Browser review (/feedback)** rows on the Helpers tab of `/settings`. It is installed with npm into `~/.pi/agent/pi-ano/vendor/feedback` and is never loaded as a Pi extension. Changes apply without a reload.

## 0.8.0

### Minor Changes

- 2aabed0: `/diff` can use your own diff tools, both optional and off by default (Settings → Appearance → Git diff, or `pi-ano/diff.json`; changes apply at once). A **formatter** (delta, diff-so-fancy or a custom command, `{width}` = pane width) colours each file's diff in the overlay; only SGR colours from its output are shown, and any failure falls back to the built-in diff with a one-line note. A **viewer app** (lazygit, `hunk diff`, `tig status`, gitui or custom) takes over the terminal in the repository root from `/diff`, the `[Git diff]` button or `o` in the overlay, the way Pi runs its external editor; `/diff --builtin` always opens the overlay. Shared gains `splitCommand` (moved from memory, which re-exports it) and `GIT_CHANGED_EVENT`, which the UI's FILES panel listens to after a viewer app exits. The settings README notes the new Appearance group.
- 6bc4423: New optional package `@anorebel/pi-ano-memory`, off by default: a TypeScript port of pi-sleep-agent. It captures observations while you work, consolidates them in the background into provisional candidates (with Pi's current model, a chosen model or a CLI such as `claude -p`), and keeps permanent memory only after you promote it with `/sleep review` or `/sleep promote`. Safety follows upstream: redaction, quarantine, provenance rules, refusal as a verdict. Approved and provisional memory is injected as one cache-stable block within a character budget (default 3,000). The settings hub gains a Memory tab, and `pi-ano install` installs the package (still off); `migrate` leaves it alone.

## 0.7.0

### Minor Changes

- 7686867: Settings hub: rows whose change only applies after a reload are marked ↻. After changing one, the footer says "↻ Reload needed · Ctrl+R" and a Reload now button appears; Ctrl+R closes the hub and reloads Pi (the same as /reload).
- 9897100: Settings hub: a Sessions tab when session hoarder is installed — turn backups on or off, choose how often a copy is saved, see location and size on disk, and prune superseded copies nothing points to.

## 0.6.2

No changes in this release.

## 0.6.1

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.3

No changes in this release.

## 0.4.2

### Patch Changes

- dafcee9: MCP tab lists the servers pi-mcp-adapter actually loads (live status, imports such as Claude Code, ~/.agents files, adapter overrides, Pi's `enabled: false`), and global servers are no longer labelled Project. MCP activity recognises calls through the adapter's `mcp` proxy. The `[Git diff]` button moves beside the command hints above the editor when the UI package is loaded, freeing the row below it.

## 0.4.1

No changes in this release.

## 0.4.0

### Patch Changes

- 9ba00cb: Subagents: workflow scripts and prompt shortcuts, the two pi-subagents features that were not carried over.
  
  - A workflow can be a `.js` or `.mjs` file (and `.ts` where the runtime loads TypeScript) in the workflow folders. Its default export drives sub-agents with `wf.run`, `wf.parallel`, `wf.chain`, `wf.gate` and `wf.ask`, and its return value becomes the chain's `output`. Scripts run in a worker thread with a deadline, so a load error, throw or busy loop fails the workflow, never Pi; their children are checked and launched like a Markdown workflow's. Project scripts load only when Pi trusts the project. They work detached and on schedules.
  - Prompt shortcuts `/parallel-review`, `/review-loop`, `/parallel-research`, `/gather-context-and-clarify` and `/parallel-cleanup`, offered with the skill; `"prompts": false` in `subagents.json` turns them off.
  - `pi-ano migrate` no longer lists these two as not carried over.
  - Shared `scanImports` accepts a computed `import()` on a line marked `// packaging: user code, loaded at runtime` (the script worker's import of the user's file).

## 0.3.0

### Minor Changes

- 43ad222: The settings hub gets an Enter behaviour for every row. Choices open a searchable picker with descriptions and the current value marked; model rows list the signed-in models grouped by provider; text, number and secret rows get an inline input with validation (secrets masked, never shown); list rows get a multi-select that enables, disables and reorders with keys or the mouse; actions run at once; read-only rows are dimmed, tagged and say where to change them. Owner tabs apply immediately with a `✓` line and Undo; changes that relax a protection ask first through the owner's new `confirm()`. The Models tab edits the session model and thinking level, and saves the default model, default thinking and Ctrl+P models through Pi's settings (probed per method for older hosts). Automode edits the gate, mode (Allow all confirmed, session only), classifier model and threshold; Ask edits placement, the legacy tool and notifications; Search edits provider order, keys, ranking and off-topic models and limits; MCP server rows prepare pi-mcp-adapter's own enable/disable command; Jobs stop actions ask first. The shared `SettingsRow` contract adds kinds (`model`, `text`, `number`, `secret`, `list`, `action`) and fields additively; `saveDialogPlacement` writes one dialog's placement. The picker and inputs are exported from `@anorebel/pi-ano-settings/editors`.

## 0.2.0

No changes in this release.

## 0.1.1

### Patch Changes

- 9498c7f: `pi-ano install` and `install:local` replace pi-ano entries from the other source (npm vs a checkout, or another clone), so each package loads once. `shared` declares its `@earendil-works/pi-tui` peer and `automode` its `typebox` peer. Every package now ships its own README.
- 5fffcab: The `/diff` and `/stash` overlays center in the main column beside the pi-ano sidebar instead of covering it. `mainColumn()` in shared reads the sidebar's published geometry for any package. The diff-review header shows `~` for the home directory.
- 7138fa2: The hub's Helpers tab works: pringled registers it as a settings owner. Removed hub tabs and handoffs nothing provides (`/ui settings`, `/atelier`, `/permissions`, `/remote`, the empty UI and Subagents tabs) and the Atelier-era owner adapters, the hub's unused appearance and helpers drafts, row reordering, and the unused display types in shared.
