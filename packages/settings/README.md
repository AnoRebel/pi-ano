# @anorebel/pi-ano-settings

A settings hub for [pi-ano](https://github.com/AnoRebel/pi-ano): `/settings-hub` opens one tabbed
screen for Pi's own settings and for every pi-ano package that registers a settings owner. The hub
keeps no second copy of anyone's settings. Each owner supplies its rows and saves its own
changes, and a row that belongs to another command hands off to it instead.

![Settings hub](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/settings-hub.png)

![MCP tab](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/mcp.png)

![Jobs tab: this project's background jobs, with Stop on the running one, and the job settings](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/jobs.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-settings
```

As a library (owner registry and row contracts): `npm install @anorebel/pi-ano-settings` or
`jsr:@anorebel/pi-ano-settings`, with subpaths `./owners` and `./contracts`.

## What it adds

`/settings-hub` opens in an idle terminal session when no approval, question or other owned
dialog is open.

| Tab | Source | Rows |
|---|---|---|
| General | Pi settings | Startup display, collapse changelog, the Ctrl+G editor (saved as User defaults with Save); `/settings` handoff. |
| Models | built in | This session's model and thinking level; the default model, default thinking and the models Ctrl+P cycles through (saved to Pi's settings); `/login`, `/logout`. |
| Tools | built in | One toggle per tool, for this session only; permission policy points to the Automode tab. |
| MCP | built in | With pi-mcp-adapter loaded, its live status (state and tool count per server, from its `pi-mcp-adapter/status/v1` event). Before that, servers from the files it loads, in its precedence order: its `imports` (Claude Code, Cursor, OpenCode, VS Code, Windsurf), `~/.config/mcp/mcp.json`, `~/.agents/mcp.json`, `~/.agents/mcp/mcp.json`, `~/.pi/agent/mcp.json`, `~/.pi/agent/mcp-adapter.json`, then the project's `.mcp.json`, `.pi/mcp.json` and `.pi/mcp-adapter.json`; `disabled: true` and Pi's `enabled: false` both count as disabled. With pi-mcp-adapter loaded, a server row prepares `/mcp-adapter enable\|disable <name>`; `/mcp` adds, signs in or removes. |
| Jobs | pi-ano-misc | This project's background jobs (Stop on a running one asks first) and the job settings: keep running after Pi quits, footer, dock shortcut, log cap, retention. Shown when misc is loaded. With pi-background-tasks loaded, its jobs are listed here too (refresh, stop one, stop all). |
| Sessions | built in, when `@moyai/pi-session-hoarder` is installed | Session backups: turn them on or off, how often a copy is saved, location, size on disk, and **Prune old copies**, which deletes superseded copies no session record or upload receipt points to (never anything from the last hour). Writes hoarder's own `session-hoarder.json`; on/off and the interval apply after `/reload` (`↻`, Ctrl+R in the hub). |
| Appearance, Ask, Search, Automode, Subagents, Memory, Helpers | other packages | Shown only when that package (ui, ask, search, automode, subagents, memory, pringled) registered its owner this session. Appearance also holds diff-review's **Git diff** group (formatter, viewer app and their custom commands), so it shows when only diff-review is loaded. Subagents holds whether failed runs pass their last text to the agent, `@name` mentions and the stop-waiting key, each applied after `/reload`. Helpers also holds pringled's **Browser review (/feedback)** add-on: its status and size, **Install (~195 MB)** and **Remove**, applied without a reload. |

### Rows and what Enter does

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

### When changes apply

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

## How it connects

Owners register on the `pi-ano:settings-owner:register:v1` event at `session_start`, scoped to
the session. `registerOwner` (from `@anorebel/pi-ano-shared`, re-exported at
`@anorebel/pi-ano-settings/owners`) throws when no hub is listening, so packages treat the hub
as optional:

```ts
import { registerOwner } from "@anorebel/pi-ano-settings/owners";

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
from `@anorebel/pi-ano-settings/editors` (`createPicker`, `createInputEditor`, `modelChoices`).

- [`ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme),
  [`ask`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ask#readme),
  [`automode`](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme),
  [`search`](https://github.com/AnoRebel/pi-ano/tree/main/packages/search#readme),
  [`subagents`](https://github.com/AnoRebel/pi-ano/tree/main/packages/subagents#readme),
  [`misc`](https://github.com/AnoRebel/pi-ano/tree/main/packages/misc#readme) (Jobs) and
  [`pringled`](https://github.com/AnoRebel/pi-ano/tree/main/packages/pringled#readme) register owners.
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

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#anorebelpi-ano-settings--settings-hub).

MIT License
