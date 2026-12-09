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
| Command | `/ui` | Prints the current settings. `/ui side left\|right`, `/ui width 15-40`, `/ui mode auto\|full\|focused\|wide`, `/ui palette <name>`, `/ui theme <name>`, `/ui appearance auto\|light\|dark`, `/ui pane widget\|column` change and save them. `/ui theme` opens the [theme browser](#themes). `/ui panel <name>` expands or collapses one sidebar panel for the session; TODOS, SUBAGENTS and DIAGNOSTICS start expanded. |
| Sidebar | `pane: "column"` (default) | Split column on the configured side, `width`% of the terminal (`wide` mode uses 40%). |
| Sidebar | `pane: "widget"` | The same panels stacked above the composer. |
| Status | `pi-ano` key and `pi-ano-status` widget | Activity line (running tools, agent state, tokens/sec while a reply streams, the running MCP server and tool), with `[Git diff]` (when diff-review is loaded; click opens it) and `/settings-hub · /ui` on the right. |
| Tool cards | `read`, `edit`, `write` | Edits and writes show a syntax-highlighted diff (split view from 100 columns, unified below); consecutive reads collapse into one `read N files` card that expands to the list. |
| Composer | `[image-N]` tokens | A pasted or dropped image path becomes `[image-N]`; it deletes as one unit; with the caret on it the sidebar shows the image's name, type, size and folder; on submit the image is attached. |
| Settings tab | Appearance | Sidebar side, width (20/24/30/40%), layout mode, mount, theme, light or dark, Browse themes (opens `/ui theme`); tool cards, image tokens, token rate, MCP activity (all on by default); dialog placement (read-only). Changes apply immediately (tool cards: to new tool rows). |

Layout modes: `full` is the default; `focused` drops the sidebar and keeps only the status line;
`wide` widens the sidebar to 40%; `auto` picks `focused` below 100 columns, `wide` from 240 columns,
and `full` in between.

### Themes

The package ships 63 Pi themes (`themes/*.json`, registered through the `pi.themes` manifest):
Catppuccin Latte, Frappé, Macchiato and Mocha in every accent plus Default (and Mocha Quiet),
Tokyo Night and Black Metal. Their names start with `ano-` so they never clash with Pi-Bolt's or
pi-slate's themes of the same family. They are generated from `src/theme/catalog.ts` by
`bun run themes`; a test fails when the committed files drift. Credits: `themes/CREDITS.md`.

`/ui theme` (or Settings → Appearance → Browse themes) lists them with an accent swatch. Moving
the cursor previews a theme live without saving it, typing filters the list, Enter keeps it,
Escape restores what was on screen. Keeping a theme sets Pi's theme and the sidebar palette
together. `System default` goes back to Pi's own terminal-derived colors.

Light and dark (`appearance`):

- `auto` (default) saves a light/dark pair in Pi's `theme` setting, e.g.
  `ano-catppuccin-latte-blue/ano-catppuccin-mocha-blue`. Pi then picks the side itself: it asks
  the terminal for its background color, listens for the terminal's light/dark reports, then reads
  `COLORFGBG`, then assumes dark. During the session pi-ano swaps the theme on each report as well.
  Mocha, Macchiato and Frappé pair with Latte; Tokyo Night and Black Metal pair with Latte Default.
- `light` or `dark` pins one side and saves that single name.

The setting is written only through Pi: `ctx.ui.setTheme(name)` for a single theme, Pi's
`SettingsManager` for a pair. Only the `theme` key changes, so Pi's own `/settings` → Theme, or
`System default` here, reverts it. The sidebar always takes the appearance of the theme Pi is
showing, so the two never disagree.

Palettes: `system` (follows the Pi theme), any `ano-*` theme above, or the sidebar-only
`catppuccin-mocha`, `catppuccin-latte`, `tokyo-night`, `black-metal` (these leave Pi's theme alone
and swap Mocha/Latte with the appearance). Palettes color pi-ano's own surfaces, including the diff
cards (their syntax colors use the matching Shiki theme; `system` uses GitHub dark or light).

Pi 1.8 and Pi-Bolt 1.4 (Pi 1.7 API) both have every API used here. Each one is checked before
use: without `getTheme` there is no live preview, without `setTheme` the theme stays as it is,
without terminal light/dark reports Pi's pair still switches on the next start. Nothing is added
to the model's context.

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
  "version": 1, "side": "right", "width": 24, "mode": "full", "palette": "catppuccin-mocha", "appearance": "auto", "pane": "column",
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
