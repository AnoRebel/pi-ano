# pi-ano packages

[pi-ano](https://github.com/AnoRebel/pi-ano) is fifteen packages for Pi Coding Agent. Thirteen are Pi
extensions you install with `pi install npm:@anorebel/pi-ano-<name>`. `shared` is a library only, and
`pi-ano` is the command-line tool that installs the rest. The extensions that other packages build
on (`ui`, `settings`, `ask`, `automode`, `search`) also export their modules as libraries, on npm and
JSR.

| Package | Kind | What it does |
|---|---|---|
| [`@anorebel/pi-ano`](pi-ano/README.md) | CLI | `pi-ano install`, `doctor`, `migrate` and `revert`: installs the extensions and moves settings off the packages they replace. |
| [`@anorebel/pi-ano-shared`](shared/README.md) | Library | Per-package config files under `~/.pi/agent/pi-ano/`, dialog placement, the settings-owner contract, ANSI-safe overflow helpers, host probe and packaging checks. |
| [`@anorebel/pi-ano-ui`](ui/README.md) | Extension + library | Sidebar (split column or widget), panel stack, activity status, palettes, `/ui`, and the dialog host the other packages open their forms in. |
| [`@anorebel/pi-ano-settings`](settings/README.md) | Extension + library | `/settings-hub`, one tabbed settings screen. Other packages add tabs by registering a settings owner. Ships the General, Models, Tools, MCP and Jobs tabs. |
| [`@anorebel/pi-ano-ask`](ask/README.md) | Extension + library | `ask_user_question` and `ask_user` tools: question forms, background questions, timeouts with a fallback. |
| [`@anorebel/pi-ano-automode`](automode/README.md) | Extension + library | Permission gate on every tool call: rules, protected paths, optional classifier, approval dialog, audit log, `shift+tab` mode cycling, subagent relay. |
| [`@anorebel/pi-ano-search`](search/README.md) | Extension + library | `search` tool for the web, public code and URLs, with fallback providers, a cache, result references and optional ranking. |
| [`@anorebel/pi-ano-subagents`](subagents/README.md) | Extension | `subagent` tool: fresh sessions, inspect or edit, run in parallel (1–4), chained, or as saved workflows with acceptance gates; built-in agents (including web `researcher` and `evidence-auditor` through pi-ano-search); `/council`; missions; detached runs that outlive Pi and schedules; forked-context children; per-agent memory, skills and extensions; background runs that survive `/reload`; worktree isolation with merge-back; nesting; messages between agents; a run guard; templates run by external agents over ACP (Claude Code, OpenCode, Gemini CLI); live cards, `@name` mentions and a Pi-style conversation viewer; `/btw` side questions kept out of the main agent's context; `/goal` goals with a confirmed plan, a progress line and an optional final audit; a fleet view; pi-subagents' `subagents:rpc:v1` and delegation API. Stays inactive when pi-subagents is installed. |
| [`@anorebel/pi-ano-panels`](panels/README.md) | Extension | Todos, subagents and diagnostics sidebar panels, fed by rpiv-todo, pi-ano-subagents or pi-subagents, and pi-lens. |
| [`@anorebel/pi-ano-misc`](misc/README.md) | Extension | `background` tool for shell jobs that survive Pi quitting and wake the agent when they end, with a `/jobs` dock, a footer segment and a JOBS panel; queue status key and opt-in environment defaults (`session-defaults.json`). |
| [`@anorebel/pi-ano-clipboard`](clipboard/README.md) | Extension | Preview of a pasted clipboard image above the composer. |
| [`@anorebel/pi-ano-diff-review`](diff-review/README.md) | Extension | `/diff`: Git changes overlay with a file list and diff, and "ask about this file". |
| [`@anorebel/pi-ano-pringled`](pringled/README.md) | Extension | `/feedback` browser review of local changes, and the `/recap`, `/heads-up`, `/next` helpers. |
| [`@anorebel/pi-ano-prompt-stash`](prompt-stash/README.md) | Extension | `alt+s` and `/stash`: save drafts and restore them from a searchable picker. |
| [`@anorebel/pi-ano-memory`](memory/README.md) | Extension + library | Optional, off by default. Reviewable memory ported from pi-sleep-agent: captures while you work, consolidates in the background (current model, a chosen model or a CLI), injects approved and provisional memory; `/sleep` review, promote, refuse, doctor, mine. |

## How they connect

Solid arrows are `@anorebel/*` dependencies in each `package.json`. Dashed arrows are runtime
connections over Pi's event bus or session data: neither side imports the other, and each side
keeps working when the other is not installed.

```mermaid
flowchart LR
  subgraph cli[CLI]
    piano["pi-ano"]
  end
  subgraph lib[Library]
    shared["shared"]
  end
  subgraph ext[Extensions]
    ui["ui"]
    settings["settings"]
    ask["ask"]
    automode["automode"]
    search["search"]
    panels["panels"]
    piasub["subagents"]
    misc["misc"]
    pringled["pringled"]
    stash["prompt-stash"]
    memory["memory"]
    clipboard["clipboard"]
    diff["diff-review"]
  end
  subgraph third[Other Pi extensions]
    todo["rpiv-todo"]
    subagents["pi-subagents"]
    lens["pi-lens"]
    jobs["pi-background-tasks"]
    mcp["pi-mcp-adapter"]
    queue["queue extension"]
  end

  piano --> automode & search & shared
  ui --> shared
  settings --> shared & ui
  ask --> shared & ui & settings
  automode --> shared & settings & ui & ask
  search --> shared & settings
  panels --> shared & ui
  misc --> shared
  stash --> shared
  pringled --> settings
  memory --> shared & ui

  panels -. "pi-ano:panel:register:v1" .-> ui
  piasub -. "pi-ano:subagents:runs:v1" .-> panels
  automode -. "required child extension registry" .-> piasub
  ui & ask & automode & search & pringled & memory & piasub -. "pi-ano:settings-owner:register:v1" .-> settings
  diff & stash & pringled & memory -. "local-permissions:ui-lease" .-> settings
  automode -. "relayed ask_user_question" .-> ask
  automode -. "required child extension registry" .-> subagents
  todo -. "rpiv-todo-state entries, todo results" .-> panels
  subagents -. "subagents:rpc:v1" .-> panels
  lens -. "pilens:diagnostics" .-> panels
  jobs -. "host EventBus v1" .-> settings
  mcp -. "/mcp handoff" .-> settings
  queue -. "queue-steer:state" .-> misc
```

- **Panels → UI.** The UI listens on `pi-ano:panel:register:v1` from load time. `panels` registers
  its `todos`, `subagents` and `diagnostics` contributions on each `session_start`, and the sidebar
  draws them in place of its built-in placeholders. Without the UI, registration is a no-op.
- **Settings owners → hub.** `ui`, `ask`, `automode`, `search` and `memory` each register a settings owner on
  `pi-ano:settings-owner:register:v1` at `session_start`; the hub shows a tab only for owners that
  registered. Without the hub, registration fails quietly and each package keeps its own command
  (`/ui`, `/ask-settings`, `/automode`, `/search`, `/sleep`).
- **Automode → ask.** Automode answers `ask_user_question` calls relayed from subagents with ask's
  form, and child sessions get a forwarding `ask_user_question` tool. It registers its child
  carrier through pi-subagents' global registry
  (`Symbol.for("pi-subagents.required-child-extensions.v1")`), without importing pi-subagents.
  `subagents` reads the same registry and loads those carriers, plus automode itself, into each
  child, so a child's approvals and questions reach the owning session.
- **Providers → panels.** The todos panel replays rpiv-todo's `rpiv-todo-state` session entries
  (or its last `todo` tool result). The subagents panel takes the runs `subagents` pushes on
  `pi-ano:subagents:runs:v1`; when pi-subagents is the provider instead, it polls its
  `subagents:rpc:v1` status RPC after its change events. The diagnostics panel listens for pi-lens's
  `pilens:diagnostics` event.
- **Dialog leases.** `diff-review`, `prompt-stash`, `pringled` and the settings hub announce open
  dialogs on `local-permissions:ui-lease`. The hub won't open over another owner's dialog, and
  pringled's helpers stay quiet while one is open.
- **Status keys.** Automode publishes `permissions` (read by pi-powerline-footer), the UI
  publishes `pi-ano`, misc publishes `queue-steer`, prompt-stash publishes `prompt-stash`.

## More

- [Installation](https://github.com/AnoRebel/pi-ano/blob/main/docs/installation.md)
- [Module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md): every file and what it owns
- [Capability map](https://github.com/AnoRebel/pi-ano/blob/main/docs/capability-map.md) and [migration](https://github.com/AnoRebel/pi-ano/blob/main/docs/migration.md)
