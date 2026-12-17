---
"@anorebel/pi-ano-subagents": minor
---

Sub-agents can run through external agents over the Agent Client Protocol (Claude Code, OpenCode, Gemini CLI, Codex, any ACP command): name them under `acp` in `subagents.json` and pick one with `acp:` in a template or profile. Runs keep cards, the thread, the run guard, stop, steer, resume (when the agent can load sessions) and failure reports. Their permission requests go to you in a dialog and are rejected where no one can answer; nothing is allowed by default.
