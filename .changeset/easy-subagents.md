---
"@anorebel/pi-ano-subagents": minor
"@anorebel/pi-ano-automode": minor
---

Starting sub-agents is easier and works headless. A task's `mode` defaults to inspect (read-only; edit is never assumed). `acp: "claude"` (or `codex`, `gemini`, `opencode`) on a task runs it through that agent with no `subagents.json`, and the task's `model` and `thinking` are passed as the agent's session options (`session/set_config_option`); `subagents.json` `acp.<name>.options` sets fixed ones. Argument repair reads `model: "inspect"` as mode, accepts one task at the top level (also Claude Code's field names), moves a top-level `cwd` into the tasks and drops `timeoutMs` on run. Automode lets read-only sub-agent calls, sub-agent `report.md` reads and `SKILL.md` reads through without a dialog, so they also work in print mode and editors without prompts.
