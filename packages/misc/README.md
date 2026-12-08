# @anorebel/pi-ano-misc

Two small extensions for [pi-ano](https://github.com/AnoRebel/pi-ano). `queue-status` shows a
message queue's state as a status key. `session-defaults` sets environment variables from a file
before the session starts, so you can give other extensions a baseline without editing your shell.

## Install

```bash
pi install npm:@anorebel/pi-ano-misc
```

## What it adds

| Extension | Use |
|---|---|
| `queue-status` | Listens for `queue-steer:state` (`{ pending, paused, blocked }`) from a queue extension and publishes the `queue-steer` status key: the pending count, with `paused` or `control` when set. Clears on shutdown. |
| `session-defaults` | Reads `session-defaults.json` when the extension loads and sets each variable that is not already set. The shell environment always wins; a malformed file is ignored. Ships no defaults. |

No commands or settings tab.

## Configuration

`~/.pi/agent/pi-ano/session-defaults.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`):

```json
{ "env": { "SOME_EXTENSION_FLAG": "0" } }
```

Values must be strings.

## How it connects

`queue-status` needs a queue extension that emits `queue-steer:state` on Pi's event bus; it does
nothing without one. Both extensions use `@anorebel/pi-ano-shared` for the config path.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#other-packages).

MIT License
