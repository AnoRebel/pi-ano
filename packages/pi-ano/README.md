# @anorebel/pi-ano

The [pi-ano](https://github.com/AnoRebel/pi-ano) command-line tool. It installs every pi-ano
extension into Pi in one step and checks an install. From a checkout it can also migrate your Pi
settings off the packages pi-ano replaces, and revert that migration.

![pi-ano CLI](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/cli.png)

## Install

Run it without installing:

```bash
bunx @anorebel/pi-ano install
```

Or install it globally (`npm install -g @anorebel/pi-ano`) and run `pi-ano <command>`. It needs
Bun ≥ 1.4 or Node ≥ 22, and `pi` on your `PATH`.

## Commands

| Command | Use |
|---|---|
| `install` | Backs up `~/.pi/agent/settings.json`, then runs `pi install` for every extension package: `settings`, `ask`, `automode`, `search`, `ui`, `misc`, `clipboard`, `diff-review`, `pringled`, `prompt-stash`, `panels`. From npm it installs the published packages; in a checkout, the local ones by path. |
| `install:local` | Installs every package of a checkout that declares a Pi extension, by path. |
| `install --feedback` | Also installs `/feedback`'s browser review add-on (below). Without it, `install` prints one line saying the add-on is available. |
| `feedback install\|remove\|status` | The optional browser review add-on for pringled's `/feedback`: pi-feedback's difit, about 195 MB, in `~/.pi/agent/pi-ano/vendor/feedback`. Runs `npm` from your `PATH`; never registered as a Pi package. Pi picks the change up without a reload. |
| `doctor` | Checks the host version floor (Pi 1.7.0), duplicate package sources and powerline status keys in `settings.json`, local package paths there that no longer exist, and that every pi-ano config parses; in a checkout, also that the packages are packaging-clean. Default when no command is given. |
| `migrate [--apply]` | Dry run by default. Removes the packages pi-ano replaces, adds the checkout's packages by path, converts old permissions and web-search configs, and parks the legacy permissions extension. `--apply` writes, with a backup. Checkout only. |
| `revert` | Restores the newest `settings-*` backup (the current file is kept as `settings-*-pre-revert.json`) and the parked permissions extension, if that run parked one. |

Installing from one source drops pi-ano entries from another (npm entries for a checkout install,
other checkout paths for an npm install), so each package loads once; other packages are left
alone. Backups go to `~/.pi/agent/pi-ano/backups/`. Restart Pi or `/reload` after installing.

Installed size: the pi-ano packages and their dependencies take about 25 MB. The browser review
add-on is about 195 MB more, so it is installed only on request.

Environment: `PI_ANO_ROOT` points the CLI at a checkout elsewhere; `PI_CODING_AGENT_DIR` replaces
`~/.pi/agent`; `PI_CODING_AGENT_VERSION` overrides the version `doctor` reads from `pi --version`.

## How it connects

`migrate` uses [`@anorebel/pi-ano-automode`](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme)'s
`migrateLegacyPermissions` and [`@anorebel/pi-ano-search`](https://github.com/AnoRebel/pi-ano/tree/main/packages/search#readme)'s
web-search import; both write only when the new config does not exist yet. Config paths come from
[`@anorebel/pi-ano-shared`](https://github.com/AnoRebel/pi-ano/tree/main/packages/shared#readme).

See [installation](https://github.com/AnoRebel/pi-ano/blob/main/docs/installation.md) and
[migration](https://github.com/AnoRebel/pi-ano/blob/main/docs/migration.md).

MIT License
