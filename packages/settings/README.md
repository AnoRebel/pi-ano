# @anorebel/pi-ano-settings

A settings hub for [pi-ano](https://github.com/AnoRebel/pi-ano): `/settings-hub` opens one tabbed
screen for Pi's own settings and for every pi-ano package that registers a settings owner. The hub
keeps no second copy of anyone's settings. Each owner supplies its rows and saves its own
changes, and a row that belongs to another command hands off to it instead.

![Settings hub](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/settings-hub.png)

![MCP tab](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/mcp.png)

![Jobs tab](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/jobs.png)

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
| General | Pi settings | Startup display, collapse changelog (saved as User defaults); `/settings` handoff. |
| Models | built in | Current model, choose model, thinking level, providers. |
| Tools | built in | One toggle per tool, for this session only; permission policy points to the Automode tab. |
| MCP | built in | Servers found in `~/.pi/agent/mcp.json`, `.pi/mcp.json`, `.mcp.json` and `~/.config/mcp/mcp.json`; `/mcp` handoff when pi-mcp-adapter is loaded. |
| Jobs | built in | Background jobs from pi-background-tasks: list, refresh, stop one, stop all. |
| Appearance, Ask, Search, Automode, Helpers | other packages | Shown only when that package (ui, ask, search, automode, pringled) registered its owner this session. |

Keys: `tab`/`shift+tab` or `←`/`→` switch tabs, `↑`/`↓` move, `enter`/`space` change or open a
row, `/` searches, `ctrl+↑`/`ctrl+↓` jump between groups, `esc`
closes. Closing with unsaved edits asks first. A handoff row closes the hub and puts its command
in an empty composer; you press Enter.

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
      rows: () => [{ id: "mine:x", label: "X", group: "Mine", scope: "Owner", kind: "readonly", value: "on", help: "…" }],
    });
  } catch { /* hub not installed */ }
});
```

- [`ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme),
  [`ask`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ask#readme),
  [`automode`](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme),
  [`search`](https://github.com/AnoRebel/pi-ano/tree/main/packages/search#readme) and
  [`pringled`](https://github.com/AnoRebel/pi-ano/tree/main/packages/pringled#readme) register owners.
- The hub uses `@anorebel/pi-ano-ui`'s dialog host (placement `settings`, centered by default),
  and announces itself on `local-permissions:ui-lease`. It closes when another owner's dialog
  takes a lease or a question or permission wait starts.
- Jobs talks to pi-background-tasks over its host EventBus v1
  (`pi-background-tasks:host:request:v1`); without it the tab says the service is not answering.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#anorebelpi-ano-settings--settings-hub).

MIT License
