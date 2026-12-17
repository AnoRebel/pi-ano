---
"@anorebel/pi-ano-subagents": minor
---

A blocking `wait` now draws live cards for the runs it waits on, and in the TUI `ctrl+b` ends the wait early with each run's status (nothing is stopped; the runs still wake the agent). The key is `backgroundKey` in `subagents.json` (`"off"` disables it) and is only taken while a wait blocks and the editor has focus. Detached runs get the same live cards, read from their runner's status file.

A run that fails, is stopped, hits its deadline or run guard, or is interrupted now reaches the agent as an error result (in wake-ups, `wait`, `status` and `resume`) with its last assistant text (`Partial output before the failure:`), why it ended, its transcript path and a ready resume hint. Stopped runs (by the person, the deadline or the run guard) can now be resumed with their context, and a finished run takes `resume` with a `message` as a follow-up.

A prompt starting with `@<name> ` (a run's name such as `@scout-2`, a template name, or an ID) goes to that sub-agent: steered while it works, answering its question, or resumed with the message. `@` completion offers the names next to file completion. `"mentions": false` turns it off.

Malformed tool arguments from weaker models (a single item for a list, lists as JSON strings, `null` optional fields, booleans and numbers as strings, the whole object inside one string field) are repaired before validation, and the result says so. A missing required field is never invented.
