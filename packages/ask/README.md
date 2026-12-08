# @anorebel/pi-ano-ask

Lets the model ask you questions. Two tools share one form and one queue: `ask_user_question`
keeps the established rpiv-ask-user-question contract (name, schema, limits, envelope, error
codes), and `ask_user` adds background questions and timeouts with a fallback. The form opens
inline above the composer through the pi-ano dialog host, with options, a custom answer and notes.

![Ask settings tab](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/ask.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-ask
```

Remove `pi-ask-user` or `rpiv-ask-user-question` first: only one ask provider may be active, and
duplicate tool registrations are reported at `session_start`.

As a library (form state, queue, legacy executor): `npm install @anorebel/pi-ano-ask` or
`jsr:@anorebel/pi-ano-ask`.

## What it adds

| Kind | Name | Use |
|---|---|---|
| Tool | `ask_user_question` | 1–4 questions, 2–4 options each, custom answers and notes; waits for the answer. |
| Tool | `ask_user` | Questions of type `single`, `multi` or `text`. `background: true` returns `queued` at once and delivers the answer as a follow-up message; `timeoutSeconds` applies each question's `fallback` on expiry (status `expired`). |
| Command | `/ask-settings` | Prints dialog placement and per-call behaviour. |
| Settings tab | Ask | The same three values as read-only rows. |

`ask_user_question` is not registered while the legacy local permissions extension
(`~/.pi/agent/extensions/permissions/index.ts`) exists, because that extension provides it.

## Configuration

Ask has no config file of its own. Form placement comes from `~/.pi/agent/pi-ano/dialogs.json`:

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

Full details: [docs/ask.md](https://github.com/AnoRebel/pi-ano/blob/main/docs/ask.md).

MIT License
