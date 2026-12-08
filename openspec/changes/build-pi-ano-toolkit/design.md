# Design

## Context

See `proposal.md` for motivation and `specs/*/spec.md` for the behaviour contracts. The constraints that shape the approach:

- Hosts. Pi 1.8.0 is the target; Pi-Bolt 1.4.0 embeds Pi 1.7.0. Pi-Bolt runs extensions compiled or loaded at runtime; with the default non-JIT build, runtime extensions are transpiled by jiti per start and interpreted. `pi-bolt compile` can compile installed extensions in, but requires static imports, embedded assets, host modules as peers, and light factories. A rich sidebar is the riskiest workload on that build.
- Public API. Pi exposes `ctx.ui.custom()` components with keyboard and mouse handling, surface factories for header/footer/editor, `setWidget`, overlays with handles, `MouseRegion`, and theme tokens. There is no public side-by-side split-pane API: pi-atelier composites the TUI render itself through adapters and private symbols. That technique is what makes a real sidebar possible, and it is also the main version-drift risk.
- Existing assets. pi-atelier already implements panels, activity row, permission badge, diagnostics lease and mouse/keyboard navigation. A `settings-hub` extension already implements a contract-based settings surface with owner events, drafts, lease rules, responsive layout and tests. A `permissions` extension already implements the human approval dialog, notes, inspect and the managed-child relay. These are ports, not rewrites.
- Integrations. `pi-subagents` 0.90.0 documents an in-process event-bus RPC (`status`, `steer`, `resume`, `interrupt`, `stop`, `cost`), child events, and type-only imports. Other installed packages that read widgets, status keys, themes or the ask tool (for example `pi-lens`, `pi-powerline-footer`, `pi-background-tasks`) must keep working.
- Environment. Bun 1.4.5 is the primary toolchain; Node and npm are the fallback.

## Goals / Non-Goals

**Goals:**
- One owned repository whose packages install from a checkout or from npm.
- One active provider per capability, with a doctor that proves it.
- Behaviour preserved for existing integrations, including the ask contract and the permission relay.
- A merged UI that is a real merge, not two themes fighting: Atelier panels and status plus Slate chrome, one action registry, one dialog host.
- Bounded, measurable render cost on the Pi-Bolt non-JIT build.
- A migration that is reversible without hand-editing files.

**Non-Goals:**
- Editing, vendoring or forking Pi itself.
- Supporting Pi below 1.7.
- A web or GUI front end.
- Reimplementing Pi built-ins (diff review, model picker, permissions core).
- Porting every upstream theme, or every Slate feature not named in the spec.
- Making the pane adapter a general-purpose layout engine.

## Decisions

### D1 — Strangler migration, not a big-bang rewrite

Move code into packages first, preserve behaviour, then replace each capability behind a stable contract. The previous tools stay installed until their replacement passes a parity checklist, then are removed.

*Alternatives:* rewrite everything against a new API and cut over at the end (higher risk, no rollback point); keep loose local extensions and only reorganise (no ownership, no dual-host support).

### D2 — New layered UI package built from both references

Three layers: a host adapter, a pane layer, and surface/panel components. Atelier contributes the panel stack, activity row, permission badge, diagnostics lease and input leasing. Slate contributes surface ownership, grouped tool cards, diff cards, working indicator, theme picker, media preview and shortcuts. The merge is traced feature-by-feature in `docs/ui-merge-map.md` so parity is checkable.

*Alternatives:* fork pi-atelier (inherits its upstream release cadence and private-symbol coupling wholesale); adopt Slate and bolt panels on (no settings hub, no diagnostics lease, and Slate owns surfaces we want to keep native by default).

### D3 — Bun-first tooling

`bun install`, `bun test`, `bunx tsc` for the dist build, `bun run` scripts. npm is a fallback only when Bun lacks a capability. Node compatibility of emitted JS is still required, because Pi and Pi-Bolt may run under Node or Bun. No Bun-only runtime APIs in shipped code.

*Alternatives:* npm workspaces with Node's test runner (works, but slower); a bundler (esbuild/tsup) for dist (extra dependency; `tsc` gives types and plain ESM with no bundling step).

### D4 — Build required, dist not committed

`dist/` is gitignored. `bun run build` emits ESM plus declarations; packaging checks refuse a package whose dist entry is missing. Published tarballs include `dist/`. Pi local installs never run install scripts, so the repository owns this check.

*Alternatives:* commit dist (zero-step install, noisy diffs and stale artifacts); publish-only builds (local install impossible).

### D5 — Pane adapter isolated behind a contract with a guaranteed fallback

`ui/pane` owns the only version-sensitive rendering code: a mount/hide/resize/dispose contract implemented over the host TUI's render composition. It carries adapter fixtures for 1.7 and 1.8 shapes, a lease that restores the original methods on dispose, and a capability probe, with a persisted left/right side. When the contract is unavailable, the sidebar degrades to a `setWidget` column/drawer.

*Alternatives:* only use widgets (no real sidebar); patch Pi (out of scope: extensions only); depend on pi-atelier (not a library).

### D6 — One dialog host, inline by default

`ui/dialogs` renders all owned dialogs through one component and chooses placement: `inline` (non-overlay custom screen above the composer, composer visibly paused), `centered` (overlay with the current hub geometry), or `auto` (inline when the viewport fits the dialog's minimum content height). Per-dialog overrides are stored; third-party dialogs are untouched. Dialogs declare `blocked` metadata so terminals show Pi as waiting.

*Alternatives:* keep every dialog centered (hides the transcript the question is about); render everything inline regardless of size (unusable for the settings hub at narrow heights); let each dialog choose independently (inconsistent and untestable).

### D7 — Migrate the settings hub, do not rewrite it

The `settings-hub` extension becomes the `settings` package: its view, layout, contracts, drafts, lease logic and tests move over. The host wrapper switches from a hard-coded centered overlay to the dialog host. An owner contract v2 with version negotiation replaces the Atelier-specific events; adapters keep legacy events working during migration and are deleted afterwards. New owner sections: UI, Ask, Search, Automode, Subagents. Existing owner rows (models, tools, theme) keep their handoff commands.

*Alternatives:* build a new settings surface (loses proven layout, drafts, lease and tests); keep the hub as a separate extension outside pi-ano (two owners, two stores).

### D8 — Ask: one core, two tool contracts

One form/queue core; `ask_user_question` is a faithful adapter of the current rpiv contract (schema, limits, reserved labels, error codes, envelope text); `ask_user` is the richer tool (background, timeout, fallback, queue, notes, statuses). Answers waiting for the next turn are delivered with `pi.sendUserMessage(..., { deliverAs: "followUp" })`. Exactly one provider registers each name; migration removes the old packages.

*Alternatives:* replace the old tool outright (breaks permission relays, skills and other callers); keep two vendors (the current duplication).

### D9 — Automode: merge permissions into a gate

Pipeline: deterministic rules → non-overridable protected paths → optional classifier → human dialog. The existing approval dialog (allow once, always allow with scope, deny, inspect, revise, notes, relay) stays as the human layer. The classifier is optional, metadata-only, thresholded, and can only auto-allow; failure asks. The status key stays `permissions` so the powerline `guard` item keeps working. Audit log is bounded JSONL.

*Alternatives:* adopt `@gagansd/pi-automode` (loses the relay, notes and child ownership); extend the current permissions policy without rules (no automode behaviour).

### D10 — Search: own implementation, upstream-inspired

One `search` tool (web, code, both, URLs, refs) with provider adapters behind one interface. Keyless defaults: Exa with DuckDuckGo fallback for web, grep.app and Sourcegraph for code, direct reader with Jina fallback. Optional Brave, GitHub token, Context7 and a ranking model. Results carry source and references; cache is TTL-bounded; provider payloads are query and URL only. The upstream packages are tracked in the ledger, not depended on.

*Alternatives:* depend on `@gagansd/pi-web-search` (rejected: owned packages preferred, upstream still tracked); keep `pi-web-access` (one-tool-per-job and its four tool names are not the target contract).

### D11 — Subagent view through the documented RPC, with a read-only fallback

The fleet panel and drill-in subscribe to `pi-subagents` child/status events and call its event-bus RPC: `status` for fleet and targeted transcript, `steer` and `resume` for messages, `interrupt`/`stop` with confirmation. Nothing imports package internals; a `ping` capability check gates controls. Without the package, the view renders recorded run details read-only. Leaving the view never stops a run.

*Alternatives:* register an external inspector pane (opens Herdr/tmux, not in-TUI); scrape child session files only (no steering, no live state); depend on `pi-subagents` at runtime (creates a hard package dependency and breaks when it is disabled).

### D12 — Capability probe, not version branching

`shared/host` probes once per session and exposes a capability object: host name/version, mode, fullscreen, surface factories, overlay handle bounds, mouse, theme tokens, subagent RPC availability. Features ask the capability object. Version-specific adapters live only in `ui/pane` and `shared/host`.

*Alternatives:* compare version strings at each call site (fragile and duplicated); assume the newest host (breaks Pi-Bolt).

### D13 — Overflow is a shared primitive

Every render path uses Pi's `visibleWidth`, `truncateToWidth`, `sliceByColumn` and `wrapTextWithAnsi`, plus our `fitLine`, `truncateWithMarker` and `boundedHeight` helpers. Dialogs compute height as `min(content, viewport - chrome)` and scroll internally. Tests assert no line exceeds the width for CJK, emoji, combining marks and long unbroken tokens, at widths 40/60/80/120/200 and heights 8/24/50.

*Alternatives:* per-component ad hoc truncation (the current failure mode); rely on terminal wrapping (breaks borders, hit-testing and alignment).

### D14 — Package layout and naming

npm-ready names under `@anorebel/`, one package per capability plus `shared`. The meta package `@anorebel/pi-ano` depends on the siblings; locally, workspace resolution supplies them. `pi.manifest` points at `dist/index.js`; themes are Pi theme JSON; no other runtime assets.

*Alternatives:* one mega package (no partial installs, one version for everything); unscoped names (no ownership on npm).

### D15 — Doctor and the capability map

`pi-ano doctor` is the executable form of the capability map: installed versions, duplicate providers, registered tool names, command and key conflicts, status keys, config validity, host version and fallbacks. It exits non-zero on conflicts. Migration writes the map; docs render it.

*Alternatives:* documentation only (drifts); runtime warnings only (missed until something breaks).

## Architecture

```
pi-ano/
├─ packages/
│  ├─ pi-ano/          CLI: install, doctor, migrate, revert
│  ├─ shared/          host probe, config store, paths, status keys, logging, overflow primitives
│  ├─ ui/              pane adapter, surfaces, panels, transcript, dialogs, input, theme
│  ├─ search/          search tool, providers, reader, cache, ranking
│  ├─ ask/             question core, ask_user, ask_user_question adapter
│  ├─ automode/        rules, protected paths, classifier, approval dialog host, audit
│  ├─ settings/        migrated settings hub + owner contract v2
│  ├─ todo/ workers/ pringled/ prompt-stash/ lens-panel/ diff-review/ clipboard/
├─ docs/               install, capability map, ui merge map, migration, upstream index
├─ upstream/           ledger.yaml + per-package UPSTREAM.md
├─ tests/              shared harness (fake TUI, fixtures, render assertions)
└─ openspec/
```

Data flow: host events → `shared/host` and per-package session adapters → panel/transcript/dialog state → pure render functions → surface adapters. Input flows the other way through one action registry (`ui/input`) that owns focus leases and dispatches to panels, dialogs or commands.

Config: one JSON file per package under `~/.pi/agent/pi-ano/`, validated on read, written atomically with `.bak`, never shared with another package's file. Legacy files are imported once and left in place for rollback.

## Risks / Trade-offs

- **TUI internals drift between 1.7 and 1.8** → one adapter module, fixtures for both shapes, capability probe, widget fallback, and an integration test that mounts the pane on both hosts.
- **Pi-Bolt non-JIT interprets runtime JS** → ship plain ESM, keep factories light, precompute panel data on events rather than in render, enforce a perf budget (startup ≤ +80 ms over no-extension; p95 frame ≤ 12 ms on the recorded long-session fixture; idle CPU ≈ 0).
- **Settings hub coupling** → port its tests first; adapt legacy owner events rather than editing consumers; keep drafts and lease semantics in the host wrapper.
- **Ask contract drift** → fixtures copied from the current schema docs; assert exact envelope strings and error codes; a single-registration check in doctor.
- **Automode false confidence** → "not a sandbox" in docs and the dialog, fail-closed evaluation, protected paths not overridable, classifier cannot deny or approve on its own.
- **Subagent RPC absence or change** → capability-gated controls, read-only fallback, no dependency on its internals.
- **Migration damage to settings** → dry run, timestamped backups, idempotent plan, and a revert command that snapshots the current file before restoring.
- **Duplicate providers during coexistence** → migration disables the old ones; doctor fails on conflicts; the ask and settings providers refuse to start with two owners.
- **Overflow regressions** → shared primitives plus snapshot matrix at 40/60/80/120/200 columns and 8/24/50 rows, including CJK, emoji and unbroken tokens.
- **Search provider changes** → provider interface, recorded fixtures, graceful fallback, and a doctor check that reports which keyless sources answered last.
- **Bun-only assumptions** → CI runs the built packages under Node as well; no Bun globals in shipped code; npm fallback documented.

## Migration Plan

1. Scaffold the repo, build, install and doctor; no behaviour change yet.
2. Port `settings-hub`, `todo`, `workers`, `pringled`, `prompt-stash`, `lens`, `diff-review`, `clipboard-preview` and the two small extensions into packages, porting their tests unchanged.
3. Ship `ask` with both contracts; then remove `pi-ask-user` and `rpiv-ask-user-question`.
4. Ship `automode` with the permission relay, child carrier and question forwarding.
5. Ship `search`; remove `pi-web-access` once the doctor reports no dangling references.
6. Ship `ui` with surfaces limited to sidebar and tool cards; enable grouped transcript and dialogs when the parity checklist passes; then remove pi-atelier.
7. `pi-ano migrate --apply` consolidates `settings.json`; run doctor, and exercise revert once in a test profile.

Rollback: `pi-ano revert` restores the newest settings backup and keeps the replaced file as a `-pre-revert` snapshot. Each phase is independently revertible.

## Open Questions

- Exact shape of the Pi-Bolt `piBolt.packages` overlay: verify empirically on 1.4.0; the fallback is the shared `packages` list, which the design already assumes.
- Whether Pi-Bolt 1.4.0 compiles the pane adapter without changes: verify with `pi-bolt compile`; the fallback is runtime loading, and the perf budget is measured on the non-JIT build either way.
- Which Slate palettes beyond Catppuccin and Tokyo Night are worth porting: decide after the theme picker ships, without changing the architecture.
