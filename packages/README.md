# pi-ano packages

[pi-ano](https://github.com/AnoRebel/pi-ano) is seven packages for Pi Coding Agent. Five are Pi
packages you install with `pi install npm:@anorebel/pi-ano-<name>`; each holds one or more
extensions, and any one extension can be switched off on its own (see
[Turning one extension off](#turning-one-extension-off)). `shared` is a library only, and `pi-ano`
is the command-line tool that installs the rest. `ui`, `automode` and `search` also export their
modules as libraries, on npm and JSR.

| Package | Kind | What it does |
|---|---|---|
| [`@anorebel/pi-ano`](pi-ano/README.md) | CLI | `pi-ano install`, `doctor`, `migrate` and `revert`: installs the extensions and moves settings off the packages they replace. |
| [`@anorebel/pi-ano-shared`](shared/README.md) | Library | Per-package config files under `~/.pi/agent/pi-ano/`, dialog placement, the settings-owner contract (`registerOwner`), ANSI-safe overflow helpers, host probe and packaging checks. |
| [`@anorebel/pi-ano-ui`](ui/README.md) | Extensions + library | Sidebar (split column or widget), panel stack, activity status, tool cards, palettes, `/ui`, and the dialog host the other packages open their forms in. Also: the [`/settings-hub`](ui/README.md#settings-hub) with its General, Models, Tools, MCP, Jobs and Sessions tabs; the [TODOS, SUBAGENTS and DIAGNOSTICS panels](ui/README.md#todos-subagents-and-diagnostics-panels) fed by rpiv-todo, pi-ano-subagents or pi-subagents, and pi-lens; the [clipboard image preview](ui/README.md#clipboard-image-preview); the [prompt stash](ui/README.md#prompt-stash) (`alt+s`, `/stash`); and [`/diff`](ui/README.md#diff-review) review. |
| [`@anorebel/pi-ano-automode`](automode/README.md) | Extensions + library | Permission gate on every tool call: rules, protected paths, optional classifier, approval dialog, audit log, `shift+tab` mode cycling, subagent relay. Also the [`ask_user` and `ask_user_question` tools](automode/README.md#ask-the-user-ask_user): question forms, background questions, timeouts with a fallback. |
| [`@anorebel/pi-ano-search`](search/README.md) | Extension + library | `search` tool for the web, public code and URLs, with fallback providers, a cache, result references and optional ranking. |
| [`@anorebel/pi-ano-subagents`](subagents/README.md) | Extension | `subagent` tool: fresh sessions, inspect or edit, run in parallel (1–4), chained, or as saved workflows with acceptance gates; built-in agents (including web `researcher` and `evidence-auditor` through pi-ano-search); `/council`; missions; detached runs that outlive Pi and schedules; forked-context children; per-agent memory, skills and extensions; background runs that survive `/reload`; worktree isolation with merge-back; nesting; messages between agents; a run guard; templates run by external agents over ACP (Claude Code, OpenCode, Gemini CLI); live cards, `@name` mentions and a Pi-style conversation viewer; `/btw` side questions kept out of the main agent's context; `/goal` goals with a confirmed plan, a progress line and an optional final audit; a fleet view; pi-subagents' `subagents:rpc:v1` and delegation API. Stays inactive when pi-subagents is installed. |
| [`@anorebel/pi-ano-misc`](misc/README.md) | Extensions | `background` tool for shell jobs that survive Pi quitting and wake the agent when they end, with a `/jobs` dock, a footer segment and a JOBS panel; long `bash` commands that move to the background; named sessions that message each other (`/rename`, `/tell`); queue status key; opt-in environment defaults (`session-defaults.json`). Also the [pringled helpers](misc/README.md#pringled-helpers) (`/feedback` browser review, `/recap`, `/heads-up`, `/next`) and [memory](misc/README.md#memory), off by default: reviewable memory ported from pi-sleep-agent, with `/sleep`. |

Until 0.18 the hub, the panels, clipboard, prompt-stash and diff-review were separate packages
(`@anorebel/pi-ano-settings`, `-panels`, `-clipboard`, `-prompt-stash`, `-diff-review`), as were ask
(`-ask`), pringled (`-pringled`) and memory (`-memory`). Their commands, settings, config files and
session data are unchanged; `pi-ano migrate` replaces their entries in `settings.json` with the
packages above. Those eight names stay on npm and JSR at 0.17.0, deprecated.

### Turning one extension off

Pi loads every extension a package lists, unless a filter on its entry in `settings.json` (or
`pi config`) leaves one out. Paths are relative to the package:

```json
{ "source": "npm:@anorebel/pi-ano-ui", "extensions": ["-dist/prompt-stash/index.js"] }
```

| Package | Extension files |
|---|---|
| `ui` | `dist/hub/index.js` (settings hub), `dist/extension.js` (UI), `dist/clipboard/index.js`, `dist/diff-review/index.js`, `dist/prompt-stash/index.js`, `dist/panel-sources/todo.js`, `dist/panel-sources/workers.js`, `dist/panel-sources/lens.js` |
| `automode` | `dist/ask/index.js` (ask), `dist/index.js` (automode) |
| `misc` | `dist/background.js`, `dist/queue-status.js`, `dist/session-defaults.js`, `dist/sessions/index.js`, `dist/pringled/index.js`, `dist/memory/index.js` |
| `search`, `subagents` | `dist/index.js` |

Keep the settings hub on if you want the other packages' tabs. Install `automode` before `ui` in
`settings.json` (as `pi-ano install` and `migrate` do), so the permission gate sees each tool call
before the tool cards do.

## How they connect

Solid arrows are `@anorebel/*` dependencies in each `package.json`. Dashed arrows are runtime
connections over Pi's event bus or session data, between packages or between extensions inside one
package: neither side imports the other, and each side keeps working when the other is switched
off.

```mermaid
flowchart LR
  subgraph cli[CLI]
    piano["pi-ano"]
  end
  subgraph lib[Library]
    shared["shared"]
  end
  subgraph uipkg["ui package"]
    ui["ui"]
    hub["settings hub"]
    panels["panel sources"]
    clipboard["clipboard"]
    diff["diff-review"]
    stash["prompt-stash"]
  end
  subgraph autopkg["automode package"]
    automode["automode"]
    ask["ask"]
  end
  subgraph miscpkg["misc package"]
    misc["background, sessions, queue status, session defaults"]
    pringled["pringled"]
    memory["memory"]
  end
  search["search"]
  piasub["subagents"]
  subgraph third[Other Pi extensions]
    todo["rpiv-todo"]
    subagents["pi-subagents"]
    lens["pi-lens"]
    jobs["pi-background-tasks"]
    mcp["pi-mcp-adapter"]
    queue["queue extension"]
  end

  piano --> autopkg & search & shared
  uipkg --> shared
  autopkg --> shared & uipkg
  search --> shared
  miscpkg --> shared & uipkg
  piasub --> shared

  panels -. "pi-ano:panel:register:v1" .-> ui
  piasub -. "pi-ano:subagents:runs:v1" .-> panels
  automode -. "required child extension registry" .-> piasub
  ui & ask & automode & search & misc & pringled & memory & piasub -. "pi-ano:settings-owner:register:v1" .-> hub
  diff & stash & pringled & memory -. "local-permissions:ui-lease" .-> hub
  automode -. "relayed ask_user_question" .-> ask
  automode -. "required child extension registry" .-> subagents
  todo -. "rpiv-todo-state entries, todo results" .-> panels
  subagents -. "subagents:rpc:v1" .-> panels
  lens -. "pilens:diagnostics" .-> panels
  jobs -. "host EventBus v1" .-> hub
  mcp -. "/mcp handoff" .-> hub
  queue -. "queue-steer:state" .-> misc
```

- **Panels → UI.** The UI listens on `pi-ano:panel:register:v1` from load time. The panel sources
  register their `todos`, `subagents` and `diagnostics` contributions on each `session_start`, and the
  sidebar draws them in place of its built-in placeholders. Without the UI extension, registration is
  a no-op.
- **Settings owners → hub.** `ui`, `ask`, `automode`, `search`, `misc` (Jobs), `pringled` (Helpers),
  `memory` and `subagents` each register a settings owner on `pi-ano:settings-owner:register:v1` at
  `session_start`, through `registerOwner` in `shared`; the hub shows a tab only for owners that
  registered. Without the hub, registration fails quietly and each extension keeps its own command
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
