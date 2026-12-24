---
"@anorebel/pi-ano-subagents": patch
---

Fixes for ACP agents, tested with Claude Code, Pi and OpenCode. The run guard no longer stops a run after ten different tool calls: agents announce calls before their input is complete, so they looked like one repeated call. Real loops are caught in all three. The transcript records each call's actual title, input and output. A run goes on when OpenCode ends its turn over a refused command, and a read-only run whose agent changed files without asking says so in its report.
