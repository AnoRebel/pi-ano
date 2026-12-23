# @anorebel/pi-ano-ui

The terminal interface for [pi-ano](https://github.com/AnoRebel/pi-ano). It mounts a sidebar of
collapsible panels (activity, context, todos, subagents, tools, workspace, and diagnostics or jobs when a
provider registers them) as a split column or as widgets above the composer, plus an activity status
line. It also hosts the dialogs other pi-ano packages open (questions, approvals, the settings hub)
and listens for panels contributed by other extensions.

![Default workbench: slate sidebar, tool cards and the compact footer](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/ui-default.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-ui
```

As a library (dialog host, panel registry, palettes, render helpers): `npm install @anorebel/pi-ano-ui`
or `jsr:@anorebel/pi-ano-ui`.

## What it adds

| Kind | Name | Use |
|---|---|---|
| Command | `/ui` | Prints the current settings. `/ui side left\|right`, `/ui width 15-40`, `/ui mode auto\|full\|focused\|wide`, `/ui palette <name>`, `/ui theme <name>`, `/ui appearance auto\|light\|dark`, `/ui pane widget\|column` change and save them. `/ui theme` opens the [theme browser](#themes). `/ui panel <name>` expands or collapses one sidebar panel for the session; TODOS, SUBAGENTS, JOBS, FILES and DIAGNOSTICS start expanded. |
| Sidebar | `pane: "column"` (default) | Split column on the configured side, `width`% of the terminal (`wide` mode uses 40%). |
| Sidebar | `pane: "widget"` | The same panels stacked above the composer. |
| Shortcut | `ctrl+alt+f` (or `/ui focus`) | Focuses the sidebar; see [Using the sidebar](#using-the-sidebar). |
| Status | `pi-ano` key and `pi-ano-status` widget | Activity line (running tools, agent state, tokens/sec while a reply streams, the running MCP server and tool), with `[bg 1 running · 2 done]` (while pi-ano-misc has background jobs to show; click opens its `/jobs` dock), `[Git diff]` (when diff-review is loaded; click opens it) and `/settings-hub · /ui` on the right. |
| Tool cards | `read`, `edit`, `write` | Edits and writes show a syntax-highlighted diff (split view from 100 columns, unified below); consecutive reads collapse into one `read N files` card that expands to the list. |
| Thinking fold | folded thinking runs | A thinking run you fold (Ctrl+T, or a click on it) reads `Thought for 12s` (the time that run took) instead of Pi's `Thinking...`, and `Thinking…` while it streams; Pi's working row reads `Thinking · 12s`. Runs from a restored session read `Thought`. |
| Callouts | `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]` | GitHub alert blockquotes in replies are drawn with a colored rail and a bold title. Code blocks are left alone. |
| Turn log | a line under each agent run | `Worked for 1m 5s · 14:03 · 6 actions (3 inspected · 2 edited · 1 ran)`; with tool output expanded (Pi's expand key) it lists every call with ✓/✗. Shown again when the session is resumed. |
| Sidebar | FILES panel (`filesPanel`, on) | The working tree's `git status`: one line per changed file with a status letter (`M` modified, `A` added, `D` deleted, `R` renamed, `C` copied, `U` conflict, `?` untracked) and `+added −removed` lines against `HEAD`; the summary reads `3 changed · +12 −4` (or `clean`). Hidden outside a git repo; re-read after tool runs and after a `/diff` viewer app (lazygit, tig…) hands the terminal back. See [Using the sidebar](#using-the-sidebar). |
| Files modified | a line under each agent run | `Modified 2 files: src/a.ts, src/b.ts`: the files the run changed with `edit` or `write`. |
| Composer | `[image-N]` tokens | A pasted or dropped image path becomes `[image-N]`; it deletes as one unit (a click never leaves the caret inside one); with the caret on it the sidebar shows the image's name, type, size and folder; on submit the image is attached. |
| Composer | Image shelf (`imageShelf`, on) | While the caret is on an `[image-N]` token, a row above the composer shows it with `[open]` (desktop viewer) and `[copy]` (the file path), and the picture itself on Kitty/iTerm2 terminals; double-click the picture to open it. |
| Composer | Compact footer (`compactFooter`, on) | Pi's footer shows its folder and branch on the left of the stats row when the stats and model still fit beside them; narrower, it keeps Pi's two lines. Pi draws the footer as usual, so its numbers stay Pi's. |
| Composer | Hover preview (`imageHover`, off) | Pointing at a token peeks it in the sidebar and shelf without moving the caret; typing puts the peek back on the caret. Needs pointer-move reports (Pi fullscreen). |
| Composer | Framed composer (`composer`, off) | `comfortable` or `compact`: a box around whichever editor is mounted, a `›` prompt mark (comfortable), the project, model and thinking level on the bottom edge, Pi's working status kept on the top edge, at least four rows, wheel scrolling for long prompts, and the caret's `[image-N]` painted as one object. |
| Composer | Prompt selection (`composerSelection`, off) | `Ctrl+A` selects the prompt, `Ctrl+C` copies a non-empty prompt, typing or Backspace replaces the selection, a click on `[paste #N]` expands or collapses that paste. |
| Composer | Text selection (`textSelection`, on) | Select part of the prompt with Shift+arrows, or by dragging inside the input in fullscreen. Backspace or Delete removes exactly the selection, typing or pasting replaces it, `Ctrl+C` copies it. See [Selecting text in the input](#selecting-text-in-the-input). |
| Settings tab | Appearance | Sidebar side, width (20/24/30/40%), layout mode, layout preset, panel style (slate or boxed), mount, theme, light or dark, Browse themes (opens `/ui theme`); tool cards, image tokens, image shelf, token rate, MCP activity, thinking fold, callouts, turn log, files modified, files panel (on by default); text selection (on by default); image hover, framed composer, prompt selection (off by default); dialog placement (read-only); Todos: stale todo reminder (on) and after how many turns (3), used by [pi-ano-panels](https://github.com/AnoRebel/pi-ano/tree/main/packages/panels#stale-todo-reminder). Changes apply immediately (tool cards: to new tool rows). |

Layout modes: `full` is the default; `focused` drops the sidebar and keeps only the status line;
`wide` widens the sidebar to 40% (beyond 40 columns on wide terminals); `auto` picks `focused` below 100 columns, `wide` from 240 columns,
and `full` in between.

Layout presets (`layout`, adapted from pi-slate) sit on top of the mode and width rather than
being a second layout system:

| Preset | Effect |
|---|---|
| `workbench` (default) | The mode and width above, unchanged. |
| `quiet` | pi-slate's quiet workbench: below 100 columns or 30 rows the sidebar is dropped (focused mode) so the composer keeps the room. |
| `slate` | `quiet`, plus pi-slate's rail in `full` mode: 20% of the terminal, at least 28 and at most 40 columns, never leaving the main column under 32. The `width` setting is not used. |

Like the modes, presets are resolved when the UI starts or a setting changes, not on every resize.

### The composer features compose with other editors

None of them replaces the editor. pi-slate installs its own `CustomEditor` subclass through
`setEditorComponent`; pi-ano instead patches whichever editor is mounted (Pi's own, the
subagents package's `BoundaryEditor`, or another extension's) on that instance only, and restores
it when turned off or when the editor is swapped. Text, history, keys, paste markers and submit
stay the editor's, so prompt-stash and pringled (`getEditorText`/`setEditorText`), the clipboard
preview and the subagents Down-to-roster navigation keep working. Selection is attached after image
tokens, so a selection's Backspace removes the range before atomic token delete runs.

The framed composer and prompt selection are off by default: the frame overrides the host's
`editorPaddingX` while on (restored when off), and selection takes `Ctrl+A` (line start) and
`Ctrl+C` on a non-empty prompt (Pi clears it) from their usual meanings. With selection on, an
empty prompt still passes `Ctrl+C` to Pi. Both need the editor's border hooks and mouse handler,
present in Pi 1.7 (Pi-Bolt 1.4) and Pi 1.8; an editor without them is left alone.

### Selecting text in the input

![Three words selected with Ctrl+Shift+← in the input](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/text-selection.png)

Text selection (`textSelection`) is on by default and works like a normal text field:

- **Keyboard**: Shift+← and Shift+→ select by character, Ctrl+Shift (or Alt+Shift) with ← or → by word,
  Shift+Home and Shift+End to the start or end of the line, Shift+↑ and Shift+↓ by line (on the first or
  last row they reach the start or end of the text). The selection is drawn in reverse video.
- **Mouse** (fullscreen only): drag across text inside the input. Pi highlights and copies it as usual; a
  Backspace, Delete or a typed character then acts on that text, and Shift with an arrow key carries on
  from where the drag ended. A drag that reaches outside the input,
  into the transcript, stays a screen selection and the next key does what it normally does.
- **With a selection**: Backspace or Delete removes exactly the selected text, typing, Shift+Enter or a
  paste replaces it, `Ctrl+C` copies it (Pi's clear does not run). ← or → drops the selection and moves to
  its start or end; Esc drops it where it is; any other key drops it and then does what it does. Pi's undo
  (`Ctrl+-`) brings deleted text back.

The selection is tied to the text it was made on. If the text changes underneath it (another extension
sets the prompt, history browsing, a submit), the selection is dropped and nothing is deleted from the
old positions; the same holds for a mouse selection whose rows no longer match the input on screen.
Opening autocomplete or moving focus away drops it too.

Shift+↓ is also pi-ano-misc's background-jobs key: with text in the input it extends the selection, and
from an empty input it opens the jobs dock. `/jobs`, a click on `[bg …]` and the `ctrl+alt+b` option
are unchanged.

Prompt selection (`composerSelection`, off by default) is separate: it adds `Ctrl+A` to select the whole
prompt, `Ctrl+C` copying a non-empty prompt instead of clearing it, and a click on `[paste #N]` to expand
it. Text selection alone leaves `Ctrl+A` as line start and `Ctrl+C` as Pi's clear, except while text is
selected.

## Using the sidebar

Each panel is a header row (`▸` collapsed or `▾` expanded, the title, and its summary on the right
when it fits, else on the row below), with its lines indented under it and a blank row before the
next panel. One thin rail runs down the inner edge, next to the transcript; it is the resize handle.
List panels (TODOS, SUBAGENTS, JOBS, FILES, DIAGNOSTICS) start expanded and show up to six rows, with
`… shown/total` when there are more. `sidebarStyle: "boxed"` (Appearance → Panel style) draws the
older frame around each panel instead.

- **Mouse** (fullscreen Pi, the default `tuiMode`): click a panel's header or summary to expand or
  collapse it; click a line to open it in the inspector; the wheel over a panel with more lines than
  fit scrolls that panel (elsewhere it scrolls the transcript as usual). Drag the sidebar's inner
  border (the column next to the transcript; the right edge when `side` is `left`) to resize it: the
  border turns bold while you drag, the transcript reflows live, and on release the new width is saved
  to `ui.json` as `width` (15–40%, never leaving the transcript under 32 columns). A drag is a manual
  width, so it also switches `wide` mode (or `auto` while it picks `wide`) to `full` and the `slate`
  preset to `quiet`, since those ignore `width`; the notice after the drag says so.
- **Keyboard**: `ctrl+alt+f` or `/ui focus` focuses the sidebar (the selected header or line gets
  `›` beside the rail, `▸` in the boxed style, and the row under the panels shows `↑↓ Enter i Esc`). ↑↓ move through headers and the lines of expanded
  panels, PgUp/PgDn move by five, and the panel scrolls to follow. Enter or Space toggles a header or
  opens a line; `i` or → opens the inspector (on a header it shows the whole panel); ← collapses the
  panel. Esc, `ctrl+alt+f` again, or any other key gives the keys back to the editor (that key is typed).
- **Inspector**: a centered read-only view with the item's full text, not cut to the sidebar width.
  ↑↓, PgUp/PgDn and the wheel scroll; Esc, Enter or `q` closes it.

- **FILES**: git runs in the background, never while drawing: when the session starts, after an
  `edit`, `write` or `bash` call ends, and when the agent settles (bursts collapse into one read, 250 ms
  later). It uses `git status --porcelain=v1 -z` and `git diff --numstat -z HEAD` with a 3 s timeout;
  a timeout keeps the last list. Changes made outside Pi show up at the next trigger. The list stops
  at 200 files (`… N more`); paths too long for the sidebar keep their file name. Clicking a file opens
  the inspector with its full path, staged/unstaged status and line counts (`/diff` has no per-file
  entry point, so the inspector is the click action). Nothing here reaches the model.

`/ui panel <name>` still toggles a panel by name. Hosts without a terminal-input hook skip keyboard
focus; terminals without mouse reporting (regular, non-fullscreen mode) skip the mouse.

Palettes: `system` (follows the Pi theme), `catppuccin-mocha`, `catppuccin-latte`, `tokyo-night`,
`black-metal`. Palettes recolor pi-ano's own surfaces only, including the diff cards (their syntax
colors use the matching Shiki theme; `system` uses GitHub dark or light).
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

`system` is the one to pick if you want the sidebar to look like Pi on Pi's own `system` theme:
Pi builds that theme from the colors your terminal reports and rebuilds it when the terminal turns
light or dark, and the sidebar and diff cards paint with Pi's theme, so all three follow the terminal
together (Pi-Bolt too). On an older Pi whose theme doesn't report concrete colors, diff cards
fall back to the Latte/Tokyo Night tints for the reported appearance.

Pi 1.8+ (1.11 today) and Pi-Bolt 1.4 (Pi 1.7 API in 1.4.0, Pi 1.10 from 1.4.9) all have every API used here. Each one is checked before
use: without `getTheme` there is no live preview, without `setTheme` the theme stays as it is,
without terminal light/dark reports Pi's pair still switches on the next start. Nothing is added
to the model's context.

### Tool cards add no context

The cards are installed with Pi's `registerToolRenderer` (Pi 1.8+, so Pi-Bolt 1.4.9 too; older Pi-Bolt builds on Pi 1.7 keep Pi's own cards): only how Pi's `read`, `edit`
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

The per-run duration has no public Pi API: the fold wraps the render of the class Pi draws
assistant messages with (found from a live instance in the host's component tree, not the
extension's own import, which can be another copy) and rewrites only rows that read exactly the
styled `Thought` label. It reads Pi's private fields only after checking them, returns Pi's rows on
any error, and unwraps when the fold is turned off or the session ends. Checked live on Pi 1.8 and
Pi-Bolt 1.4 (extension loaded from files); a host where the hook can't apply keeps `Thought`.

Limits: the fold does not fold thinking itself (Pi's Ctrl+T and click do). Durations are kept only
for runs observed streaming in this session (the last 256, matched by the run's text), so a
restored session reads `Thought`. Files modified counts `edit` and `write` calls that succeeded,
not files changed by `bash`.

## Configuration

`~/.pi/agent/pi-ano/ui.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`):

```json
{
  "version": 1, "side": "right", "width": 24, "mode": "full", "palette": "catppuccin-mocha", "appearance": "auto", "pane": "column",
  "layout": "workbench", "sidebarStyle": "slate", "composer": "off", "composerSelection": false, "textSelection": true,
  "toolCards": true, "imageTokens": true, "imageShelf": true, "imageHover": false, "compactFooter": true, "tokenRate": true, "mcpActivity": true,
  "thinkingFold": true, "callouts": true, "turnLog": true, "filesModified": true, "filesPanel": true,
  "todoReminder": true, "todoReminderTurns": 3
}
```

`todoReminder` and `todoReminderTurns` (1–20) are read by pi-ano-panels' stale todo reminder: it
adds ~40 tokens plus ~10 per open task to a request, only while rpiv-todo tasks sit untouched that many
turns. These are the defaults. A file that fails to parse is ignored with one warning, and the defaults are used.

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

Limits: the sidebar image peek is text (name, type, pixel size, folder); the picture is drawn by
the shelf above the composer, not in the sidebar column (the column only takes text rows), and
only on terminals with an image protocol. None of the image features change what is sent: tokens
become attachments on submit exactly as before. The token
rate is estimated from streamed text length (4 characters per token); MCP activity names the
server and tool of a call through pi-mcp-adapter's `mcp` proxy (its `server` and `tool`
arguments) or a per-server `mcp__<server>` proxy, from Pi's MCP tool namespace, or from an
`mcp__<server>__<tool>` name. Search, list and describe calls read the adapter's cache and
are not shown.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#anorebelpi-ano-ui--terminal-interface)
and [UI merge map](https://github.com/AnoRebel/pi-ano/blob/main/docs/ui-merge-map.md).

MIT License
