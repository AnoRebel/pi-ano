---
description: Parallel sub-agent review of the current work, then one list of what to fix
argument-hint: "[target or focus] [autofix]"
---

Review the current work with parallel reviewers, using the `subagent` tool.

Launch two to four `reviewer` sub-agents in one `run` (fresh context: do not set `context: "fork"` unless I ask). Each reviews from files, commands and the current diff, not from this conversation. Give each a distinct angle chosen from the request, the plan and the diff; if I name angles, use mine. Useful angles: correctness and regressions; tests and validation; simplicity and maintainability; plus security, UX, docs or type safety when the change calls for it.

Brief every reviewer with its angle and the review target. Ask for findings backed by evidence (file:line, a failing test or repro, or a contradicted contract) that the target caused or made reachable, labelled P0 (blocks merge), P1 (fix before release) or P2 (note), and a last line `Merge verdict: BLOCK`, `OK` or `OK with notes`; or exactly `No issues found.` Reviewers do not edit files.

Yield while they run; their results wake you. Then sort what they found into:
- fixes worth doing now
- optional improvements
- feedback to drop or defer, with a short reason

Do not apply every suggestion blindly.

If the invocation contains the word `autofix`, it is a control word, not part of the target: after sorting, apply only the fixes worth doing now, check them, and summarize; edit nothing if there are none. Without it, ask before applying, ending with:

```text
Reply with [1], [2], or further instructions:
[1] Apply only the fixes worth doing now.
[2] Apply those plus the optional improvements.
```

Review target or focus (a URL, path or plan is the primary scope: read it first and pass it to every reviewer):

$@
