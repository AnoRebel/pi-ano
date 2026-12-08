---
"@anorebel/pi-ano-subagents": minor
"@anorebel/pi-ano": patch
---

Sub-agents can now outlive Pi: `detach: true` runs work in a detached runner (a headless Pi), and the next session in the project picks up its status, results, questions and messages. Approvals there follow automode without a dialog (what it would ask about is denied). Also new: `/council` (several models, then a synthesis, with a cost estimate first), missions (plan, then each step worked and reviewed; pause and resume), schedules (interval or cron, run detached whether Pi is open or not), `context: "fork"` children, acceptance gates in workflows, whole-chain resume, `researcher` and `evidence-auditor` agents with web search through pi-ano-search, and per-agent `skills`, `extensions` and `memory`. `/subagents doctor` lists runners and schedules; `/subagents cleanup` stops stuck runners. `pi-ano migrate`'s warning lists what is still not carried over.
