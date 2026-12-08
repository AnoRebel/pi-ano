# @anorebel/pi-ano-ui

The terminal interface for [pi-ano](https://github.com/AnoRebel/pi-ano). It mounts a sidebar of
collapsible panels (activity, context, todos, subagents, tools, workspace, and diagnostics when a
provider registers it) as a split column or as widgets above the composer, plus an activity status
line. It also hosts the dialogs other pi-ano packages open (questions, approvals, the settings hub)
and listens for panels contributed by other extensions.

![Default workbench](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/ui-default.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-ui
```

As a library (dialog host, panel registry, palettes, render helpers): `npm install @anorebel/pi-ano-ui`
or `jsr:@anorebel/pi-ano-ui`.

## What it adds

| Kind | Name | Use |
|---|---|---|
| Command | `/ui` | Prints the current settings. `/ui side left\|right`, `/ui width 15-40`, `/ui mode auto\|full\|focused\|wide`, `/ui palette <name>`, `/ui pane widget\|column` change and save them. `/ui panel <name>` expands or collapses one sidebar panel for the session; TODOS, SUBAGENTS and DIAGNOSTICS start expanded. |
| Sidebar | `pane: "column"` (default) | Split column on the configured side, `width`% of the terminal (`wide` mode uses 40%). |
| Sidebar | `pane: "widget"` | The same panels stacked above the composer. |
| Status | `pi-ano` key and `pi-ano-status` widget | Activity line (running tools, agent state), with `/settings-hub · /ui` on the right. |
| Settings tab | Appearance | Sidebar side, width (20/24/30/40%), layout mode, mount, theme palette; dialog placement (read-only). Changes apply immediately. |

Layout modes: `full` is the default; `focused` drops the sidebar and keeps only the status line;
`wide` widens the sidebar to 40%; `auto` picks `focused` below 100 columns, `wide` from 240 columns,
and `full` in between.

Palettes: `system` (follows the Pi theme), `catppuccin-mocha`, `catppuccin-latte`, `tokyo-night`,
`black-metal`. Palettes recolor pi-ano's own surfaces only.

## Configuration

`~/.pi/agent/pi-ano/ui.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`):

```json
{ "version": 1, "side": "right", "width": 24, "mode": "full", "palette": "catppuccin-mocha", "pane": "column" }
```

These are the defaults. A file that fails to parse is ignored with one warning, and the defaults are used.

Dialog placement is read from `~/.pi/agent/pi-ano/dialogs.json` (see
[`@anorebel/pi-ano-shared`](https://github.com/AnoRebel/pi-ano/tree/main/packages/shared#readme)):
`inline` above the composer by default, the settings hub `centered`.

`PI_ANO_DISABLE_UI=1 pi` starts without mounting the sidebar or status.

## How it connects

- **Panels.** Other extensions register sidebar panels on the `pi-ano:panel:register:v1` event
  (`registerPanel` in this package). The UI listens from load time and draws registered `todos`,
  `subagents` and `diagnostics` panels in place of its placeholders.
  [`@anorebel/pi-ano-panels`](https://github.com/AnoRebel/pi-ano/tree/main/packages/panels#readme) supplies all three.
- **Dialogs.** `mountDialog` is the one dialog host: `ask`, `automode` and `settings` open their
  forms through it, with placement from `dialogs.json`.
- **Settings.** Registers the Appearance tab with
  [`@anorebel/pi-ano-settings`](https://github.com/AnoRebel/pi-ano/tree/main/packages/settings#readme) when the hub is loaded.

The library also exports transcript grouping, diff cards, media tokens, an input action
registry, a narrow-screen drawer and a subagent RPC client; the extension itself does not mount
them.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#anorebelpi-ano-ui--terminal-interface)
and [UI merge map](https://github.com/AnoRebel/pi-ano/blob/main/docs/ui-merge-map.md).

MIT License
