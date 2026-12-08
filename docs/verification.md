# Verification

## Local

```bash
bun run ci        # build + packaging + tests + render budget
bun run pi-ano doctor
```

Last run: build clean, packaging clean, **456 tests pass, 1 skipped / 69 files**, perf inside budget
(transcript p95 0.21 ms, panels 0.29 ms, pane 0.75 ms). Doctor: workspace, host floor,
settings and configs pass on Pi 1.8.0.

## Pi-Bolt 1.4.0 (Pi 1.7.0)

```bash
pi-bolt --version   # 1.7.0 (Pi-Bolt 1.4.0, linux-x64, JIT off)
pi-bolt doctor
PI_CODING_AGENT_DIR=<temp-dir> pi-bolt compile --list
```

`compile --list` discovered 13 extension entries from the packages (settings, ask, automode,
search, ui, misc ×2, clipboard, diff-review, prompt-stash, panels ×3). Known limitations:

- `pringled` is passed over by `pi-bolt compile` because two `cose-base` copies resolve to
  different folders; it still loads at runtime.
- A full `pi-bolt compile` build now succeeds for the packages (except `pringled`, excluded) and
  the compiled executable renders the sidebar. Startup timings on the compiled, JIT-off build:
  createAgentSessionRuntime 711 ms, extension factories TOTAL 562 ms, total 720 ms.
- Pi-Bolt reports Pi 1.7.0, below the installed Pi 1.8.0; the packages target the 1.7 floor
  and no 1.8-only API is used without a probe.

## Live UI (fallback)

The UI extension mounts the panel stack as a widget above the editor and the activity line under
`pi-ano`, driven by `tool_execution_start/end`, `agent_start` and `agent_settled`. This works on
Pi 1.8 and Pi-Bolt without owning the host render.

## Experimental side column

`/ui pane column` (the default, persisted as `"pane": "column"`) mounts a non-capturing overlay
on the chosen edge and reserves that column in the host render. `/ui pane widget` is the fallback.
Changing side, width, mode or pane remounts the UI immediately; no restart needed.
The column mount is exercised by unit tests with a fake TUI; physical-terminal checks follow the
checklist in `docs/ui-merge-map.md`.

## Subagent package decision

The subagent integration targets `pi-subagents` 0.90.0 (Nicobailon), not `@gagansd/pi-subagents`. The GaganSD package
offers run/list/status/resume/steer/stop and an inspect view, but it has no required-child-extension
registry and no EventBus RPC; its README states print/RPC hosts are unsupported. Automode needs the
required-child registry to relay child approvals, so the GaganSD package cannot replace it yet.
Automode no longer imports `pi-subagents` at all: it uses the versioned `globalThis` registry.

## Not yet verified

- Physical-terminal visuals (mouse, images, themes) need a human check.
- The side column on every terminal: if it misbehaves, `/ui pane widget` uses the widget fallback.
