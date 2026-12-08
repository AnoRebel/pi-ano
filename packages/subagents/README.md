# @anorebel/pi-ano-subagents

A lean `subagent` tool for Pi Coding Agent. One call runs 1–4 tasks, each in a fresh Pi session
inside the same process, in `inspect` mode (read-only) or `edit` mode (shell and write). The agent
wakes once per run with every report; a question from a sub-agent wakes it at once.

## Install

```bash
pi install npm:@anorebel/pi-ano-subagents
```

Run `/reload`. Needs Pi 1.x in interactive (TUI) mode. `pi-ano install` includes it, and
`pi-ano migrate` swaps `npm:pi-subagents` for it (see [Replacing pi-subagents](#replacing-pi-subagents)).

## Use

Ask in plain language ("run a security reviewer and a test writer in parallel"). The agent calls:

```json
{ "action": "run", "tasks": [
  { "template": "security-reviewer", "task": "Review src/auth for the token refresh change" },
  { "mode": "edit", "name": "test-writer", "role": "Write tests only. Never change src/.", "task": "Cover src/parser/escape.ts" }
] }
```

- **Actions**: `run`, `list` (templates and their folders), `status`, `stop`, `resume` (a run that
  failed on a transient provider error, from its saved transcript), `steer`, `followUp`, `reply`.
- **Roles**: no fixed roles ship. A task carries inline `role` text, a saved `template`, or both.
  Templates are Markdown files in `~/.pi/agent/subagent-templates/` or, in a trusted project,
  `<project>/.pi/subagent-templates/`. The bundled `subagents` skill shows the agent when to split
  work and how to check results, and its `template.md` is a starter to copy.
- **`/subagents`** lists runs and opens one: steer, reply, follow up, stop, details. Below the
  editor, a roster shows live runs; Down at the editor edge moves into it (when no other extension
  owns the editor).
- Sub-agents get the instruction files (`AGENTS.md`) and settings, but no history, user
  extensions, skills or MCP, and cannot start other sub-agents. `edit` mode has your OS
  permissions; it is not a sandbox. Two `edit` tasks cannot share a Git workspace: use worktrees.
- A run stops after 30 minutes. `minimalSubagents` in Pi's settings sets `timeoutMs` (up to 6
  hours), `maxConcurrent` (1–4) and `maxRuns` (per session, up to 256). Reports, transcripts and
  metadata are kept under `~/.pi/agent/minimal-subagents/`.

## With automode and ask

When [automode](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme)'s relay is
running in the owning session, each sub-agent also loads the carriers automode registers in the
shared child-extension registry, and automode itself. Every tool call of a sub-agent is then
approved in the owning session's dialog (with no routine allowances outside the workspace), and the
sub-agent gets `ask_user_question`, which opens the
[ask](https://github.com/AnoRebel/pi-ano/tree/main/packages/ask#readme) form in the owning
session. Without automode, sub-agents run without approvals and ask the agent, not you, through
`contact_agent`.

## Sidebar

The [SUBAGENTS panel](https://github.com/AnoRebel/pi-ano/tree/main/packages/panels#readme) lists
this package's runs. It publishes `pi-ano:subagents:runs:v1` (`{ version: 1, sessionId, runs: [{ id,
name, state, startedAt, endedAt? }] }`) at session start, on every change and in answer to
`pi-ano:subagents:runs:request:v1` (`{ version: 1, sessionId }`). It also publishes the generic
`pi:background-tasks` snapshot (live runs only, `source: "pi-ano-subagents"`).

## Replacing pi-subagents

Only one `subagent` tool can be loaded. If [`npm:pi-subagents`](https://www.npmjs.com/package/pi-subagents)
is installed, this package registers no tool, command or skill and stays inactive, so nothing
breaks. `pi-ano migrate` removes `npm:pi-subagents` from `settings.json` (after a backup;
`pi-ano revert` restores it). What carries over and what does not:

| pi-subagents | Here |
|---|---|
| `subagent` tool, parallel tasks | Yes: 1–4 tasks per run, more runs as needed |
| Builtin agents (`scout`, `reviewer`, `worker`, `oracle`, …) | Templates you or the agent write; the starter has worker and reviewer archetypes |
| Read-only vs editing children | `inspect` / `edit` modes |
| Per-agent model and thinking | Per task or template (`model`, `thinking`), within the session's model scope |
| Steer, follow up, stop, resume, inspect a child | `steer`, `followUp`, `stop`, `resume`, `/subagents` |
| Child asks the parent | `contact_agent`; `ask_user_question` through automode's relay |
| Approvals in children (automode relay) | Yes, same registry |
| SUBAGENTS panel | Yes, through `pi-ano:subagents:runs:v1` |
| Background / detached runs, `bg_wait`, missions, schedules | No: runs live in the owning session; reload or exit cancels them |
| Chains, scripted workflows, `/council`, prompt shortcuts | No |
| FleetView, `/subagents-fleet`, watchdog, doctor, profiles | No (`/subagents` roster and thread only) |
| `subagents:rpc:v1` and the delegation API for other extensions | No (display-only events above) |
| Recursive delegation, worktree creation | No: children cannot delegate; create worktrees yourself |
| Print, RPC and headless modes | No: interactive Pi only |

## Provenance

Adapted from [pi-subagents](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents)
by GaganSD (`@gagansd/pi-subagents` 0.1.0, commit `38e7ec23c85b670bc0e45190222abee098ad3bc5`).
Upstream copyright and MIT license are retained in `LICENSE`.

Local changes: registers at `session_start` and only when pi-subagents is absent; the skill
(`subagents`) is offered through `resources_discover` on the same condition; children load the
owner's required child extensions and automode; the run list is published for the SUBAGENTS
panel; template frontmatter uses Pi's own parser (no `yaml` dependency); Bun hosts are allowed.
Tests: `bun test packages/subagents`.

MIT License
