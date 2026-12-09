---
description: Gather context with sub-agents, then ask the clarifying questions that matter
argument-hint: "[topic]"
---

Before planning or implementing, gather context with the `subagent` tool, based on our discussion and my intent.

Use `scout` to inspect the relevant local files, existing patterns, constraints, tests and likely integration points. Add `researcher` when external docs, recent sources or ecosystem context would improve the answer. Give each a specific brief, and ask them to return concise findings plus the open questions that still matter for implementation confidence.

Yield while they run; their results wake you. Then summarize what we know and ask me the unresolved questions, with `ask_user` when that tool is available, otherwise in your reply, until we share an understanding of what to build.

$@
