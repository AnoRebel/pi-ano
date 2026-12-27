# Installation

Requirements: Pi 1.x from 1.7 (tested on Pi 1.11) or Pi-Bolt 1.4+ (tested on 1.7.2, built on Pi 1.11), with `pi` on your `PATH`. The CLI
and a checkout build need Bun ≥ 1.4 (Node ≥ 22 works as a fallback for the built CLI).

## From npm

One package at a time:

```bash
pi install npm:@anorebel/pi-ano-<name>   # automode, search, ui, misc or subagents
```

Install `automode` before `ui`, so the permission gate sees each tool call first. Each package
holds several extensions (`ui` includes the settings hub, panels, clipboard preview, prompt stash
and diff review; `automode` includes ask; `misc` includes the pringled helpers and memory); switch
one off with a filter, see
[Turning one extension off](../packages/README.md#turning-one-extension-off). Coming from 0.17 or
earlier, see [migration.md](migration.md#from-pi-ano-017-or-earlier-fifteen-packages).

Every extension package at once (`automode`, `search`, `ui`, `misc` and `subagents`; memory, in
`misc`, stays off until you enable it):

```bash
bunx @anorebel/pi-ano install
bunx @anorebel/pi-ano install --feedback   # plus /feedback's browser review add-on (~195 MB)
```

Installed size: about 25 MB for the packages. `/feedback`'s browser review (pi-feedback's difit:
mermaid, react, express…) is an optional ~195 MB add-on, installed with `--feedback`,
`pi-ano feedback install`, the Helpers tab of `/settings`, or when the first `/feedback` offers it.
`pi-ano feedback remove` deletes it. A checkout has it already as a dev dependency.

## From a checkout

```bash
git clone https://github.com/AnoRebel/pi-ano.git && cd pi-ano
bun install
bun run build
bun run pi-ano doctor          # packaging, host floor, settings, configs
bun run pi-ano install:local   # installs every package that declares a pi extension, by path
```

Run from a checkout, `install` and `install:local` both install by path. Set `PI_ANO_ROOT` to
point the CLI at a checkout elsewhere.

Every CLI install backs up `~/.pi/agent/settings.json` to `~/.pi/agent/pi-ano/backups/` before
running `pi install` for each package. Restart or `/reload` afterwards.

Installing from one source replaces pi-ano entries from another, so each package loads once: a
checkout install removes `npm:@anorebel/pi-ano-*` entries and entries pointing at other clones, and
an npm install removes checkout paths. Other packages in `settings.json` are left alone, and
`pi-ano revert` restores the previous list.

`subagents` and the npm `pi-subagents` package both provide a `subagent` tool. With both installed,
pi-subagents wins and `subagents` stays inactive (no tool, command or skill). To switch, run
`pi-ano migrate --apply`, which removes `npm:pi-subagents` after a backup (`pi-ano revert` brings
it back), or remove it yourself with `pi remove npm:pi-subagents`. The
[subagents README](../packages/subagents/README.md#replacing-pi-subagents) compares the two feature
by feature. Extensions written for pi-subagents' `subagents:rpc:v1` and delegation events work
with either.

Detached sub-agent runs (`detach`, missions run detached, schedules) start a headless Pi with only
the package's runner extension (`dist/runner.js`): `pi -p --no-session --no-extensions … -e
runner.js`. It is the same program as the running Pi (Node or Bun plus its script, or a compiled
`pi`/`pi-bolt`); set `runner.command` in `~/.pi/agent/pi-ano/subagents.json` (for example
`["pi"]`) if that guess is wrong for your install. Runners keep a heartbeat, exit when their work
settles or at their deadline, and are listed by `/subagents doctor`.

## Where things live

`~/.pi/agent` is Pi's agent directory; `PI_CODING_AGENT_DIR` overrides it.

| Thing | Path |
|---|---|
| Per-package config | `~/.pi/agent/pi-ano/<package>.json` |
| Dialog placement | `~/.pi/agent/pi-ano/dialogs.json` |
| Automode audit | `~/.pi/agent/pi-ano/logs/automode.jsonl` |
| Subagent templates (override the built-in agents by name) | `~/.pi/agent/subagent-templates/*.md`, `<project>/.pi/subagent-templates/*.md` (trusted projects) |
| Subagent workflows | `~/.pi/agent/subagent-workflows/*.md`, `<project>/.pi/subagent-workflows/*.md` (trusted projects) |
| Subagent settings and profiles | `~/.pi/agent/pi-ano/subagents.json` (legacy `minimalSubagents` in `settings.json` is read when it is missing) |
| Subagent reports and transcripts | `~/.pi/agent/pi-ano/subagents/` |
| Detached runners (job, status, reports, transcripts, control files, runner log) | `~/.pi/agent/pi-ano/subagents/runners/<id>/` (`/subagents cleanup` removes delivered ones older than 7 days) |
| Subagent missions, schedules and agent memory | `~/.pi/agent/pi-ano/subagents/missions/`, `schedules/`, `memory/<project>/<agent>.md` |
| Subagent worktrees | `~/.pi/agent/pi-ano/subagents/worktrees/` (removed by `merge` `apply` or `discard`) |
| Background jobs (settings; logs) | `~/.pi/agent/pi-ano/jobs.json`; `~/.pi/agent/pi-ano/jobs/<project-hash>/<id>/` |
| Messages between Pi sessions (setting; inboxes) | `~/.pi/agent/pi-ano/sessions.json`; `~/.pi/agent/pi-ano/sessions/` |
| Settings backups | `~/.pi/agent/pi-ano/backups/settings-*.json` |
| `/feedback` browser review add-on | `~/.pi/agent/pi-ano/vendor/feedback/` |
| Keybindings (Pi) | `~/.pi/agent/keybindings.json` |

## CLI

Use `bunx @anorebel/pi-ano <command>` from npm, or `bun run pi-ano <command>` in a checkout.

| Command | Use |
|---|---|
| `install` | install every extension package (from npm, or by path in a checkout) |
| `install:local` | install every extension package of a checkout by path |
| `install --feedback` | also install `/feedback`'s ~195 MB browser review add-on |
| `feedback install\|remove\|status` | manage that add-on (npm from `PATH`, into `~/.pi/agent/pi-ano/vendor/feedback`) |
| `doctor` | host floor, settings duplicates and local package paths that no longer exist, config parse; workspace packaging too in a checkout |
| `migrate` | dry-run settings migration; `--apply` writes with a backup (checkout only); see [migration.md](migration.md) |
| `revert` | restore the newest `settings-*` backup; the current file is kept as `settings-*-pre-revert.json` |

## Startup recovery

- `PI_ANO_DISABLE_UI=1 pi` skips the sidebar/status mount.
- `/ui pane widget` switches from the split column to panels above the editor.
- `pi -ne` starts without extensions when a broken extension blocks every run.
- `revert` restores settings and, if that migrate run parked it, the legacy permissions extension; it never deletes config files.
- To remove a package: `pi remove npm:@anorebel/pi-ano-<name>` (or the path it was installed from).
