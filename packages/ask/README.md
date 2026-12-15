# @anorebel/pi-ano-ask

Lets the model ask you questions. `ask_user` takes `single`, `multi` and `text` questions, can
ask in the background and can time out to a fallback. The form opens inline above the composer
through the pi-ano dialog host, with options, a custom answer and notes. Pending and answered
questions are journalled in the session, so they survive `/reload` and resume.

![Ask settings tab](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/ask.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-ask
```

Remove `pi-ask-user` or `rpiv-ask-user-question` first: only one ask provider may be active, and
duplicate tool registrations are reported at `session_start`.

As a library (form state, journal, delivery planner, legacy executor): `npm install @anorebel/pi-ano-ask`
or `jsr:@anorebel/pi-ano-ask`.

## What it adds

| Kind | Name | Use |
|---|---|---|
| Tool | `ask_user` | Questions of type `single`, `multi` or `text`. `background: true` returns `queued` at once and delivers the answer later as a message; `timeoutSeconds` applies each question's `fallback` on expiry (status `expired`). ~250 tokens per request. |
| Tool | `ask_user_question` | The rpiv-ask-user-question contract (name, schema, limits, envelope, error codes). Opt-in with `legacyTool: true`; ~200 tokens per request. |
| Command | `/answer` | Turns the last assistant message's prose questions into a form (one side call to the chat model). |
| Command | `/ask-panel` | Opens the first waiting question. |
| Command | `/ask-settings` | Prints placement, legacy tool and notification settings. |
| Settings tab | Ask | Placement (saved to `dialogs.json`), legacy tool and notify (saved to `ask.json`) apply when chosen. The legacy tool is switched on or off at once (it is always registered, so it appears in the Tools tab even when off); on a Pi without tool switching it applies after `/reload` instead (marked `↻`; Ctrl+R in the hub reloads). Background and timeout are per call (read-only). |

Keys in a form: `t` switches single/multi select, `Ctrl+L` answers later, Pi's paste key pastes
files, images or text, `n` adds a note, `s` skips, `c` cancels with a reason.

## In an editor (ACP)

Under [pi-acp](https://github.com/svkozak/pi-acp) there is no terminal UI, so questions arrive as the
editor's choice prompts: one per single-choice question, and for multi-choice one prompt per pick
until you choose ✓ Done. pi-acp can't show text input yet, so free-text questions come back
unanswered. Before, both tools failed there with `no_custom_ui`.

## Configuration

`~/.pi/agent/pi-ano/ask.json` (applies on `/reload`):

```json
{ "legacyTool": false, "notify": "bell" }
```

`notify` is `bell`, `osc9`, `osc777` or `off`. `ask_user_question` is not registered while the
legacy local permissions extension (`~/.pi/agent/extensions/permissions/index.ts`) exists, because
that extension provides it. `pi-ano migrate` turns `legacyTool` on for users of
`rpiv-ask-user-question` or that extension.

Form placement comes from `~/.pi/agent/pi-ano/dialogs.json`:

```json
{ "default": "inline", "perDialog": { "ask": "inline" } }
```

Placements are `inline`, `centered` or `auto`.

## How it connects

- Opens its form through [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme)'s
  dialog host, marked as a question wait.
- Registers the Ask tab with [`@anorebel/pi-ano-settings`](https://github.com/AnoRebel/pi-ano/tree/main/packages/settings#readme)
  when the hub is loaded.
- [`@anorebel/pi-ano-automode`](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme) imports its
  legacy executor to answer `ask_user_question` calls relayed from subagents.

Full details: [docs/ask.md](https://github.com/AnoRebel/pi-ano/blob/main/docs/ask.md). Journal,
delivery, `/answer` and paste are adapted from
[pi-ask](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-ask) (MIT, Gagan Devagiri).

MIT License
