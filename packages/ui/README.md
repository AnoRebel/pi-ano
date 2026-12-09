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
| Status | `pi-ano` key and `pi-ano-status` widget | Activity line (running tools, agent state, tokens/sec while a reply streams, the running MCP server and tool), with `[Git diff]` (when diff-review is loaded; click opens it) and `/settings-hub · /ui` on the right. |
| Tool cards | `read`, `edit`, `write` | Edits and writes show a syntax-highlighted diff (split view from 100 columns, unified below); consecutive reads collapse into one `read N files` card that expands to the list. |
| Thinking fold | folded thinking runs | A thinking run you fold (Ctrl+T, or a click on it) reads `Thought` instead of Pi's `Thinking...`; while a run streams, Pi's working row reads `Thinking · 12s`. |
| Callouts | `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]` | GitHub alert blockquotes in replies are drawn with a colored rail and a bold title. Code blocks are left alone. |
| Turn log | a line under each agent run | `Worked for 1m 5s · 14:03 · 6 actions (3 inspected · 2 edited · 1 ran)`; with tool output expanded (Pi's expand key) it lists every call with ✓/✗. Shown again when the session is resumed. |
| Files modified | a line under each agent run | `Modified 2 files: src/a.ts, src/b.ts`: the files the run changed with `edit` or `write`. |
| Composer | `[image-N]` tokens | A pasted or dropped image path becomes `[image-N]`; it deletes as one unit; with the caret on it the sidebar shows the image's name, type, size and folder; on submit the image is attached. |
| Settings tab | Appearance | Sidebar side, width (20/24/30/40%), layout mode, mount, theme palette; tool cards, image tokens, token rate, MCP activity, thinking fold, callouts, turn log, files modified (all on by default); dialog placement (read-only). Changes apply immediately (tool cards: to new tool rows). |

Layout modes: `full` is the default; `focused` drops the sidebar and keeps only the status line;
`wide` widens the sidebar to 40%; `auto` picks `focused` below 100 columns, `wide` from 240 columns,
and `full` in between.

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

### Transcript extras add no context

The thinking fold, callouts, turn log and files modified only change what the terminal draws.
Callouts go through Pi's `registerMarkdownTransformer` (the session keeps the reply as written);
the fold uses `setHiddenThinkingLabel` and `setWorkingMessage`; the receipt under a run is a custom
session entry (`appendEntry` + `registerEntryRenderer`), which Pi never puts in the model's
context (a test checks this against a real session). Receipts are written only in the interactive
TUI, keep tool titles but no tool output, and render nothing when both toggles are off. All four
need Pi 1.7 APIs, so they work the same on Pi 1.8 and Pi-Bolt; each is feature-detected, and a host
without the call keeps Pi's own rendering.

Limits: the fold does not fold thinking itself (Pi's Ctrl+T and click do) and labels every folded
run `Thought`, without a per-run duration (that needs Pi's chat internals). Files modified counts
`edit` and `write` calls that succeeded, not files changed by `bash`.

## Configuration

`~/.pi/agent/pi-ano/ui.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`):

```json
{
  "version": 1, "side": "right", "width": 24, "mode": "full", "palette": "catppuccin-mocha", "pane": "column",
  "toolCards": true, "imageTokens": true, "tokenRate": true, "mcpActivity": true,
  "thinkingFold": true, "callouts": true, "turnLog": true, "filesModified": true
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
