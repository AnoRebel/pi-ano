# Capability map

One active provider per capability; `pi-ano doctor` fails on duplicates. Skills and agents stay
outside pi-ano.

| Capability | Package | Replaces |
|---|---|---|
| Terminal UI, dialogs, panels | `@anorebel/pi-ano-ui` (incl. the panel sources) | pi-atelier, pi-slate |
| Settings workspace (incl. Models, Tools, MCP, Jobs, Sessions) | `@anorebel/pi-ano-ui` (settings hub) | — |
| Ask the human | `@anorebel/pi-ano-automode` (ask) | pi-ask-user, rpiv-ask-user-question |
| Permission gate | `@anorebel/pi-ano-automode` | pi-automode |
| Search and reading | `@anorebel/pi-ano-search` | pi-web-access, pi-web-search |
| Background shell jobs (`background` tool, `/bg`, `/jobs` dock, run timeouts), queue/footer status, session defaults | `@anorebel/pi-ano-misc` | `pi-background-tasks` |
| Clipboard preview | `@anorebel/pi-ano-ui` (clipboard) | — |
| Diff review (built-in overlay, or your formatter such as delta / diff-so-fancy, or a viewer app such as lazygit / tig / hunk) | `@anorebel/pi-ano-ui` (diff review) | — |
| Named sessions that message each other (`/rename`, `/tell`, `/sessions`, `sessions` tool) | `@anorebel/pi-ano-misc` | pi-intercom |
| Feedback helpers | `@anorebel/pi-ano-misc` (pringled) | — |
| Prompt stash | `@anorebel/pi-ano-ui` (prompt stash) | — |
| Subagents (`subagent` tool: parallel runs, chains, workflows, acceptance gates, built-in agents, web research agents, `/council` with Fusion purposes, missions, `/goal`, `/btw` side questions, attested runs, detached runs, schedules, forked context, agent memory, worktrees, messages, fleet, `subagents:rpc:v1`) | `@anorebel/pi-ano-subagents` | pi-subagents (inactive while pi-subagents is installed; `pi-ano migrate` swaps them) |
| Reviewable memory (`/sleep`; optional, off by default) | `@anorebel/pi-ano-misc` (memory) | pi-sleep-agent (a TypeScript port; uninstall it first, both register `/sleep`) |
| Install, doctor, migration | `@anorebel/pi-ano` | — |

Optional integrations, used when installed and never required: `pi-subagents` (subagents panel
and child approval relay, in place of `@anorebel/pi-ano-subagents`), `pi-lens` (diagnostics panel), `pi-background-tasks` (Jobs tab rows; pi-ano-misc has its own),
`pi-powerline-footer` (reads the `permissions` status key).

Upstream sources and licenses are listed in `upstream/ledger.yaml`.
