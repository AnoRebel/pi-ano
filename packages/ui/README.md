# @anorebel/pi-ano-ui

The terminal interface for [pi-ano](https://github.com/AnoRebel/pi-ano). It mounts a sidebar of
collapsible panels (activity, context, todos, subagents, tools, workspace, and diagnostics or jobs when a
provider registers them) as a split column or as widgets above the composer, plus an activity status
line. It also hosts the dialogs other pi-ano packages open (questions, approvals, the settings hub)
and listens for panels contributed by other extensions. It also holds the `/settings-hub`, the
TODOS, SUBAGENTS and DIAGNOSTICS panel sources, the clipboard image preview, the prompt stash and
`/diff` review.

![Default workbench: slate sidebar, tool cards and the compact footer](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/ui-default.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-ui
```

As a library (dialog host, panel registry, palettes, render helpers): `npm install @anorebel/pi-ano-ui`
or `jsr:@anorebel/pi-ano-ui`.

Since 0.18 this package also holds what were `@anorebel/pi-ano-settings`, `-panels`, `-clipboard`,
`-prompt-stash` and `-diff-review`. Their commands, settings and config files are unchanged.

### Extensions in this package

| Extension | File | Adds |
|---|---|---|
| Settings hub | `dist/hub/index.js` | `/settings-hub`; see [Settings hub](#settings-hub) |
| UI | `dist/extension.js` | The sidebar, status row, tool cards, composer and dialog host described below |
| Clipboard preview | `dist/clipboard/index.js` | A preview of a pasted clipboard image; see [Clipboard image preview](#clipboard-image-preview) |
| Diff review | `dist/diff-review/index.js` | `/diff`; see [Diff review](#diff-review) |
| Prompt stash | `dist/prompt-stash/index.js` | Stashing drafts; see [Prompt stash](#prompt-stash) |
| TODOS panel | `dist/panel-sources/todo.js` | rpiv-todo tasks in the sidebar; see [the panels](#todos-subagents-and-diagnostics-panels) |
| SUBAGENTS panel | `dist/panel-sources/workers.js` | Sub-agent runs in the sidebar |
| DIAGNOSTICS panel | `dist/panel-sources/lens.js` | pi-lens findings in the sidebar |

### Turning one extension off

Each extension can be switched off on its own, with `pi config` or a filter on the package's
entry in `settings.json` (paths are relative to the package):

```json
{ "source": "npm:@anorebel/pi-ano-ui", "extensions": ["-dist/diff-review/index.js"] }
```

The hub has to stay on for the other packages' settings tabs to show.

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
| Settings tab | Appearance | Sidebar side, width (20/24/30/40%), layout mode, layout preset, panel style (slate or boxed), mount, theme, light or dark, Browse themes (opens `/ui theme`); tool cards, image tokens, image shelf, token rate, MCP activity, thinking fold, callouts, turn log, files modified, files panel (on by default); text selection (on by default); image hover, framed composer, prompt selection (off by default); dialog placement (read-only); Todos: stale todo reminder (on) and after how many turns (3), used by the [TODOS panel](#stale-todo-reminder). Changes apply immediately (tool cards: to new tool rows). |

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
  `›` beside the rail, `▸` in the boxed style, and the row under the panels shows `↑↓ Enter i x Esc`). ↑↓ move through headers and the lines of expanded
  panels, PgUp/PgDn move by five, and the panel scrolls to follow. Enter or Space toggles a header or
  opens a line; `i` or → opens the inspector (on a header it shows the whole panel); ← collapses the
  panel; `x` clears its finished items. Esc, `ctrl+alt+f` again, or any other key gives the keys back to the editor (that key is typed).
- **Clearing**: a panel with something to clear ends with a `✕` row; click it, or press Enter on it.
  JOBS and SUBAGENTS hide their finished entries (logs and reports stay in `/jobs` and `/subagents`; both also
  hide them by themselves after a while). TODOS hides done tasks, and once none are left, the open ones: only this
  panel and its reminder forget them, rpiv-todo keeps its list, and a task comes back when its status changes.
  DIAGNOSTICS empties until pi-lens checks a file again. The status line's `[bg …]` button has a `[✕]` beside it
  while finished jobs show.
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

`todoReminder` and `todoReminderTurns` (1–20) are read by the TODOS panel's stale todo reminder: it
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
  This package's [panel sources](#todos-subagents-and-diagnostics-panels) supply all three.
- **Dialogs.** `mountDialog` is the one dialog host: `ask`, `automode` and `settings` open their
  forms through it, with placement from `dialogs.json`.
- **Settings.** Registers the Appearance tab with the [settings hub](#settings-hub) when the hub is loaded.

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

## Settings hub

<!-- Was @anorebel/pi-ano-settings until 0.18. -->

A settings hub for [pi-ano](https://github.com/AnoRebel/pi-ano): `/settings-hub` opens one tabbed
screen for Pi's own settings and for every pi-ano package that registers a settings owner. The hub
keeps no second copy of anyone's settings. Each owner supplies its rows and saves its own
changes, and a row that belongs to another command hands off to it instead.

![Settings hub](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/settings-hub.png)

![MCP tab](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/mcp.png)

![Jobs tab: this project's background jobs, with Stop on the running one, and the job settings](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/jobs.png)

Other packages register their tabs through the owner API in `@anorebel/pi-ano-shared`
(`registerOwner`, `SettingsOwner`, `SettingsRow`); it used to be the `./owners` subpath of
`@anorebel/pi-ano-settings`.

### What it adds

`/settings-hub` opens in an idle terminal session when no approval, question or other owned
dialog is open.

| Tab | Source | Rows |
|---|---|---|
| General | Pi settings | Startup display, collapse changelog, the Ctrl+G editor (saved as User defaults with Save); `/settings` handoff. |
| Models | built in | This session's model and thinking level; the default model, default thinking and the models Ctrl+P cycles through (saved to Pi's settings); `/login`, `/logout`. |
| Tools | built in | One toggle per tool, for this session only; permission policy points to the Automode tab. |
| MCP | built in | With pi-mcp-adapter loaded, its live status (state and tool count per server, from its `pi-mcp-adapter/status/v1` event). Before that, servers from the files it loads, in its precedence order: its `imports` (Claude Code, Cursor, OpenCode, VS Code, Windsurf), `~/.config/mcp/mcp.json`, `~/.agents/mcp.json`, `~/.agents/mcp/mcp.json`, `~/.pi/agent/mcp.json`, `~/.pi/agent/mcp-adapter.json`, then the project's `.mcp.json`, `.pi/mcp.json` and `.pi/mcp-adapter.json`; `disabled: true` and Pi's `enabled: false` both count as disabled. With pi-mcp-adapter loaded, a server row prepares `/mcp-adapter enable\|disable <name>`; `/mcp` adds, signs in or removes. |
| Jobs | pi-ano-misc | This project's background jobs (Stop on a running one asks first) and the job settings: keep running after Pi quits, footer, moving long `bash` commands to the background (when, and the key), when finished jobs leave the sidebar, dock shortcut, log cap, retention. Shown when misc is loaded. With pi-background-tasks loaded, its jobs are listed here too (refresh, stop one, stop all). |
| Sessions | pi-ano-misc | This session's name, and whether other open Pi sessions may send it messages. Shown when misc is loaded. |
| Sessions | built in, when `@moyai/pi-session-hoarder` is installed | Session backups: turn them on or off, how often a copy is saved, location, size on disk, and **Prune old copies**, which deletes superseded copies no session record or upload receipt points to (never anything from the last hour). Writes hoarder's own `session-hoarder.json`; on/off and the interval apply after `/reload` (`↻`, Ctrl+R in the hub). |
| Tools & safety | built in, when `pi-lens` is installed | pi-lens: on or off, its box by the input (show, position, hide when clean), startup, what it tells the agent, read guard, formatting, fixes, tests, and each check. Saved to pi-lens' own `~/.pi-lens/config.json` (other keys are kept, a `.bak` is written); applies when Pi restarts. |
| Appearance, Ask, Search, Automode, Subagents, Memory, Helpers | other packages | Shown only when that package (ui, ask, search, automode, subagents, memory, pringled) registered its owner this session. Appearance also holds diff-review's **Git diff** group (formatter, viewer app and their custom commands), so it shows when only diff-review is loaded. Subagents holds whether failed runs pass their last text to the agent, `@name` mentions and the stop-waiting key, each applied after `/reload`. Helpers also holds pringled's **Browser review (/feedback)** add-on: its status and size, **Install (~195 MB)** and **Remove**, applied without a reload. |

#### Rows and what Enter does

The value column shows what a row does: `[x]` toggles, `▾` opens a picker, `✎` an input, `›` a
list editor, `▶` runs, `↗` hands off. Read-only rows are dimmed and tagged `(read-only)`.

| Kind | Enter |
|---|---|
| toggle | Flips the value. |
| choice | Opens a picker of every option with its description, the current one marked `●`. Type to filter, `↑`/`↓`, Enter selects, Esc clears the filter, then cancels. |
| model | The same picker over the models of signed-in providers, grouped by provider; optional model rows start with Off. |
| text, number, secret | An inline input. Enter validates (ranges, whole numbers, the owner's check) and saves; the error shows in red until fixed. A secret starts empty, is masked while typed, and is never displayed. |
| list | A multi-select: Space enables or disables, `shift+↑`/`shift+↓` (or `alt`) or the `↑ ↓` marks reorder enabled items, Enter saves, Esc cancels. Clicking an item toggles it. |
| action | Runs now (for example Refresh, Stop); destructive ones ask first. |
| handoff | Closes the hub and puts its command in an empty composer; you press Enter. |
| readonly | Shows where and how to change the value. |

The editor takes the list's place; the tabs, help and footer stay where they are, and the key
line describes the open editor. An unavailable row says why on Enter.

#### When changes apply

- General drafts its edits: Save writes the User defaults, Undo and Default reset the draft,
  and closing with unsaved edits asks first.
- Every other tab applies a change at once through its owner ("Changes apply immediately" in
  the footer), shows `✓ <setting>: <value>` (or `✗` and the reason), and offers Undo for the
  last change on that tab. A change that relaxes a protection (automode off, Allow all, a
  classifier, a lower threshold) asks the owner's confirmation first, Undo included.
- A few rows only take effect after Pi reloads, because their value is read once when the
  extension loads or the session starts: Sessions' on/off and save interval (and Ask's legacy
  tool on a Pi without tool switching; elsewhere it switches at once). They carry `↻` after the label. Once one changes, the footer says
  `↻ Reload needed · Ctrl+R` and a **Reload now** button appears; either closes the hub and
  reloads Pi (the same as `/reload`). Rows that apply to new sessions or the next startup
  (default model, Ctrl+P models, General) say so in their help instead.
- General's **Ctrl+G editor** (`↻`) picks what Pi's "edit in external editor" key
  (`app.editor.external`) runs: Default removes `externalEditor` from the User settings.json,
  so Pi falls back to `$VISUAL`, then `$EDITOR`, then nano (the picker shows what that resolves
  to); the presets are the editors found on PATH (nvim, vim, nano, hx, micro, `emacs -nw`, kak,
  `code --wait`, `cursor --wait`, `zed --wait`, `subl -w`); **Custom…** moves to **Ctrl+G
  command**, where any one-line command can be typed (a program missing from PATH only warns).
  Pi splits the command on single spaces with no shell and appends the file path, so quotes are
  passed through as they are: use a small wrapper script for anything that needs quoting. The
  value is written atomically (temp file and rename, other keys kept). Pi (and Pi-Bolt) read it
  only at startup and on `/reload`, so after Save the hub shows `↻ Reload needed · Ctrl+R`. A
  Project `externalEditor` still wins; the help shows what Ctrl+G runs now and where it comes from.

Keys: `tab`/`shift+tab` or `←`/`→` switch tabs, `↑`/`↓` move, `enter`/`space` change or open a
row, `/` searches, `ctrl+↑`/`ctrl+↓` jump between groups, `esc` closes (or closes the open
editor). The mouse selects rows, options and buttons, and scrolls.

### How it connects

Owners register on the `pi-ano:settings-owner:register:v1` event at `session_start`, scoped to
the session. `registerOwner` (from `@anorebel/pi-ano-shared`) throws when no hub is listening, so packages treat the hub
as optional:

```ts
import { registerOwner } from "@anorebel/pi-ano-shared";

pi.on("session_start", (_event, ctx) => {
  try {
    registerOwner(pi, ctx.sessionManager.getSessionId(), {
      id: "mine", title: "Mine", tabs: ["tools"],
      rows: () => [
        { id: "mine:on", label: "Enabled", group: "Mine", scope: "Owner", kind: "toggle", value: enabled, help: "…" },
        { id: "mine:model", label: "Model", group: "Mine", scope: "Owner", kind: "model", optional: true, value: model ?? "", help: "…" },
        { id: "mine:x", label: "X", group: "Mine", scope: "Owner", kind: "readonly", value: "on", help: "…", changeHint: "Edit mine.json." },
      ],
      set(id, value) { /* validate, persist, apply; a returned string replaces the ✓ line */ },
      confirm(id, value) { return id === "mine:on" && value === false ? { title: "Turn it off?", message: "…" } : undefined; },
    });
  } catch { /* hub not installed */ }
});
```

The row contract (`SettingsRow` in `@anorebel/pi-ano-shared`) is additive: rows written for the
older `toggle | choice | handoff | readonly` kinds work unchanged. Model rows need no choices; the
hub lists the host's available models (`provider/id` values). Set `reload: true` on a row whose change applies only after `/reload`; the hub marks it `↻` and offers Ctrl+R. The picker and inputs are exported
from `@anorebel/pi-ano-ui/dist/hub/editors.js` (`createPicker`, `createInputEditor`, `modelChoices`).

- [`ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme),
  [`ask`](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#ask-the-user-ask_user),
  [`automode`](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme),
  [`search`](https://github.com/AnoRebel/pi-ano/tree/main/packages/search#readme),
  [`subagents`](https://github.com/AnoRebel/pi-ano/tree/main/packages/subagents#readme),
  [`misc`](https://github.com/AnoRebel/pi-ano/tree/main/packages/misc#readme) (Jobs) and
  [`pringled`](https://github.com/AnoRebel/pi-ano/tree/main/packages/misc#pringled-helpers) (Helpers) register owners.
- The hub uses `@anorebel/pi-ano-ui`'s dialog host (placement `settings`, centered by default),
  and announces itself on `local-permissions:ui-lease`. It closes when another owner's dialog
  takes a lease or a question or permission wait starts.
- Jobs rows come from pi-ano-misc's own owner. When pi-background-tasks is loaded, the hub also lists
  its jobs over its host EventBus v1 (`pi-background-tasks:host:request:v1`).
- Sessions reads and writes session hoarder's documented `<agent dir>/session-hoarder.json`, and scans its storage folder directly.
- Models saves defaults through Pi's `SettingsManager` (as General does). Each method is probed,
  so on a host without one (Pi-Bolt's 1.7 API may lack some) that row turns read-only and points
  to `/model`, `/settings` or `/scoped-models`. The Ctrl+P list applies to new sessions; there is
  no extension API to change the current session's scope.
- The hub never writes MCP config: pi-mcp-adapter owns it, so server rows prepare its own
  `/mcp-adapter enable|disable` command (plain server names only) and are read-only without it.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md).

MIT License

## TODOS, SUBAGENTS and DIAGNOSTICS panels

<!-- Was @anorebel/pi-ano-panels until 0.18. -->

Three sidebar panels for the [pi-ano UI](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme):
todos from rpiv-todo, subagent runs from pi-ano-subagents or pi-subagents, and diagnostics from pi-lens. Each panel
reads its provider's public signals (session entries, event-bus RPC, events) and imports none of
them, so a missing provider only changes what the panel says.

![Todos, subagents and diagnostics panels](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/panels.png)

### What it adds

| Panel | Provider | Source |
|---|---|---|
| TODOS (`todos`) | rpiv-todo | Replays the session branch: the latest `rpiv-todo-state` custom entry, else the last `todo` tool result. The header shows progress (`2/5`); a list longer than the panel hides completed rows first and ends with `+3 more (2 completed, 1 pending)`. Finished rows get out of the way at run boundaries: when every task is done the list clears as the run ends, otherwise completed rows stay until your next prompt. This is read from the branch (prompts and runs in it), so `/reload`, resuming and compaction show the same list; rpiv-todo's own data is untouched. Refreshes after `todo` calls, prompts, run ends, tree moves and compaction. Says "rpiv-todo not loaded" when there is no `todo` tool. |
| SUBAGENTS (`subagents`) | pi-ano-subagents or pi-subagents | Asks for `pi-ano:subagents:runs:v1` at `session_start` and redraws on each push from [pi-ano-subagents](https://github.com/AnoRebel/pi-ano/tree/main/packages/subagents#readme). When that does not answer, calls pi-subagents' `subagents:rpc:v1` `status` method after `subagents:rpc:v1:ready`, the `subagent:*` change events and each `subagent` tool call. Shows running and finished runs with elapsed time and, from pi-ano-subagents, cost and the fleet shortcut (`ctrl+alt+s`; the panel itself takes no input), or "no subagent tool loaded". |
| DIAGNOSTICS (`diagnostics`) | pi-lens | Listens for `pilens:diagnostics` (v1, highest `seq` wins) and shows error and warning counts per file. Stays out of the sidebar until pi-lens is loaded or has sent an event. |

#### Stale todo reminder

When tasks are open and the model has gone 3 turns (assistant replies) without a `todo` call, each
model request ends with a short reminder that lists the open tasks (`#2 [in_progress] write tests`)
and asks it to update the list if it is out of date. It is added per request through Pi's `context`
hook, after the last message so the cached prefix is kept, only while the list is stale, and is never
saved in the session. Cost: ~40 tokens plus ~10 per open task (at most 10 listed), only on stale requests.
Off when rpiv-todo is not loaded.

The settings are in the UI's `ui.json` (Settings → UI → Todos): `todoReminder` (on) and
`todoReminderTurns` (3; 1–20, the hub offers 2, 3, 5 and 8). There are no commands or config files of
this package's own.

### How it connects

Each panel registers on the UI's `pi-ano:panel:register:v1` event at `session_start`
(`registerPanel` from `@anorebel/pi-ano-ui`), and the UI draws it in place of its placeholder of
the same id. The extension entry points are `dist/todo.js`, `dist/workers.js` and `dist/lens.js`.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#other-packages).

MIT License

## Clipboard image preview

<!-- Was @anorebel/pi-ano-clipboard until 0.18. -->

Shows a preview of a pasted clipboard image above the composer, so you can see what you are about
to send. It watches the draft for Pi's clipboard image paths (`pi-clipboard-<uuid>.png` and
similar in the temp directory) and renders the most recent one.

### What it adds

A widget (`clipboard-image-preview`) in the terminal UI, with a heading such as
`2 pasted images · PNG preview · latest shown` and the image below it.

- PNG, JPEG, GIF, WebP and BMP; files over 5 MiB are skipped with a message.
- Only regular files matching Pi's clipboard path pattern are read, without following symlinks.
- The image is at most 80 columns wide and 10 rows tall. Below 12 terminal rows only the heading
  is shown. The attachment is sent either way.

No commands, settings or config files.

### How it connects

Standalone: no pi-ano dependencies. It renders as a widget and does not replace the editor, so it
works alongside other editor or footer extensions.

Part of [pi-ano](https://github.com/AnoRebel/pi-ano). MIT License

## Prompt stash

<!-- Was @anorebel/pi-ano-prompt-stash until 0.18. -->

Local Prompt Stash: save drafts and bring them back from a searchable picker, without replacing
Atelier or the queue editor. **Alt+S** stashes the current draft; with an empty composer it opens
the picker.

![Prompt stash picker](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/prompt-stash.png)

Run `/reload` when idle after changing this extension.

### Use

- **Alt+S** saves a nonempty draft and clears the composer. With an empty composer, it opens the picker.
- **`/stash`** opens the picker. Type words to filter the full prompt text; all words must match, regardless of case.
- **↑ / ↓** selects a prompt. **Enter** restores it. A different unfinished draft is saved first; a failed save leaves the composer unchanged. Restored prompts remain reusable.
- **Ctrl+N** adds a multiline prompt. **Ctrl+D** removes the selected result. **Ctrl+X** asks before clearing all saved prompts. **Esc** closes the picker.
- **`/stash add [text]`** saves text, or opens a multiline editor when text is omitted.
- **`/stash remove <id>`** removes one prompt by its displayed ID.
- **`/stash clear`** asks before deleting prompts. Prompts another session saves after the confirmation opens are retained.
- **`/stash shortcut`** changes the binding and reloads Pi. Pi must be idle. Plain typing keys and core/fullscreen shortcut conflicts are rejected; Pi reports extension-level conflicts.

The status rail shows only a count when the stash is nonempty. The picker adapts from side-by-side list/preview to a stacked layout. On extremely small terminals it asks you to enlarge the terminal; Esc still closes it.

### Storage and safety

`~/.pi/agent/prompt-stash.json` (or `$PI_CODING_AGENT_DIR/prompt-stash.json`) uses the upstream file format and also holds the shortcut. It is plain text with mode `0600`: **do not stash secrets**. Keep the stash and its lock/temporary files out of any dotfiles you sync.

Each write acquires an exclusive lock, reads the latest file, and replaces it atomically. Contention fails without clearing your draft; try again. A crashed process can leave `prompt-stash.json.lock`: remove it only after checking that no process is writing the stash. Invalid files are not silently replaced.

Counts refresh when this session interacts with the stash; there is no background file watcher. Clipboard image paths are saved as text, not copied image data, so temporary attachments can expire.

### How it connects

While the picker or an editor is open, the stash holds a `local-permissions:ui-lease`, so the
[settings hub](#settings-hub) and
[pringled](https://github.com/AnoRebel/pi-ano/tree/main/packages/misc#pringled-helpers)'s helpers wait for it.
The legacy local permissions extension also waits for active stash dialogs to close before opening a new approval. It otherwise prompts after the configured typing-idle timeout, even with an unfinished draft.

Uses `@anorebel/pi-ano-shared` for abortable dialogs. Part of [pi-ano](https://github.com/AnoRebel/pi-ano).

### Provenance

Adapted from [pi-prompt-stash](https://github.com/utpalsinghdev/pi-extensions/tree/main/packages/pi-prompt-stash), version 0.1.0, commit `d56c5cd94d296843e8710f257800fca77707126d`. Upstream copyright and MIT license are retained in `LICENSE`.

Local changes: searchable picker, safe restore/clear, locked storage, status-only UI, lifecycle cancellation, and coordination with the local permission guard. No third-party npm dependencies were added. Tests: `bun test packages/prompt-stash`.

## Diff review

<!-- Was @anorebel/pi-ano-diff-review until 0.18. -->

Review Git changes without leaving Pi. `/diff` opens an overlay that lists the working tree's
changed files (staged, unstaged and untracked) beside the selected file's diff. From there you can
ask the agent to explain a file or a hunk. The list refreshes after `write`, `edit` and `bash`
calls.

![Git diff review overlay](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/diff-review.png)

### What it adds

| Kind | Name | Use |
|---|---|---|
| Command | `/diff [directory]` | Opens the overlay for the repository at `directory` (default: the last one reviewed, else the session's working directory). Running it again closes the overlay. With a [viewer app](#your-own-diff-tools) set, it opens that app instead. |
| Command | `/diff --builtin [directory]` | Always opens the built-in overlay. |
| Settings | Appearance › Git diff | Formatter and viewer app; see below. |
| Widget | `[Git diff]` | Clickable launcher below the editor; with `@anorebel/pi-ano-ui` loaded it moves beside the command hints above the editor and this row is hidden. |

Overlay keys:

| Key | Action |
|---|---|
| `tab` / `enter` | Switch focus between files and diff |
| `↑` `↓` `pgup` `pgdn` `home` `end` | Move in the focused list; mouse click and wheel work too |
| `←` `→` | Scroll the diff sideways |
| `a` | Ask about the selected file (or hunk): sends your question as a follow-up, "explain only, do not modify files" |
| `o` | Open the configured viewer app; the overlay comes back, refreshed, when it exits (shown only when one is set) |
| `d` | Choose another repository directory |
| `r` | Refresh |
| `esc` / `q` / `ctrl+c` | Close |

Git runs read-only (`GIT_OPTIONAL_LOCKS=0`, no external diff or textconv) with a 10-second timeout
and a bounded output size; larger diffs are truncated with a marker.

### Your own diff tools

Both are optional and off by default; `/diff` then behaves exactly as above. Set them in
`/settings-hub` → Appearance → **Git diff** (each row shows whether the program is on your `PATH`)
or in `<agent dir>/pi-ano/diff.json`. Changes apply to the next `/diff`, no reload.

```json
{ "formatter": "delta", "formatterCommand": "", "viewer": "lazygit", "viewerCommand": "" }
```

**Formatter** (`formatter`): pipes each file's diff through a program and shows its colours in the
overlay's diff pane.

| Value | Runs |
|---|---|
| `none` | Built-in colouring (default) |
| `delta` | `delta --paging=never --width {width}` |
| `diff-so-fancy` | `diff-so-fancy` |
| `custom` | `formatterCommand`, e.g. `delta --side-by-side --width {width}` |

Git produces the diff with `--color=always` (still no external diff or textconv) and the program
reads it on stdin; `{width}` becomes the diff pane's width, and the diff is formatted again when
the pane is resized. Only SGR colour escapes from its output reach the screen: OSC (titles,
hyperlinks), cursor moves, screen clears and every other control sequence are stripped. It has 5
seconds and 1 MiB of output; on a timeout, a non-zero exit, too much output or a missing program
the pane shows the built-in diff under a one-line `Formatter failed (…)` note. Formatted output
has no reliable hunk headers, so `a` asks about the whole file while a formatter is in use.

**Viewer app** (`viewer`): a full-screen terminal program that takes over the terminal.

| Value | Runs |
|---|---|
| `none` | Nothing; `/diff` opens the overlay (default) |
| `lazygit` | `lazygit` |
| `hunk` | `hunk diff` |
| `tig` | `tig status` |
| `gitui` | `gitui` |
| `custom` | `viewerCommand` |

`/diff` and the `[Git diff]` button run it in the repository root (of `directory` when given),
handing the terminal over the way Pi does for its external editor: Pi's screen stops, the app
owns the terminal, and Pi redraws when it exits (even if it fails). Afterwards the UI's FILES
panel and an open overlay re-read Git. It never opens while an approval, question or other pi-ano
dialog is open, and never outside the terminal UI. A missing program gets a notice suggesting you
install it. A Pi whose TUI cannot stop and start gets a notice to use `/diff --builtin`.

Commands are split into arguments without a shell: quotes group words, a backslash escapes the
next character, and there are no pipes, variables or globs.

### How it connects

Depends only on `@anorebel/pi-ano-shared` (config, command splitting, settings contract). It
registers its Git diff rows with the settings hub when that is loaded, and emits
`pi-ano:diff-review:git-changed` after a viewer app exits so the UI's FILES panel refreshes. It won't open while an approval or question is active
(`local-permissions:prompt-state`), and announces the overlay on `local-permissions:ui-lease` so
the settings hub and pringled's helpers stay out of the way. The settings hub's Tools tab offers
a `/diff` handoff.

Part of [pi-ano](https://github.com/AnoRebel/pi-ano). MIT License
