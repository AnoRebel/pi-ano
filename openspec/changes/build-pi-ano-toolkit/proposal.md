# Proposal

## Why

A typical Pi setup grows by accretion: many packages with overlapping, partly disabled duplicates; locally patched copies of UI extensions kept in dotfiles; and several different vendors supplying the UI, search, ask and permission layers. Nothing is owned in one place, no test or version matrix covers the hosts, and the setup cannot be reproduced or rolled back as a unit.

The opportunity is a single owned toolkit (pi-ano) that keeps the working behaviour, fixes the duplication, and runs unchanged on both supported hosts: Pi 1.8.0 and Pi-Bolt 1.4.0 (which embeds Pi 1.7.0).

## What Changes

- Create the pi-ano repository: a workspaces monorepo of Pi packages, installable from a checkout with `pi install ./…` / `pi-bolt install ./…` and from npm as `@anorebel/pi-ano-*`, laid out so `git:` installs need no restructuring.
- Build a terminal UI package: a merged pi-atelier + pi-slate sidebar (panel stack, status row, settings hub, diagnostics, grouped tool cards, working indicator, theme picker, media previews, shortcuts, surfaces) with a sidebar toggle, keyboard paths for every action, and mouse/touch click and wheel support. Mode A (full workbench) is the default; focused and wide modes follow terminal state and can be pinned.
- Add one dialog host for every dialog the toolkit owns: inline above the composer by default, centered overlay or auto as a setting, with per-dialog overrides. Third-party dialogs keep their own placement.
- Add an in-place subagent view: the SUBAGENTS panel lists queued, running, done, failed and stopped runs; opening one shows its live transcript and accepts steer, follow-up, resume, interrupt and stop, with a safe return to the main session.
- Port an existing settings hub rather than writing a new one: keep its tabs, owner contract, per-tab drafts, lease rules and tests, add the new UI, ask, search, automode and subagent owners, and let the hub render inline or centered.
- Treat overflow as a requirement: bounded dialog heights, internal scrolling, labeled truncation, visible-column measurement for wide characters and emoji, and no clipped frames at any supported width.
- Build a web-search package: one `search` tool covering web, code and URL reading; keyless defaults with optional provider keys; citations, caching, recency/domain filters, optional ranking.
- Build an ask package: `ask_user` (background, timeout, fallback, queue/defer, notes) plus a compatibility alias for the existing `ask_user_question` contract that skills, permission relays and other packages already call.
- Build an automode package by merging a human-approval permissions extension with automode behaviour: allow/deny command and path rules, protected-path blocks, optional safety classifier, and every unresolved call routed to the human approval dialog.
- Package the small extensions (`settings-hub`, `todo`, `workers`, `pringled`, `prompt-stash`, `lens` adapter, `diff-review`, `clipboard-preview`, `queue-status`, `session-defaults`) as pi-ano packages so no shipped code lives in `agent/extensions`.
- **BREAKING** for adopters: `pi-ano migrate` consolidates `~/.pi/agent/settings.json` to one tool per job and one install source per tool, removing the packages pi-ano replaces. Skills and agents stay outside pi-ano.
- Dual-host support: prebuilt JavaScript entry points, no runtime TypeScript transpile requirement, static imports, Pi host packages as `peerDependencies`, light factories, and `pi-bolt compile`-compatible packaging; measured on Pi-Bolt's non-JIT build.
- Bun-first repository tooling: `bun install`, `bun test`, `bunx tsc` for the dist build, with npm only where Bun is missing a capability.
- Keep an upstream ledger for `GaganSD/coding-agent-toolkit` (pi-slate, pi-web-search, pi-ask, pi-automode), `pi-atelier`, `pi-web-access`, `rpiv-ask-user-question` and `pi-subagents`, so upstream fixes and ideas can be adopted deliberately.

## Capabilities

### New Capabilities

- `packaging`: monorepo layout, package manifests, prebuilt-dist entry points, dual-host (Pi / Pi-Bolt) loading and compile compatibility, install and rollback, test matrix, upstream tracking.
- `ui`: the terminal interface — panel stack, status/activity row, grouped transcript, themes, media previews, shortcuts, surface ownership, responsive modes, the dialog host (inline/centered/auto), the settings workspace, the subagent fleet and drill-in, keyboard and mouse behaviour, overflow and degradation when a host lacks a capability.
- `web-search`: the `search` tool contract, provider routing, keyless defaults, code scope, URL reader, ranking, caching, citations and failure behaviour.
- `ask`: the `ask_user` tool contract and the `ask_user_question` compatibility contract, background/timeout/fallback/queue behaviour, answer and cancellation shape, and consumer compatibility.
- `automode`: command and path rule evaluation, protected paths, classifier thresholds, approval dialog and human-only decisions, audit log, and fail-closed behaviour.
- `config`: one-tool-per-job package selection, settings and config-file layout, migration and rollback, and documentation of the resulting setup.

### Modified Capabilities

None. This repository starts with no existing specs.

## Impact

- `~/.pi/agent/settings.json` (package list) and the per-package config files under `~/.pi/agent/pi-ano/`.
- Packages that this replaces: `pi-atelier`, `pi-web-access`, `pi-ask-user`, `rpiv-ask-user-question`.
- Installed packages that consume the ask tool, permission relay, widgets, status keys and themes must keep working, e.g. `pi-subagents`, `pi-lens`, `pi-powerline-footer`, `pi-background-tasks`.
- Distribution: npm and JSR under the `@anorebel` scope, plus local installs from a checkout.
- Host compatibility: Pi 1.8.0 and Pi-Bolt 1.4.0 (Pi 1.7.0 API). Features added after Pi 1.7.0 must be capability-detected.
- pi-subagents 0.90.0 as an optional integration: its event-bus RPC (`status`, `steer`, `resume`, `interrupt`, `stop`, `cost`) and child events drive the subagent view; absence degrades to read-only.
