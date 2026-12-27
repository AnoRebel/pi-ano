# pi-ano

[![npm](https://img.shields.io/npm/v/@anorebel/pi-ano?label=npm)](https://www.npmjs.com/org/anorebel)
[![JSR](https://jsr.io/badges/@anorebel/pi-ano)](https://jsr.io/@anorebel)
[![CI](https://github.com/AnoRebel/pi-ano/actions/workflows/ci.yml/badge.svg)](https://github.com/AnoRebel/pi-ano/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![pi-ano sidebar and status row](docs/images/ui-default.png)

A toolkit of extensions for Pi Coding Agent: one package per capability (UI, settings hub, ask,
automode, search and more). Runs on Pi 1.11 and Pi-Bolt 1.7 (Pi 1.7 API floor). Nothing here
patches Pi.

Each package has its own README; [packages/README.md](packages/README.md) shows how they fit together.

## Install

Install only the packages you want:

```bash
pi install npm:@anorebel/pi-ano-automode
pi install npm:@anorebel/pi-ano-ui
```

Or install every published extension package at once with the CLI:

```bash
bunx @anorebel/pi-ano install
```

From a checkout, install the packages by path instead:

```bash
bun install && bun run build
bun run pi-ano install:local
```

Both CLI installs back up `~/.pi/agent/settings.json` first. Restart Pi or `/reload` afterwards.
See [docs/installation.md](docs/installation.md); coming from other Pi extensions, see
[docs/migration.md](docs/migration.md).

## Packages

| Package | What it owns |
|---|---|
| `@anorebel/pi-ano` | `pi-ano` CLI: install, doctor, settings migration, revert |
| `@anorebel/pi-ano-shared` | config store, overflow/ANSI primitives, host probe, display model, dialog placement, settings-owner contract |
| `@anorebel/pi-ano-ui` | pane/sidebar, status row (token rate, MCP activity), tool cards (diffs, grouped reads), image tokens, themes, modes, dialog host; the settings hub (owner registry, native Models/Tools/MCP/Jobs/Sessions tabs); todo/subagents/diagnostics panels; clipboard image preview; prompt stash; `/diff` review (optional delta/diff-so-fancy formatting or a lazygit/tig/hunk handoff) |
| `@anorebel/pi-ano-automode` | rule gate, protected paths, classifier, approval dialog, relay, audit; `ask_user`, legacy `ask_user_question`, forms and queue |
| `@anorebel/pi-ano-search` | `search` tool: web, code, URL reader, cache, ranking |
| `@anorebel/pi-ano-subagents` | `subagent` tool: parallel runs, chains and saved workflows, built-in agents (web research too), `/council` (plain or Fusion-style: blind scoring, repair, merge), missions, detached and scheduled runs, forked context, worktrees, messages between agents, run guard, external agents over ACP (Claude Code, OpenCode, Gemini CLI); live cards and `@name` mentions; `/btw` side questions the agent never sees; `/goal` goals you plan, confirm and track above the input; `/subagents` fleet; pi-subagents' extension API; inactive while pi-subagents is installed |
| `@anorebel/pi-ano-misc` | `background` tool: shell jobs that outlive Pi and wake the agent when they end, `/jobs` dock (Shift+↓ from an empty input), footer segment, JOBS panel; long `bash` commands move to the background when you send a message; `/rename`, `/tell` and a `sessions` tool so open Pi sessions can message each other; queue status key, session defaults; pringled feedback and helper commands (`/feedback`'s browser review is an optional ~195 MB add-on: `pi-ano feedback install`); memory, off by default: reviewable memory (capture → consolidate → you approve), `/sleep`; port of pi-sleep-agent |

Each package holds one or more extensions; switch any one off with a filter in `settings.json`
(see [packages/README.md](packages/README.md#turning-one-extension-off)). Until 0.18 the settings
hub, panels, clipboard, prompt-stash, diff-review, ask, pringled and memory were packages of their
own; `pi-ano migrate` moves your settings over, and their config files stay as they are.

`shared` is a library dependency of the others; you never install it on its own.

## Commands

| Command | Use |
|---|---|
| `/settings-hub` | settings: General, Appearance, Models, Tools & safety, MCP, Jobs, Sessions (with session hoarder), and owner tabs that are installed |
| `/ui` | `side`, `width`, `mode`, `pane`, `palette`; applies live |
| `/automode` | gate status and `on/off/allow-all/revoke-session` |
| `shift+tab` | cycle automode Strict → Ask risky → Allow all |
| `/search` | search provider/cache summary |
| `/ask-settings` | ask summary |
| `/mcp` | MCP panel (servers, sign-in, add/remove) |
| `/stash` | prompt stash |
| `/bg`, `/jobs` | start a background job; the jobs dock (`/jobs clear` deletes finished ones) |
| `/rename`, `/tell`, `/sessions` | name this session; message another open Pi session; list them |
| `/subagents`, `/council`, `/btw`, `/goal` | sub-agent fleet, councils, side questions, goals |

While the agent works, Enter sends your message as soon as its current step lets go: waits end, and a
running `bash` command goes on as a background job. Esc, then sending, interrupts the agent instead. See
[Long `bash` commands](packages/misc/README.md#long-bash-commands-move-to-the-background).

Pi binds `shift+tab` to thinking-level cycling and skips extension shortcuts on that key. To
use the automode cycle, move `app.thinking.cycle` elsewhere in `~/.pi/agent/keybindings.json`:

```json
{ "app.thinking.cycle": "alt+shift+a" }
```

See [docs/automode.md](docs/automode.md).

## Session defaults

`@anorebel/pi-ano-misc` can give extensions an environment baseline. Write
`~/.pi/agent/pi-ano/session-defaults.json` (or `$PI_CODING_AGENT_DIR/pi-ano/…`):

```json
{ "env": { "SOME_EXTENSION_FLAG": "0" } }
```

A variable already set in your shell always wins; a malformed file is ignored.

## Recovery switches

- `PI_ANO_DISABLE_UI=1 pi` starts without mounting the sidebar/status.
- `/ui pane widget` falls back from the split column to panels above the editor.
- `pi -ne` starts without extensions when a broken extension blocks every run.
- `bunx @anorebel/pi-ano revert` (or `bun run pi-ano revert` in a checkout) restores the newest
  `settings-*` backup (never UI/config files).
- `bunx @anorebel/pi-ano doctor` reports host floor, settings and config problems (in a checkout,
  `bun run pi-ano doctor` also checks packaging).

## Development

```bash
bun install
bun run ci          # build + packaging check + tests + render budget
bun run pack        # pack every public package into .packs/
bun run perf        # render budget, see docs/performance.md
bun run upstream:check --offline
```

Releasing: see [.changeset/README.md](.changeset/README.md).

## Documentation

- [Installation](docs/installation.md), [Migrating from other Pi extensions](docs/migration.md)
- [Capability map](docs/capability-map.md), [Modules](docs/modules.md)
- [UI merge map](docs/ui-merge-map.md), [Verification](docs/verification.md), [Performance and context cost](docs/performance.md)
- [Ask](docs/ask.md), [Automode](docs/automode.md), [Search](docs/search.md)

## Security

Report vulnerabilities privately; see [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE). The prompt stash (in `@anorebel/pi-ano-ui`), `@anorebel/pi-ano-subagents`
and memory (in `@anorebel/pi-ano-misc`, a port of pi-sleep-agent) keep their upstream MIT notices
([packages/ui/licenses/prompt-stash-LICENSE](packages/ui/licenses/prompt-stash-LICENSE),
[packages/subagents/LICENSE](packages/subagents/LICENSE), [packages/misc/licenses/memory-LICENSE](packages/misc/licenses/memory-LICENSE)). Upstream
credits are in [upstream/ledger.yaml](upstream/ledger.yaml).
