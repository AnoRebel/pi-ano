# Ask

Two tools share one form and one queue.

## Tools

| Tool | Use |
|---|---|
| `ask_user_question` | The compatibility contract: 1–4 questions, 2–4 options, custom answers, notes, the exact legacy envelope and error codes. |
| `ask_user` | Background questions, `timeoutSeconds` with a `fallback`, statuses, notes, and delivery of waiting answers on the next turn. |

## Placement

Forms open inline above the composer by default. `~/.pi/agent/pi-ano/dialogs.json` sets the
default and per-dialog overrides; edit the file directly. The settings hub's Appearance tab shows
the current placement.

```json
{ "default": "inline", "perDialog": { "ask": "inline" } }
```

A form is shown through the shared dialog host with `blocked: { kind: "question" }`, so the
terminal reports Pi as waiting for an answer.

## Background and timeouts

- `background: true` returns `queued` at once; the form waits above the composer and the
  answer is delivered with `pi.sendUserMessage(..., { deliverAs: "followUp" })`.
- `timeoutSeconds` applies the question's `fallback` on expiry. The status is `expired`;
  a fallback is the model's guess and never approval.
- Skipping, deferring or expiring is not an answer.

## Compatibility

`ask_user_question` keeps the current name, schema, limits, reserved labels (`Other`,
`Type something.`, `Next`), error codes and envelope strings, so the automode relay, skills
and other extensions that call it keep working unchanged.

Duplicate registrations are reported at `session_start`; only one ask provider may be active.
Remove `pi-ask-user` or `rpiv-ask-user-question` when you install ask; `pi-ano migrate` does it
for you (see `docs/migration.md`). Nothing is disabled silently at startup.

## Settings owner

The Ask tab in `/settings-hub` shows placement and per-call behaviour as read-only rows; the
hub remains the only settings surface. `/ask-settings` prints the same summary.
