# @anorebel/pi-ano-panels

Three sidebar panels for the [pi-ano UI](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme):
todos from rpiv-todo, subagent runs from pi-ano-subagents or pi-subagents, and diagnostics from pi-lens. Each panel
reads its provider's public signals (session entries, event-bus RPC, events) and imports none of
them, so a missing provider only changes what the panel says.

![Todos, subagents and diagnostics panels](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/panels.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-panels
```

Needs `@anorebel/pi-ano-ui` installed to show anything; without it the panels register nothing.

## What it adds

| Panel | Provider | Source |
|---|---|---|
| TODOS (`todos`) | rpiv-todo | Replays the session branch: the latest `rpiv-todo-state` custom entry, else the last `todo` tool result. Refreshes after `todo` calls, tree moves and compaction. Says "rpiv-todo not loaded" when there is no `todo` tool. |
| SUBAGENTS (`subagents`) | pi-ano-subagents or pi-subagents | Asks for `pi-ano:subagents:runs:v1` at `session_start` and redraws on each push from [pi-ano-subagents](https://github.com/AnoRebel/pi-ano/tree/main/packages/subagents#readme). When that does not answer, calls pi-subagents' `subagents:rpc:v1` `status` method after `subagents:rpc:v1:ready`, the `subagent:*` change events and each `subagent` tool call. Shows running and finished runs with elapsed time and, from pi-ano-subagents, cost and the fleet shortcut (`ctrl+alt+s`; the panel itself takes no input), or "no subagent tool loaded". |
| DIAGNOSTICS (`diagnostics`) | pi-lens | Listens for `pilens:diagnostics` (v1, highest `seq` wins) and shows error and warning counts per file. Stays out of the sidebar until pi-lens is loaded or has sent an event. |

There are no commands, settings or config files.

## How it connects

Each panel registers on the UI's `pi-ano:panel:register:v1` event at `session_start`
(`registerPanel` from `@anorebel/pi-ano-ui`), and the UI draws it in place of its placeholder of
the same id. The extension entry points are `dist/todo.js`, `dist/workers.js` and `dist/lens.js`.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#other-packages).

MIT License
