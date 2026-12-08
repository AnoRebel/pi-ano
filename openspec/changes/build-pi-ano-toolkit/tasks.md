# Tasks

**Goal:** Ship pi-ano as one owned, dual-host toolkit (Pi 1.8 / Pi-Bolt 1.4) that replaces overlapping Pi extensions without changing the behaviour other packages depend on.

**Architecture:** npm workspaces, one package per capability, plain ESM `dist` built by `tsc`, a host-capability probe in `shared`, a layered UI whose only version-sensitive code is the pane adapter, one dialog host, and a settings hub ported from an existing implementation.

**Tech Stack:** Bun 1.4.5 (install, test, scripts), TypeScript, `@earendil-works/pi-tui` and `pi-coding-agent` as peer/dev types, Pi 1.8.0 and Pi-Bolt 1.4.0 as hosts.

**Spec:** `openspec/changes/build-pi-ano-toolkit/specs/*/spec.md`; design: `openspec/changes/build-pi-ano-toolkit/design.md`.

## Global Constraints

- Pi 1.7.0 API floor (Pi-Bolt 1.4.0), Pi 1.8.x target. No 1.8-only API without a probe and fallback.
- Host modules (`@earendil-works/pi-*`, `typebox`) are wildcard peers only; never dependencies, never bundled.
- Shipped entry points are plain ESM in `dist/`; no runtime TypeScript requirement, no Bun globals in shipped code.
- Static import specifiers only; runtime assets imported, never read from `import.meta.url` paths.
- No edits to Pi/Pi-Bolt source. Extensions only.
- Bun-first tooling; npm only where Bun lacks a capability.
- One active provider per capability; conflicts fail `pi-ano doctor`.
- Dialog placement defaults to `inline`; mode A (full workbench) is the default layout.
- Every render path uses the shared overflow primitives; no line may exceed the available width.
- The `ask_user_question` contract (schema, limits, reserved labels, error codes, envelope text) and the `permissions` status key are compatibility contracts.
- Migration never writes without `--apply` and always keeps a settings backup.

**Execution protocol:** every task is TDD — write the listed failing test, run it and see it fail for the stated reason, implement, run it green, run the package suite, then commit with a Conventional Commit message. A task is not done if its verification command fails.

## Shared Interfaces

Later tasks use these signatures; keep names stable or update every consumer in the same task.

```ts
// packages/shared/src/config.ts
loadConfig<T>(pkg: string, parse: (v: unknown) => T): T
saveConfig<T>(pkg: string, value: T): void
backupFile(path: string): string

// packages/shared/src/overflow.ts
fitLine(text: string, width: number): string
truncateWithMarker(text: string, width: number, marker?: string): string
boundedHeight(contentHeight: number, viewportHeight: number): number

// packages/shared/src/host.ts
probeHost(api: ExtensionAPI): HostCapabilities
// { version, mode, fullscreen, surfaces, overlays, mouse, subagents }

// packages/ui/src/dialogs/host.ts
mountDialog<T>(api: ExtensionAPI, component: Component, opts: DialogOptions): Promise<T>
// DialogOptions = { placement: 'inline'|'centered'|'auto', minHeight, maxHeight, blocked }

// packages/settings/src/owners/v2.ts
registerOwner(pi: ExtensionAPI, owner: SettingsOwner): { dispose(): void }
// SettingsOwner = { id, title, rows(): HubRow[], save?(): Promise<void>, apply?(): void }

// packages/ui/src/input/actions.ts
registerAction(action: Action): void
// Action = { id, key, command?, mouse?: MouseRegion, run(ctx): void }

// packages/ui/src/pane/contract.ts
mountPane(tui: TUI, render: (width: number) => string[]): PaneHandle
// PaneHandle = { setWidth, setHidden, dispose }
```

## Review Focus

These are the input classes the specs imply but no single task's tests cover; each gets a test in the task named.

1. Two providers registering the same tool, command or status key during migration — tested in 2.4, 3.5, 7.1.
2. Inline dialog overflow or focus theft on an 80×24 terminal — tested in 2.2, 3.4, 6.7.
3. Ask envelope and error-code drift against existing consumers — tested in 3.2, 3.5.
4. Pane adapter leaving native render mutated after a host mismatch or dispose — tested in 6.1.
5. Automode allowing a call when rules, classifier or relay fail — tested in 4.1, 4.2, 4.4.

## 1. Foundation

- [x] 1.1 Scaffold the workspace and build — create `package.json` (workspaces `packages/*`), `tsconfig.base.json`, the `shared` package and the `pi-ano` meta package shell, `bun run build` / `test` / `ci` scripts, `.gitignore` for `dist/`; verify `bun install && bun run build` emits `packages/shared/dist/index.js` and `bun test` runs.
- [x] 1.2 Shared config store — `packages/shared/src/config.ts` (`loadConfig<T>(pkg, schema)`, `saveConfig`, `backupFile`) writes atomically with `.bak`, validates, and refuses malformed JSON; tests cover malformed input, atomic write and round-trip.
- [x] 1.3 Overflow primitives and render harness — `packages/shared/src/overflow.ts` (`fitLine`, `truncateWithMarker`, `boundedHeight`, `wrapCell`) and `tests/harness/render.ts`; tests assert every line fits at widths 40/60/80/120/200 for CJK, emoji, combining marks and a 400-character unbroken token.
- [x] 1.4 Host capability probe — `packages/shared/src/host.ts` (`probeHost(api): HostCapabilities` with `version`, `mode`, `fullscreen`, `surfaces`, `overlays`, `mouse`, `subagents`), plus `tests/harness/host-1.7.ts` and `host-1.8.ts`; tests assert the 1.7 fixture degrades the missing capability and the 1.8 fixture enables it.
- [x] 1.5 Packaging checks — `scripts/check-packages.ts` fails on a host module in `dependencies`, a non-static import, a missing `pi` manifest, a missing `dist` entry, or missing publish metadata (name, version, license, files); `scripts/publish-dry-run.ts` runs `bun publish --dry-run` per publishable package; wire both into `bun run ci`; verify each fails on an injected fixture and passes on the repo.
- [x] 1.6 Install, doctor and rollback skeleton — `packages/pi-ano/src/cli.ts` (`install:local` builds then runs `pi install` per package; `doctor` checks versions, duplicate tool/command/status registrations, config validity, host capabilities; `revert` restores a backup); tests use a temp agent dir; verify `bun run pi-ano install:local && bun run pi-ano doctor` exits 0 on a clean agent dir.
- [x] 1.7 Upstream ledger — `upstream/ledger.yaml` with the five reference projects, `upstream/README.md`, and `scripts/check-upstream.ts` (`bun run upstream:check` reports releases since the pin; `--offline` lists pins); tests cover parsing, offline mode, update/current/error rows.

## 2. Settings hub and small extensions

- [x] 2.1 Port the settings hub — `packages/settings/src/{contracts,index,layout,providers,state,view}.ts` and the four Atelier-independent test files (state, layout, omp-layout, input) in `packages/settings/test/`; Atelier imports replaced by `shared` display contracts and a fixture; 20 tests pass.
- [x] 2.2 Dialog host v1 — `packages/ui/src/dialogs/host.ts` (`mountDialog(api, component, opts)`, placement `inline|centered|auto`, `boundedHeight`, focus lease, `blocked` metadata); tests cover inline at 80×24, centered at 200×50, auto choosing inline only when content fits, blocked status while waiting, and release on close.
- [x] 2.3 Switch the hub to the dialog host — replace the hard-coded `overlay: true` wrapper in `packages/settings/src/index.ts`; keep drafts, discard confirmation, lease and blocked checks; verify `settings-hub-lifecycle` and `settings-hub-input` tests pass in both placements.
- [x] 2.4 Owner contract v2 with legacy adapters — `packages/settings/src/owners/v2.ts` and `legacy.ts` (version negotiation, `HubRow`, registration/disposal, duplicate-owner refusal); tests cover legacy `local-settings-hub:atelier:v1`/`helpers:v1` adaptation and refusal when two v2 owners claim a section.
- [x] 2.5 New owner sections — the hub gains UI/Ask/Search/Automode/Subagents tabs, renders v2 owner rows with a per-tab handoff, and refuses to invent a second store; tests cover tabs, owner rows, unavailable handoffs and native-tab isolation. Each package registers its own rows in its group (3.6, 4.6, 5.7, 6.13).
- [x] 2.6 Port the self-contained small extensions — `misc` (queue-status, session-defaults), `clipboard`, `diff-review`, `pringled`, `prompt-stash` with their tests and `abortableUi` in shared; 152 tests, CI green, doctor clean. The panel-coupled three (`todo`, `workers`, `lens`) move to 6.14 because they register with the Atelier panel/diagnostics contract.

## 3. Ask

- [x] 3.1 Question core — `packages/ask/src/core.ts` (form state machine over `single|multi|text`, custom answer, notes, per-question skip) and `queue.ts` (ordering, defer, exactly-once delivery); tests cover partial answers, skips, notes and duplicate-delivery refusal.
- [x] 3.2 Legacy contract adapter — `packages/ask/src/tools/ask-user-question.ts` implements the current schema, 1–4 questions, 2–4 options, 16/60-char limits, reserved labels, all documented error codes and the exact envelope strings; fixtures copied from the current docs; tests assert each envelope and error.
- [x] 3.3 Rich ask tool — `packages/ask/src/tools/ask-user.ts` adds `background`, `timeoutSeconds` + `fallback`, statuses `submitted|cancelled|unavailable|invalid|queued|deferred|expired`, with the delivered text; the tool layer wires `pi.sendUserMessage(..., { deliverAs: "followUp" })` in 3.4; tests cover background return, timeout expiry, key-press cancelling the clock, deferred delivery and a no-UI host returning `unavailable` without hanging.
- [x] 3.4 Placement, focus and overflow — route forms through `mountDialog` with inline default; tests assert the form stays within 80×24, scrolls with 4 questions × 4 long options, pauses the composer visibly, and restores focus and draft.
- [x] 3.5 Migration and consumer compatibility — `migrate` removes `pi-ask-user` and `rpiv-ask-user-question`; add a single-registration guard; integration test drives the permissions relay with `ask_user_question` and asserts the same result shape; update `docs/ask.md`; verify `doctor` reports one provider.

## 4. Automode

- [x] 4.1 Rules and protected paths — `packages/automode/src/rules.ts` (parse, precedence deny > protected > allow > unresolved, invalid rule refuses evaluation) and `protected-paths.ts`; table tests cover allow+deny, invalid rule, workspace path, unresolved path, every protected location, and the non-interactive policy denying unresolved calls without waiting.
- [x] 4.2 Classifier adapter — `packages/automode/src/classifier.ts` sends only command and tool/path metadata to the configured decision model, applies safe/unsafe/uncertain thresholds, and maps model failure to `ask`; tests use a fake model and assert payload exclusion, threshold behaviour and failure-to-ask.
- [x] 4.3 Approval dialog — move the current dialog (`allow once`, `always allow` with scope, `deny`, `inspect`, `Other`, notes, size limit) into `packages/automode/src/dialog.ts` on the dialog host; tests cover exact-call approval, note return, oversized note refusal, inspect navigation and narrow-width stacking.
- [x] 4.4 Relay, audit and status — port the child relay and stale-decision suppression, write bounded JSONL to `~/.pi/agent/pi-ano/logs/automode.jsonl`, expose the `permissions` status key; tests cover a child decision returning to the child, a stale envelope being discarded, and log rotation.
- [x] 4.5 Migration and docs — `migrateLegacyPermissions` converts a previous `permissions` config and leaves the old file readable; document "not a sandbox", protected paths and the non-interactive policy in `docs/automode.md`; verify `doctor` reports one gate and a fail-closed evaluation when the rule file is corrupt.
- [x] 4.6 Register the automode settings owner — `packages/automode/src/settings.ts` contributes mode, classifier, protected-path and audit rows on the Automode tab with a `/automode` handoff.
- [x] 4.7 Assemble the gate host — `packages/automode/src/index.ts` hooks `tool_call`, evaluates rules then classifier, opens the dialog on the shared host, applies session grants, writes the audit, publishes the status key, and denies unresolved calls in non-interactive runs; tests drive a fake host through allow/deny/ask/remember/fail-closed.

## 5. Search

- [x] 5.1 Tool and provider interface — `packages/search/src/tool.ts` accepts exactly one of `query|urls|ref` with `scope`, `recency`, `domains`, `effort`, and rejects ambiguity; `providers/index.ts` defines the shared provider interface; tests cover validation and every input mode.
- [x] 5.2 Keyless web with fallback and citations — `providers/exa.ts`, `providers/duckduckgo.ts`, `cache.ts`, result references and inline budget; recorded fixtures only; tests cover primary failure → fallback, all-fail structured error, cache hit, citation resolution and ref re-read.
- [x] 5.3 Code scope — `providers/grepapp.ts`, `providers/sourcegraph.ts`, repository qualifier handling, path/line context and documentation labelling; tests assert repository scoping and unsupported-qualifier reporting.
- [x] 5.4 Reader — `reader.ts` with readable/raw modes, size and content-type limits, GitHub and PDF handling, Jina fallback; tests cover blocked direct fetch, oversized page truncation with marker, and the reader named in the result.
- [x] 5.5 Ranking, settings and migration — optional decision-model ranking off by default, flagged-result marking, `/search` settings command, import of `web-search.json` provider order and fetch defaults; tests cover ranking unavailable → unranked notice, and migration preserving order.
- [x] 5.6 Remove `pi-web-access` and verify references — removed by `migrate --apply`; `search` returns live results.
- [x] 5.7 Register the search settings owner — `packages/search/src/settings.ts` contributes provider order, credentials pointer, budget and ranking rows on the Search tab with a `/search` handoff.

## 6. UI

- [x] 6.1 Pane adapter — `packages/ui/src/pane/{contract,adapter}.ts` composes the host render with a left or right column from the persisted `side` setting, mounts/leases/disposes, restores original methods, and falls back to a widget drawer when the contract is absent; fixtures for 1.7 and 1.8; tests assert mount, resize, dispose restoration and fallback selection.
- [x] 6.2 Surface registry — `packages/ui/src/surfaces/registry.ts` with independent header, footer, editor, sidebar, tool-cards and transcript ownership, native fallback and deterministic conflict resolution; tests cover sidebar-only ownership, another extension claiming a surface, and disable restoring native.
- [x] 6.3 Panel stack — port the Atelier panels into `packages/ui/src/panels/` (activity, context, todos, workspace, usage, subagents, tools, alerts, diagnostics) as pure render over data providers; tests cover collapse/expand state, per-panel scroll limits and bounded height.
- [x] 6.4 Status row and permission badge — `packages/ui/src/status.ts` maps real stream and tool events to Ready/Working/Thinking/Replying/Running tools, owns the configurable working indicator and stops it on completion or cancel, reads the `permissions` status key, and preserves native UI when the host lacks the row; tests cover transitions, indicator shutdown and badge policy readout.
- [x] 6.5 Transcript — `packages/ui/src/transcript/` groups calls with durations and edit counts, preserves failed exit code and first error line, truncates long output with a marker, keeps expanded scroll position, and renders diff cards with syntax highlighting; tests cover each.
- [x] 6.6 Themes and media — `packages/ui/src/theme/` applies the host theme and Slate-style palettes with cache invalidation; `media.ts` previews image tokens with Kitty/iTerm2 and a text fallback plus open/copy actions; tests cover theme repaint, light appearance, hover preview and no-graphics fallback.
- [x] 6.7 Action registry, shortcuts and focus — `packages/ui/src/input/` gives every action an id, default key, command and mouse region, detects binding conflicts, and enforces one focus lease released on hide/dispose; tests assert keyboard-only completion of every mouse action and that dialogs outrank the sidebar.
- [x] 6.8 Responsive modes, toggle and drawer — `packages/ui/src/modes.ts` implements mode A default, focused below the width floor, wide above it, explicit pin override, the sidebar toggle and persisted width presets, and the narrow drawer with numbered jumps and pin; tests cover 80/120/200 columns, resize, pin/unpin, width persistence, drawer selection and the widget fallback when the pane contract is absent.
- [x] 6.9 Subagent fleet and drill-in — `packages/ui/src/subagents/{rpc,fleet,drill-in}.ts` uses the documented event-bus RPC and events, renders queued/running/done/failed/stopped, supports steer, follow-up, resume, interrupt and confirmed stop, and returns without touching the main session; tests use a fake RPC and cover capability absence → read-only.
- [x] 6.10 Performance budget — `tests/perf/` measures startup, p95 frame and idle CPU on Pi-Bolt 1.4.0 non-JIT with a long-session fixture; record the budget in `docs/performance.md`; verify the harness fails when the fixture exceeds it.
- [x] 6.11 Merge map — `docs/ui-merge-map.md` traces every Atelier and Slate feature to its new module and records the parity checklist.

- [x] 6.12 Port the owner and lifecycle hub tests — the hub lifecycle suite (`packages/settings/test/hub-lifecycle.test.ts`) covers busy refusal, dialog-host opening, lease release and session resets; owner rows are covered by the ask/automode/search/ui owner tests. The Atelier preview tests are obsolete for read-only owners.
- [x] 6.13 Register the UI settings owner — `packages/ui/src/settings.ts` contributes sidebar side/width/visibility, panel, dialog-placement, transcript and theme rows on the UI tab with a `/ui settings` handoff.
- [x] 6.14 Port the panel-coupled extensions — move `todo`, `workers` and `lens` once the UI panel/diagnostics contract exists; replace the Atelier `registerSidebarPanel`, `routeDiagnosticsWidget` and rpiv-todo deep imports with the new contract; verify their existing suites pass.

## 7. Configuration, consolidation and integration

- [x] 7.1 Rewrite settings and consolidate packages — capability map, one provider per job, per-package config under `~/.pi/agent/pi-ano/`, remove or disable duplicates, keep skills and agents untouched; verify `doctor` exits 0 and reports the map.
- [x] 7.2 Rollback — migration dry run, timestamped backup, `revert` exercised once and snapshotting the replaced file.
- [x] 7.3 Docs, ledger and upstream check — install, host matrix, capability map, settings, ask, automode, search, UI, migration, `upstream/ledger.yaml`, per-package `UPSTREAM.md` and `scripts/check-upstream.ts` (lists upstream changes since the pinned revision, read-only); verify every documented command runs as written on a clean agent dir and the upstream check runs offline.
- [x] 7.4 Host integration matrix — run the full suite and doctor on Pi 1.8.0 and Pi-Bolt 1.4.0, including `pi-bolt compile` with the packages, the keyless search smoke test and the perf budget; record results in `docs/verification.md`.

- [x] 7.5 Cut over from the replaced packages — `pi-ano migrate` removes the replaced sources and adds the pi-ano packages; the generic guide is `docs/migration.md`.

- [x] 7.6 Finish Pi-Bolt verification — compiled the packages into Pi-Bolt 1.4.0 (pringled excluded), and the compiled JIT-off executable renders the sidebar; startup timings recorded in `docs/verification.md`.

- [x] 7.7 Add MCP management to the hub — an MCP tab lists servers from the Pi, project and shared config files and hands off to `/mcp` for add/sign-in/remove; unreadable configs and a missing adapter degrade safely.

- [x] 7.8 Background jobs in the hub — Jobs tab lists pi-background-tasks via the host EventBus v1, refreshes, stops an exact task and stops all running tasks; tests drive a fake service.
- [x] 7.9 Document screenshots — headless pty captures rendered to PNG (`scripts/capture_tui.py`, `scripts/ansi2png.py`) and embedded in the README and modules documentation.

- [x] 7.10 Automode relay — `automode/src/relay-server.ts` serves the authenticated socket, generates the child carrier, registers required child extensions, forwards child decisions and questions, and the parent answers through the same dialog and ask form. Ask registers both tools; socket round-trip tests pass.

## Workflow follow-up

- Archive the change after review and the host matrix pass.
- Verify the archived specs and the doctor output match the capability map.
