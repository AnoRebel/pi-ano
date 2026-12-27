# Modules

Every package, its files and what each file owns. Since 0.18 several former packages live as
folders inside `ui`, `automode` and `misc`; their sections below give the folder. Behaviour lives in the specs under
`openspec/changes/build-pi-ano-toolkit/specs/`; this is the map of the code.

## `@anorebel/pi-ano` — CLI and migration

| File | Responsibility |
|---|---|
| `src/cli.ts` | `doctor`, `install` (npm, or by path in a checkout), `install:local`, `migrate` (dry run / `--apply`), `revert` |
| `src/doctor.ts` | packaging, host version floor, settings duplicates, config parse, duplicate status keys |
| `src/install.ts` | installs published packages or a checkout's packages with a `pi` manifest, backs up `settings.json`, reverts only `settings-*` backups and the extension parked with them |
| `src/migrate.ts` | capability plan: removes replaced packages, adds local paths, reports warnings; idempotent |
| `src/legacy.ts` | converts legacy permissions and web-search configs into missing pi-ano configs, parks the legacy permissions extension for `revert` |

## `@anorebel/pi-ano-shared`

| File | Responsibility |
|---|---|
| `src/command.ts` | `splitCommand`: a command template to argv without a shell (used by memory and diff-review) |
| `src/config.ts` | atomic per-package config under `~/.pi/agent/pi-ano/<pkg>.json`, `.bak` backup, validation |
| `src/overflow.ts` | `fitLine`, `truncateWithMarker`, `wrapCell`, `boundedHeight`; ANSI-preserving |
| `src/host.ts` | capability probe: mode, UI surfaces, widgets, overlays, mouse, event bus, Pi-Bolt detection |
| `src/display.ts` | display model, templates, segment/panel layout helpers |
| `src/dialogs.ts` | dialog placement config (`dialogs.json`) with per-dialog overrides; `saveDialogPlacement` keeps other keys |
| `src/settings.ts` | settings owner contract (row kinds, `set`, `confirm`), registry, event-bus registration |
| `src/packaging.ts` | manifest/import/publish checks used by CI and doctor |
| `src/abort.ts` | abortable UI wrapper used by ask/automode |

## `@anorebel/pi-ano-ui` — settings hub (`src/hub/`)

![Settings hub](images/settings-hub.png)

| File | Responsibility |
|---|---|
| `src/hub/index.ts` | extension: `/settings-hub`, dialog host, lease/blocked checks, owner registration, native owners |
| `src/hub/contracts.ts` | hub row/tab aliases over the shared contract |
| `src/hub/state.ts` | General's drafts, dirty markers, undo/defaults, applied snapshots |
| `src/hub/view.ts` | tab bar, section rail, rows with kind marks, search, details, help, mouse and keyboard; hosts the inline editor; Enter behaviour per row kind |
| `src/hub/editors.ts` | searchable single/multi/ordered picker, text/number/secret input with validation, model choices grouped by provider |
| `src/hub/layout.ts` | responsive hub layout + viewport height |
| `src/hub/providers.ts` | native rows (General, with the Ctrl+G editor and its atomic `externalEditor` write; Models; Tools) and the handoff command allowlist |
| `src/hub/owners/v2.ts` | re-exports the shared owner registry; dynamic tab helper |
| `src/hub/owners/native.ts` | Models (session model/thinking; default model, default thinking and Ctrl+P models through Pi's SettingsManager, probed) and Tools (toggles) owners |
| `src/hub/owners/mcp.ts` | MCP tab: pi-mcp-adapter's live status, else servers from the config files and imports it loads, in its precedence order; `/mcp-adapter enable\|disable` and `/mcp` handoffs |
| `src/hub/owners/jobs.ts` | Jobs tab rows for pi-background-tasks, when it is loaded (host EventBus v1: refresh, stop, stop-all, confirmed); pi-ano's own job rows come from misc |
| `src/hub/owners/lens.ts` | Tools tab rows over pi-lens' user config, when pi-lens is installed |
| `src/hub/owners/hoarder.ts` | Sessions tab over session hoarder's config: on/off, save interval, location, size, prune unreferenced copies |

Row kinds (`SettingsRow.kind` in shared): toggle, choice, model, text, number, secret, list,
action, handoff, readonly. Owner tabs apply at once through `set()` with a `✓` line and Undo;
`confirm()` gates changes that relax a protection. See the
[settings hub README](../packages/ui/README.md#rows-and-what-enter-does).

![MCP tab in the settings hub](images/mcp.png)

![Jobs tab: this project's background jobs and the job settings](images/jobs.png)

## `@anorebel/pi-ano-ui` — terminal interface

![Default workbench: slate sidebar, tool cards and the compact footer](images/ui-default.png)

| File | Responsibility |
|---|---|
| `src/extension.ts` | mounts panels/status; live `/ui` changes; owner; kill switch; token rate, MCP activity, image tokens and transcript extras wiring |
| `src/host.ts` | pane-or-widget strategy, opaque widget refresh, status fallback |
| `src/config.ts` | `ui.json`: side, width, mode, palette, appearance, pane, layout preset, composer style, feature toggles |
| `src/pane/adapter.ts` | render composition, column reserve, restore, foreign-patch guard |
| `src/pane/lease.ts` | persistent sidebar: fullscreen `setLayoutRoot(HStack)` split, overlay fallback |
| `src/pane/drag.ts` | drag the sidebar's inner border to resize it (fullscreen mouse capture; live width, saved once on release; adapted from pi-slate) |
| `src/panels/stack.ts` | panel stack in two styles (`slate`: plain headers beside one thin rail, the look adapted from pi-slate; `boxed`: a frame per panel), collapse/scroll, wrapping, theme; row hit map, keyboard cursor, focus hint |
| `src/panels/interact.ts` | sidebar mouse (fullscreen: click header toggles, click line inspects, wheel scrolls an overflowing panel) and keyboard focus (`ctrl+alt+f` or `/ui focus`: ↑↓ move, Enter toggle/open, `i` inspect, Esc back) through `onTerminalInput` |
| `src/panels/inspector.ts` | read-only, scrollable full-text view of a sidebar line or panel (centered dialog; adapted from pi-slate) |
| `src/panels/data.ts` | context, todos, workspace, usage, subagents, tools, alerts, diagnostics |
| `src/panels/files.ts` | FILES panel: debounced, single-flight `git status --porcelain=v1 -z` + `diff --numstat` reads off the render path; status letters, +/- counts, 200-file cap (adapted from pi-slate) |
| `src/panels/registry.ts` | panel contribution event bus; the UI listens from load time and uses registered `todos`/`subagents`/`diagnostics` panels (diagnostics shows only when registered) |
| `src/status.ts` | activity state machine, activity line, permission badge |
| `src/transcript/tools.ts` | read/edit/write cards via `registerToolRenderer` (no tool re-registered); write snapshots |
| `src/transcript/read-group.ts` | consecutive-read grouping, session replay |
| `src/transcript/diff-view.ts` | diff card: unified/split rows, word emphasis, render cache |
| `src/transcript/diff-highlight.ts` | lazy shared Shiki highlighter, batched repaint |
| `src/transcript/diff-config.ts` | diff colors from the palette, control-character escaping, size limits |
| `src/transcript/thinking.ts` | thinking fold: "Thought" label for folded runs, per-run "Thought for Ns" through a guarded wrapper on the host's assistant-message render, live "Thinking · Ns" working row |
| `src/transcript/callouts.ts` | `> [!NOTE]`-style alerts drawn as colored rails via `registerMarkdownTransformer` |
| `src/transcript/turn-summary.ts` | per-run receipt (time, actions, impact, files modified, expandable tool log) as a custom entry |
| `src/theme/palettes.ts` | system + Catppuccin/Tokyo/Black Metal palettes, catalog themes as palettes, light/dark sibling, picker |
| `src/theme/catalog.ts` | the theme catalog (63 Pi themes, adapted from pi-slate); `scripts/build-themes.ts` writes `themes/*.json` from it |
| `src/theme/pi-theme.ts` | terminal light/dark detection, applying a theme to Pi, saving Pi's `theme` setting through `SettingsManager` |
| `src/theme/browser.ts` | `/ui theme` browser: swatches, filter, live preview |
| `src/theme/controller.ts` | keeps Pi's theme and the sidebar palette together; follows terminal light/dark reports |
| `src/input/image-tokens.ts` | `[image-N]` editor patch (instance-only), sidebar peek, hover peek, click caret snap, submit transform |
| `src/input/image-shelf.ts` | image shelf widget above the composer (`[open]` `[copy]`, picture on Kitty/iTerm2), pointer-to-text mapping, open with the desktop viewer |
| `src/input/composer.ts` | framed composer: border, prompt mark, labels, wheel scroll, caret token paint; decorates the mounted editor instance |
| `src/input/composer-selection.ts` | prompt select-all/copy/replace and `[paste #N]` click toggle (instance patches) |
| `src/input/editor-features.ts` | attaches frame and selection to the mounted editor, re-attaches on swap |
| `src/layout/presets.ts` | layout presets (workbench, quiet, slate) applied to the resolved mode and sidebar width; shelf height |
| `src/input/placeholders.ts` | image path detection, token numbering, attachments |
| `src/input/atomic-delete.ts` | token-as-one-unit delete and caret snapping |
| `src/token-rate.ts` | streaming tokens/sec estimate |
| `src/mcp-activity.ts` | running MCP server/tool label |
| `src/modes.ts` | full/focused/wide resolution and the narrow-screen drawer |
| `src/settings.ts` | Appearance owner rows and writes |
| `src/dialogs/host.ts` | one dialog host: inline/centered/auto, blocked metadata |

## `@anorebel/pi-ano-automode` — ask (`src/ask/`)

![Ask settings tab](images/ask.png)

| File | Responsibility |
|---|---|
| `src/ask/types.ts` | question/answer/form types |
| `src/ask/core.ts` | UI-free form state: choose, custom text, notes, skip, submit, cancel |
| `src/ask/legacy.ts` | legacy schema, validation order, exact envelope and error strings |
| `src/ask/tool.ts` | rich runner: statuses, background, timeout/fallback, delivery text |
| `src/ask/form.ts` | TUI form: tabs, options, custom/notes/cancel, scrolling, wrapping |
| `src/ask/presenter.ts` | form through the shared dialog host |
| `src/ask/tools.ts` | registers `ask_user` and, with `legacyTool`, `ask_user_question` |
| `src/ask/journal.ts` | forms, drafts, deferrals and outcomes as session entries; replay after reload |
| `src/ask/delivery.ts` | delivers background answers once, at turn boundaries or by waking the agent |
| `src/ask/background.ts` | waiting-question queue under the composer, step-aside for blocking forms |
| `src/ask/answer.ts` | `/answer`: turn the last prose question into a form with one side call |
| `src/ask/paste.ts` | paste files, images and text into a form |
| `src/ask/config.ts` | `pi-ano/ask.json`: `legacyTool`, `notify` |
| `src/ask/guard.ts` | duplicate tool registration detection |
| `src/ask/settings.ts` | Ask owner rows: placement (dialogs.json), legacyTool and notify (ask.json) editable |
| `src/ask/index.ts` | extension wiring and `/ask-settings` |

## `@anorebel/pi-ano-automode` — permission gate (`src/`)

![shift+tab cycling automode to Allow all, with its confirmation beside the sidebar](images/automode.png)

| File | Responsibility |
|---|---|
| `src/gate.ts` | rules, protected paths, sensitive reads, precedence, invalid-rule failure |
| `src/classifier.ts` | metadata-only classifier adapter, thresholds, fail-to-ask |
| `src/dialog.ts` | ported approval dialog (allow/deny/remember/allow-all/other/inspect/notes) |
| `src/bridge.ts` | permission relay client validation |
| `src/relay.ts` | request-scoped, session-matched decisions, stale suppression |
| `src/audit.ts` | bounded JSONL log with rotation |
| `src/status.ts` | `permissions` badge labels |
| `src/config.ts` | `automode.json` validation |
| `src/mcp-broker.ts` | answers pi-mcp-adapter's approval broker with "allow once" only for the exact MCP call a person just approved in automode's dialog |
| `src/migrate.ts` | legacy permissions conversion |
| `src/host.ts` | resolve one call: rules → grants → allow-all → classifier → dialog → non-interactive deny |
| `src/settings.ts` | Automode owner rows: gate, mode, classifier model, threshold editable with confirmations; rules and log hand off |
| `src/relay-server.ts` | socket relay, child carrier, required child registration (pi-subagents' versioned global registry, no package import), question forwarding |
| `src/index.ts` | `tool_call` hook, relay wiring, config, audit, status, `/automode` |

Child carriers register through `Symbol.for("pi-subagents.required-child-extensions.v1")` on `globalThis`, so automode has no runtime dependency on pi-subagents and Pi-Bolt can compile it without leaving an unresolved import.

## `@anorebel/pi-ano-search`

![Search settings](images/search.png)

| File | Responsibility |
|---|---|
| `src/types.ts` | hits, failures, provider/reader contracts |
| `src/tool.ts` | exactly one of query/urls/ref, scope/effort/recency/domains validation |
| `src/search.ts` | routing, fallback, dedupe, cache, refs, ranking |
| `src/cache.ts` | TTL + LRU cache |
| `src/refs.ts` | stable result references |
| `src/providers/index.ts` | DuckDuckGo, grep.app, reader with Jina fallback, SSRF guard with a DNS-pinned fetch |
| `src/providers/exa-sourcegraph.ts` | optional keyed web/code providers |
| `src/config.ts` | `search.json` |
| `src/migrate.ts` | legacy web-search config import |
| `src/settings.ts` | Search owner rows: provider order and toggles, masked keys, ranking/off-topic models, limits |
| `src/index.ts` | `search` tool registration, `/search`, ranking |

## `@anorebel/pi-ano-misc` — memory (`src/memory/`)

Optional and off by default; a TypeScript port of pi-sleep-agent (see `packages/misc/licenses/memory-UPSTREAM.md`).

| File | Responsibility |
|---|---|
| `src/memory/safety.ts` | redaction, quarantine shapes, trust ceiling, relay and machine-driven detection, target masking |
| `src/memory/store.ts` | `<agent dir>/pi-ano/memory/`: T0 JSONL buffers, `store.json` (candidates, approved memory, state) under one lock file; capture, candidates, rediscovery, refused collision, promote/refuse/demote/keep/supersede/forget, kind-aware prune |
| `src/memory/doctor.ts` | read-only findings with per-kind lifetimes, urgency weights, the sleep gate |
| `src/memory/consolidate.ts` | consolidation prompt, JSON and block parsers, the gated pass per project, prune of what it read |
| `src/memory/engines.ts` | current/specific model engine (`streamSimple`, else `complete`), command engine (argv split without a shell, prompt on stdin, timeout, abort) |
| `src/memory/inject.ts` | ranking, index lines, ages, the budgeted block |
| `src/memory/mine.ts` | repeated instructions across sessions into provisional preferences |
| `src/memory/config.ts` | `pi-ano/memory.json` |
| `src/memory/settings.ts` | Memory owner rows (all live) and actions |
| `src/memory/review.ts` | `/sleep review` list (p/c/r/k) |
| `src/memory/commands.ts` | `/sleep` verbs and their text |
| `src/memory/index.ts` | hooks (`input`, tool events, `before_agent_start`, `agent_settled`, session start/shutdown), triggers, background pass, `/sleep` |

## Other packages

| Package | Files | Responsibility |
|---|---|---|
| `ui` | `panel-sources/todo.ts`, `panel-sources/workers.ts`, `panel-sources/lens.ts` | sidebar panels fed by providers' public signals, no imports: rpiv-todo's session entries (`rpiv-todo-state`, `todo` results; finished rows cleared at run boundaries read from the branch, plus the per-request stale-todo reminder through the `context` hook), the runs pi-ano-subagents pushes on `pi-ano:subagents:runs:v1` (else pi-subagents' `subagents:rpc:v1` status RPC and change events), pi-lens's `pilens:diagnostics` event; each says when its provider isn't loaded |
| `subagents` | `index.ts`, `owner.ts`, `runs.ts`, `session.ts`, `tool.ts`, `templates.ts`, `workflows.ts`, `mail.ts`, `worktree.ts`, `compat.ts`, `fleet.ts`, `inspect.ts`, `doctor.ts`, `ui.ts`, `detached.ts`, `runner.ts`, `background.ts`, `schedules.ts`, `missions.ts`, `goals.ts`, `btw.ts`, `council.ts`, `attest.ts`, `fork.ts`, `memory.ts`, `lsp.ts`, `scripts.ts`, … | `subagent` tool and `/subagents`, ported from GaganSD's pi-subagents. `owner.ts`: one session's runs, chains, mailbox and preparation (templates, profiles, capability ceiling, worktrees, nested delegation); parked on `globalThis` across `/reload` and adopted by the next runtime. `runs.ts`: run manager (batches, deadlines, run guard, resume, interrupted/restored runs, wait claims). `session.ts`: in-process native child sessions (inspect/edit tool sets, `contact_agent`, `message`, `board`, `diff`, nested `subagent`). `workflows.ts`: chains and saved workflows, plan steps, acceptance gates, pause and whole-chain resume from saved state. `scripts.ts`/`script-worker.ts`: workflow scripts (`.js`, `.mjs`, `.ts` where the runtime strips types) run in a worker thread with a deadline; each child they ask for launches through the chain like a step. `mail.ts`: exactly-once, ordered messages and the board. `worktree.ts`: Git worktree create/diff/apply/discard. `compat.ts`: pi-subagents' `subagents:rpc:v1`, delegation events, runtime agents, capability ceilings. `fleet.ts`/`inspect.ts`: fleet view and thread, kept out of the sidebar's column lease. `detached.ts`: runner folders (job, heartbeat status, control requests, once-only delivery claims), starting a detached headless Pi, stop/terminate/prune. `runner.ts`: the runner extension (`/pi-ano-subagents-runner <dir>`) that runs a job with its own `Owner`, writes status and outbox mail, obeys control files and its deadline. `background.ts`: the Pi side of detached runs for one project (fleet rows, status, wait, wake-ups). `schedules.ts`: interval/cron schedules and the scheduler loop. `missions.ts`: missions as saved chains with a planner step and acceptance gates. `goals.ts`: `/goal` goals built on missions (plan dialog with Start/Edit/Cancel, the progress line above the input that `alt+g` expands, `/goal:*` commands, optional final audit). `btw.ts`: `/btw` side questions, your own runs that stream in the viewer and never reach the agent. `council.ts`: council steps (plain, or Fusion-style purposes with blind evaluation, one bounded repair and a merge) and the price estimate. `attest.ts`: attestations of `attest: true` runs and their verification. `fork.ts`: forked-context seeds (native copy or projection). `memory.ts`: per-agent notes and the `remember` tool. `config.ts`: limits, run guard and profiles from `pi-ano/subagents.json` through shared `loadConfig`, falling back to the legacy `minimalSubagents` settings key. Run data and worktrees under `<agentDir>/pi-ano/subagents/`. Built-in agents in `agents/`, workflows in `workflows/`, prompt shortcuts in `shortcuts/` (offered through `resources_discover` with the skill). Registers at `session_start` only when pi-subagents is absent; loads the owner's required child extensions plus automode into each child; records runs as session entries; publishes `pi-ano:subagents:runs:v1` |
| `misc` | `background.ts`, `jobs/store.ts`, `jobs/dock.ts`, `jobs/config.ts`, `jobs/bash.ts`, `queue-status.ts`, `session-defaults.ts` | `background` tool and wake-ups, `/bg` and run timeouts (enforced by the job's own wrapper), jobs on disk (detached, adopted by the next session), `/jobs` dock, footer segment, JOBS panel, Jobs tab rows (`jobs.json`); `jobs/bash.ts` wraps Pi's `bash` so a running command can become a job; queue status key; opt-in env defaults from `session-defaults.json` |
| `ui` | `clipboard/index.ts`, `clipboard/preview.ts` | clipboard image preview |
| `ui` | `diff-review/index.ts`, `git.ts`, `tools.ts`, `settings.ts` | working diff listing and review overlay; `tools.ts`: `diff.json`, formatter pipe with ANSI sanitising, viewer-app terminal handoff; `settings.ts`: the Appearance tab's Git diff rows |
| `misc` | `sessions/index.ts`, `sessions/store.ts` | `sessions` tool, `/rename`, `/tell`, `/sessions`; open sessions and their inboxes as files under `pi-ano/sessions/` |
| `shared` | `messages.ts` | `watchMessages`: a steering message is waiting (`pi-ano:person-message:v1`, or `queue-steer:state`), so waits and held commands let go |
| `misc` | `pringled/feedback.ts`, `helpers.ts`, `index.ts` | feedback proxy, helper owner |
| `ui` | `prompt-stash/index.ts`, `prompt-stash/lib/*` | stash store, picker, shortcut dialog |

`session-defaults` ships no defaults. To give extensions an env baseline, write
`<agent dir>/pi-ano/session-defaults.json` (agent dir is `~/.pi/agent` unless
`PI_CODING_AGENT_DIR` is set):

```json
{ "env": { "SOME_EXTENSION_FLAG": "0" } }
```

Each entry is applied when the extension loads, before `session_start`, and only when the
variable is not already set, so the shell environment always wins. A malformed file is ignored.

## Tests

Each package has `test/` beside it. Shared harness: `tests/harness` (render width, host
fixtures), `tests/preload.ts` (SDK/TUI loader). Render budget: `tests/perf/ui-budget.ts`.
