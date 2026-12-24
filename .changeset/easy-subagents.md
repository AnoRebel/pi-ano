---
"@anorebel/pi-ano-subagents": minor
"@anorebel/pi-ano-automode": minor
"@anorebel/pi-ano-shared": minor
---

Starting sub-agents is easier and works headless. A task's `mode` defaults to inspect (read-only; edit is never assumed). `acp: "claude"` (or `codex`, `gemini`, `opencode`) on a task runs it through that agent with no `subagents.json`, and the task's `model` and `thinking` are passed as the agent's session options (`session/set_config_option`); `subagents.json` `acp.<name>.options` sets fixed ones. Argument repair reads `model: "inspect"` as mode, accepts one task at the top level (also Claude Code's field names), moves a top-level `cwd` into the tasks and drops `timeoutMs` on run. Automode lets read-only sub-agent calls, sub-agent `report.md` reads and `SKILL.md` reads through without a dialog, so they also work in print mode and editors without prompts.

Agents can talk to each other and to the main agent under automode: `contact_agent`, `message`, `board`, `diff` and `remember` no longer ask (or get refused in print mode), nor do `reply`, `steer`, `followUp`, read-only nested runs and councils. Whether a call is read-only is now decided from the agent it resolves to, custom ones and profiles included. Sub-agents load automode in print mode too; before, they ran there without its checks. A question the main agent already answered no longer wakes it again, and the planners of `/goal` and missions know your own agents. A council started by the agent in an editor (RPC) shows its cost question there.
