# Migrating from other Pi extensions

pi-ano replaces a few popular packages with one provider per capability. Running two providers
of the same tool or status key at once causes duplicate registrations, so remove the old one
when you add its replacement.

| Package you may have | Replaced by |
|---|---|
| `npm:pi-atelier` | `@anorebel/pi-ano-ui` (+ `@anorebel/pi-ano-panels`) |
| `npm:pi-web-access` | `@anorebel/pi-ano-search` |
| `npm:pi-ask-user` | `@anorebel/pi-ano-ask` |
| `npm:@juicesharp/rpiv-ask-user-question` | `@anorebel/pi-ano-ask` (same `ask_user_question` contract) |
| `npm:pi-subagents` | `@anorebel/pi-ano-subagents` (built-in agents, chains, Markdown and script workflows, prompt shortcuts, background and detached runs, `/council`, missions, schedules, forked context, worktrees, fleet, LSP checks of edit runs, its extension API; [what is not carried over](../packages/subagents/README.md#replacing-pi-subagents)) |
| `npm:pi-polish` | kept; pi-ano does not replace it |

Installing from npm? Remove the old package with `pi remove <source>` and install the
replacement with `pi install npm:@anorebel/pi-ano-<name>`.

## `pi-ano migrate` (from a checkout)

`migrate` rewrites the package list in `~/.pi/agent/settings.json`:

- removes the five replaced sources above (`pi-atelier`, `pi-web-access`, `pi-ask-user`,
  `rpiv-ask-user-question`, `pi-subagents`) and any earlier pi-ano entry; removing pi-subagents
  prints a warning naming its features that pi-ano-subagents does not have: external CLI
  runners (workflow scripts, prompt shortcuts and LSP checks are carried over; the web
  research agents need `@anorebel/pi-ano-search`, which pi-ano installs);
- adds every pi-ano extension package of your checkout by path;
- keeps every unrelated package as it is. A rerun changes nothing.

It also converts two legacy configs when the new file does not exist yet (an existing pi-ano
config is never overwritten, and the old file is left in place):

| Old | New |
|---|---|
| `~/.pi/agent/permissions/config.json` | `~/.pi/agent/pi-ano/automode.json` |
| `~/.pi/agent/web-search.json` | `~/.pi/agent/pi-ano/search.json` |

Subagent settings are not converted: if `settings.json` has a `minimalSubagents` object, move
it as it is into `~/.pi/agent/pi-ano/subagents.json` (until then it is still read, and
`/subagents doctor` reminds you). Run data under `~/.pi/agent/minimal-subagents/` is not
migrated; delete it once you no longer need old reports.

The dry run lists each conversion with the imported and dropped entries; a file it cannot read
or recognise is reported and skipped.

When a recognised permissions config is found and the local extension
`~/.pi/agent/extensions/permissions/` is present, `--apply` disables that extension so it does not
gate tool calls alongside automode: it is moved to
`~/.pi/agent/pi-ano/backups/extension-permissions-<timestamp>/`, and `ask` is added (the extension
no longer registers `ask_user_question`). Without a recognised config the extension stays and
`ask` is not added.

```bash
bun run pi-ano migrate            # dry run: removed, added and warnings
bun run pi-ano migrate --apply    # writes settings.json, backs it up first
bun run pi-ano revert             # restore the newest settings backup
```

Backups go to `~/.pi/agent/pi-ano/backups/settings-<timestamp>.json`. `revert` restores the
newest one and keeps the file it replaced as `settings-<timestamp>-pre-revert.json`, so a revert
can itself be undone. If the same `migrate` run parked the permissions extension, `revert` moves
it back to `extensions/permissions/` (unless something is already there). It does not delete the
converted `automode.json` or `search.json`; the restored settings no longer load those packages,
so they sit unused. `migrate --apply` always writes a backup, an empty `{}` when there was no
`settings.json`. Restart or `/reload` afterwards.

## Runtime configs

Apart from the two conversions above, `migrate` does not convert other extensions' config files.
Set the new ones through `/settings-hub`, `/ui` and `/automode`, or edit them directly:

| Old | New |
|---|---|
| `pi-atelier.json` | `~/.pi/agent/pi-ano/ui.json` (`side`, `width`, `mode`, `palette`, `pane`) |
| `web-search.json` | `~/.pi/agent/pi-ano/search.json` |
| permissions config | `~/.pi/agent/pi-ano/automode.json` |
| ask settings | `~/.pi/agent/pi-ano/ask.json` (`legacyTool` is turned on when you used `ask_user_question`; placement lives in `dialogs.json`) |

The automode and search packages export the converters `migrate` uses
(`migrateLegacyPermissions`, `migrateWebSearch`, also from the `/migrate` subpath); they report
imported and dropped entries rather than guessing.
