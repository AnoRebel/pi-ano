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
| TODOS (`todos`) | rpiv-todo | Replays the session branch: the latest `rpiv-todo-state` custom entry, else the last `todo` tool result. The header shows progress (`2/5`); a list longer than the panel hides completed rows first and ends with `+3 more (2 completed, 1 pending)`. Finished rows get out of the way at run boundaries: when every task is done the list clears as the run ends, otherwise completed rows stay until your next prompt. This is read from the branch (prompts and runs in it), so `/reload`, resuming and compaction show the same list; rpiv-todo's own data is untouched. Refreshes after `todo` calls, prompts, run ends, tree moves and compaction. Says "rpiv-todo not loaded" when there is no `todo` tool. |
| SUBAGENTS (`subagents`) | pi-ano-subagents or pi-subagents | Asks for `pi-ano:subagents:runs:v1` at `session_start` and redraws on each push from [pi-ano-subagents](https://github.com/AnoRebel/pi-ano/tree/main/packages/subagents#readme). When that does not answer, calls pi-subagents' `subagents:rpc:v1` `status` method after `subagents:rpc:v1:ready`, the `subagent:*` change events and each `subagent` tool call. Shows running and finished runs with elapsed time and, from pi-ano-subagents, cost and the fleet shortcut (`ctrl+alt+s`; the panel itself takes no input), or "no subagent tool loaded". |
| DIAGNOSTICS (`diagnostics`) | pi-lens | Listens for `pilens:diagnostics` (v1, highest `seq` wins) and shows error and warning counts per file. Stays out of the sidebar until pi-lens is loaded or has sent an event. |

### Stale todo reminder

When tasks are open and the model has gone 3 turns (assistant replies) without a `todo` call, each
model request ends with a short reminder that lists the open tasks (`#2 [in_progress] write tests`)
and asks it to update the list if it is out of date. It is added per request through Pi's `context`
hook, after the last message so the cached prefix is kept, only while the list is stale, and is never
saved in the session. Cost: ~40 tokens plus ~10 per open task (at most 10 listed), only on stale requests.
Off when rpiv-todo is not loaded.

The settings are in the UI's `ui.json` (Settings → UI → Todos): `todoReminder` (on) and
`todoReminderTurns` (3; 1–20, the hub offers 2, 3, 5 and 8). There are no commands or config files of
this package's own.

## How it connects

Each panel registers on the UI's `pi-ano:panel:register:v1` event at `session_start`
(`registerPanel` from `@anorebel/pi-ano-ui`), and the UI draws it in place of its placeholder of
the same id. The extension entry points are `dist/todo.js`, `dist/workers.js` and `dist/lens.js`.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#other-packages).

MIT License
