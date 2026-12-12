# Ask

`ask_user` lets the model ask you structured questions. The legacy `ask_user_question` contract
is still there, off by default. Both share one form, one queue and one session journal.

## Tools

| Tool | Use |
|---|---|
| `ask_user` | Questions of type `single`, `multi` or `text`; `background`, `timeoutSeconds` with a `fallback`, statuses, notes. Always registered. |
| `ask_user_question` | The compatibility contract: 1–4 questions, 2–4 options, custom answers, notes, the exact legacy envelope and error codes. Registered only with `legacyTool: true`. |

## Commands and keys

| Command | Use |
|---|---|
| `/answer` | Turn the last assistant message's prose questions into a form. One side call to the current chat model extracts them; your answers go out as the next message. |
| `/ask-panel` | Open the first waiting question (background, deferred or recovered). |
| `/ask-settings` | Print placement, legacy tool and notification settings. |

In a form: `↑↓` move, `Enter` select, `Space` toggle, `Tab` next question, `n` note, `t` switch
the question between single and multi select, `s` skip, `c` cancel with a reason, `Ctrl+L` answer
later, Pi's paste key (`Ctrl+V` by default) pastes copied files, an image (saved to a temp file;
its path is pasted) or text into the answer. `Esc` cancels a blocking form and puts a queued form
away.

## Placement

Forms open inline above the composer by default. `~/.pi/agent/pi-ano/dialogs.json` sets the
default and per-dialog overrides; edit the file directly, or pick the form's placement in the
settings hub's Ask tab (it writes `perDialog.ask` and keeps the rest of the file). The Appearance
tab shows the current default.

```json
{ "default": "inline", "perDialog": { "ask": "inline" } }
```

A form is shown through the shared dialog host with `blocked: { kind: "question" }`, so the
terminal reports Pi as waiting for an answer.

## Background, deferred and recovered questions

- `background: true` returns `queued` at once with a `requestId` and `pending` count; the agent
  keeps working.
- `Ctrl+L` on a blocking form returns `deferred` to the agent; the form joins the queue with its
  draft.
- A form left open when Pi stopped (quit, crash, `/reload`) comes back in the queue with its
  draft, unless the conversation has moved past it.

Queued forms wait in request order and open one at a time, only while the composer is empty, so a
draft you are typing is never taken over. A line under the composer counts what waits;
`/ask-panel` opens it. `Esc` or `Ctrl+L` puts a queued form away until `/ask-panel`. A blocking
question takes over while it is open; the queued form returns afterwards with its draft.

The answer arrives as a message that names the request and each question, so it stands without
the original call in context:

- the agent is working: the answer joins at its next turn boundary;
- the agent is idle: the answer wakes it;
- a cancellation, or anything left after you abort the run, is added without starting a turn.

## Journal and replay

Every form, draft and outcome is appended to the session as a `pi-ano-ask:journal` custom entry
(never model context). State is rebuilt from the active branch on start, resume, fork, `/reload`
and tree moves, so a form asked on another branch does not exist here. Delivery is exactly-once:
an answer counts as delivered when its `pi-ano-ask:answer` message is on the branch. A blocking
answer that was journalled but whose tool result never reached the branch (Pi died in between) is
sent as a message instead, once.

**Privacy.** Answers, notes and unfinished drafts, typed text included, are stored in the Pi
session file.

## Timeouts

- `timeoutSeconds` applies each question's `fallback` (an option label) on expiry. The status is
  `expired`; `expired` lists the questions answered by fallback. A fallback is the model's guess
  and never approval.
- The form shows the countdown and marks the fallback option. Any key you press in the form stops
  the clock for good; the form then waits like any other.
- Queued forms never count down.
- Skipping, cancelling, deferring or expiring is not an answer. The rules ride in those results,
  so they cost context only when they happen.

## Configuration

`~/.pi/agent/pi-ano/ask.json`, read at startup (changes apply on `/reload`):

| Key | Default | Effect |
|---|---|---|
| `legacyTool` | `false` | Register `ask_user_question` too (~200 tokens per request). |
| `notify` | `"bell"` | How a waiting question announces itself: `bell`, `osc9`, `osc777` or `off`. |

`ask_user_question` is never registered while the legacy local permissions extension
(`~/.pi/agent/extensions/permissions/index.ts`) exists: that extension registers it itself, and a
second registration would be a duplicate. `pi-ano migrate` sets `legacyTool: true` when your
settings had `rpiv-ask-user-question` or the old permissions extension, so the tool stays
available after the extension is parked (an explicit `legacyTool` is never changed).

## Context cost

Measured by loading the extension into a Pi session and counting the tool declaration plus the
system-prompt delta, at about 3.5 characters per token:

| Setup | Before | Now |
|---|---:|---:|
| `ask_user` | ~260 | ~250 (declaration ~240, prompt snippet ~10) |
| `ask_user_question` | ~200, always on | ~200, only with `legacyTool` |
| **Default total** | **~460** | **~250** |

The schema carries no per-field description prose and uses a plain string enum for `type`;
`test/footprint.test.ts` fails if either tool grows past its ceiling. `/answer` costs one side
call to the chat model when you run it, outside the conversation.

## Compatibility

`ask_user_question` keeps the current name, schema, limits, reserved labels (`Other`,
`Type something.`, `Next`), error codes and envelope strings, so the automode relay, skills
and other extensions that call it keep working unchanged. The automode relay registers its own
`ask_user_question` in child sessions and is not affected by `legacyTool`.

Duplicate registrations are reported at `session_start`; only one ask provider may be active.
Remove `pi-ask-user` or `rpiv-ask-user-question` when you install ask; `pi-ano migrate` does it
for you (see `docs/migration.md`). Nothing is disabled silently at startup.

## Settings owner

The Ask tab in `/settings-hub` edits placement (`dialogs.json`), the legacy tool and
notifications (`ask.json`); each change saves at once and Undo reverts it. Notifications apply to
the next question, and the legacy tool switches on or off at once (on a Pi without tool switching it applies after `/reload`, marked `↻`; Ctrl+R in the hub reloads). Background questions and the timeout are
chosen per call by the model, so those rows are read-only. While `ask.json` is invalid its rows
are read-only and the file is not overwritten.

Journal, delivery, `/answer`, clipboard paste and the `t` toggle are adapted from
[pi-ask](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-ask) (MIT, Gagan Devagiri).
