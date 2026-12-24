---
"@anorebel/pi-ano-subagents": patch
---

Fix: the run guard no longer stops an ACP agent such as Claude Code after ten different tool calls in a row. claude-agent-acp announces calls without their input, so they looked like one repeated call. Real loops are still caught, and the transcript now records each call's actual title and input.
