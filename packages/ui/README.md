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
| Shortcut | `ctrl+alt+p` (or `/ui focus`) | Focuses the sidebar; see [Using the sidebar](#using-the-sidebar). |
| Status | `pi-ano` key and `pi-ano-status` widget | Activity line (running tools, agent state, tokens/sec while a reply streams, the running MCP server and tool), with `[Git diff]` (when diff-review is loaded; click opens it) and `/settings-hub · /ui` on the right. |
| Tool cards | `read`, `edit`, `write` | Edits and writes show a syntax-highlighted diff (split view from 100 columns, unified below); consecutive reads collapse into one `read N files` card that expands to the list. |
| Composer | `[image-N]` tokens | A pasted or dropped image path becomes `[image-N]`; it deletes as one unit; with the caret on it the sidebar shows the image's name, type, size and folder; on submit the image is attached. |
| Settings tab | Appearance | Sidebar side, width (20/24/30/40%), layout mode, mount, theme palette; tool cards, image tokens, token rate, MCP activity (all on by default); dialog placement (read-only). Changes apply immediately (tool cards: to new tool rows). |

Layout modes: `full` is the default; `focused` drops the sidebar and keeps only the status line;
`wide` widens the sidebar to 40%; `auto` picks `focused` below 100 columns, `wide` from 240 columns,
and `full` in between.

## Using the sidebar

Each panel shows a one-line summary; list panels (TODOS, SUBAGENTS, DIAGNOSTICS) start expanded and
show up to six rows, with `… shown/total` when there are more.

- **Mouse** (fullscreen Pi, the default `tuiMode`): click a panel's header or summary to expand or
  collapse it; click a line to open it in the inspector; the wheel over a panel with more lines than
  fit scrolls that panel (elsewhere it scrolls the transcript as usual).
- **Keyboard**: `ctrl+alt+p` or `/ui focus` focuses the sidebar (the header gets `▸`, a line gets `›`,
  and the last border shows `↑↓ Enter i Esc`). ↑↓ move through headers and the lines of expanded
  panels, PgUp/PgDn move by five, and the panel scrolls to follow. Enter or Space toggles a header or
  opens a line; `i` or → opens the inspector (on a header it shows the whole panel); ← collapses the
  panel. Esc, `ctrl+alt+p` again, or any other key gives the keys back to the editor (that key is typed).
- **Inspector**: a centered read-only view with the item's full text, not cut to the sidebar width.
  ↑↓, PgUp/PgDn and the wheel scroll; Esc, Enter or `q` closes it.

`/ui panel <name>` still toggles a panel by name. Hosts without a terminal-input hook skip keyboard
focus; terminals without mouse reporting (regular, non-fullscreen mode) skip the mouse.

Palettes: `system` (follows the Pi theme), `catppuccin-mocha`, `catppuccin-latte`, `tokyo-night`,
`black-metal`. Palettes recolor pi-ano's own surfaces only, including the diff cards (their syntax
colors use the matching Shiki theme; `system` uses GitHub dark or light).

### Tool cards add no context

The cards are installed with Pi's `registerToolRenderer` (Pi 1.8+): only how Pi's `read`, `edit`
and `write` rows are drawn changes. No tool is re-registered, so names, descriptions, parameters,
prompt text and `execute` stay Pi's, and an extension that overrides one of these tools keeps its
own definition. A test loads a real Pi session with and without the UI and compares the system
prompt and tool schemas byte for byte. Bash keeps Pi's own card. On hosts without
`registerToolRenderer` the cards are off and Pi's cards are shown.

The write diff compares against a snapshot read in the `tool_call` hook just before the write
runs (regular files up to 256 KiB). Writes from before the session was loaded, and very large or
binary files, show Pi's plain result. Cards are rendered at the width Pi gives the transcript,
which is the main column when the sidebar is split beside it. Syntax highlighting loads lazily on
the first diff and repaints once; a card is reused until its patch, width, expansion or palette
changes.

## Configuration

`~/.pi/agent/pi-ano/ui.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`):

```json
{
  "version": 1, "side": "right", "width": 24, "mode": "full", "palette": "catppuccin-mocha", "pane": "column",
  "toolCards": true, "imageTokens": true, "tokenRate": true, "mcpActivity": true
}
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

The library also exports the card renderers (`DiffView`, `ReadGrouper`, `createDiffTools`), the
image-token helpers, a narrow-screen drawer and a subagent RPC client. The drawer and subagent
client are not mounted by the extension.

Limits: the image peek is text (name, type, pixel size, folder), not an inline picture; the token
rate is estimated from streamed text length (4 characters per token); MCP activity names the
server and tool of a call through pi-mcp-adapter's `mcp` proxy (its `server` and `tool`
arguments) or a per-server `mcp__<server>` proxy, from Pi's MCP tool namespace, or from an
`mcp__<server>__<tool>` name. Search, list and describe calls read the adapter's cache and
are not shown.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#anorebelpi-ano-ui--terminal-interface)
and [UI merge map](https://github.com/AnoRebel/pi-ano/blob/main/docs/ui-merge-map.md).

MIT License
