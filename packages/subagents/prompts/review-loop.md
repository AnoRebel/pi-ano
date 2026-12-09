---
description: Implement, review with fresh sub-agents, fix, and repeat until clean or capped
argument-hint: "[implementation request or target] [max rounds]"
---

Run a review loop with the `subagent` tool. You control the loop and make the final call; sub-agents get concrete, role-specific tasks and do not manage the loop.

Cap it at 3 review rounds unless I give another number. A round is one set of fresh reviewers over the current diff after a worker pass.

1. If the invocation asks for implementation, launch one `worker` with the approved scope (`worktree: true` if other writers share the repository). If the current diff is already the target, start at review. Only one writer works in the checkout at a time.
2. Review: launch two or three `reviewer` sub-agents in one `run`, each with a distinct angle chosen from the change (correctness and regressions, tests, simplicity; security, performance or docs when relevant). They read files, commands and the diff, not this conversation, and do not edit. Ask for evidence-backed findings labelled P0/P1/P2 and a last line `Merge verdict: BLOCK`, `OK` or `OK with notes`.
3. Sort the findings into: P0 blockers or decisions that need me; P1 fixes worth doing now; P2 notes; feedback to drop, with a reason. If a reviewer raises an unapproved product, scope or architecture decision, stop and ask me.
4. If there are fixes worth doing now, launch one `worker` to apply only those, run the focused checks, and report changed files, commands with exit codes, and anything left undone. Do not give writers tight turn or token budgets.
5. Review again only when the fix pass changed something material.

Yield while sub-agents run; results wake you. Treat a worker's report as the start of review, not as done.

Stop when reviewers find no P0 and no P1 worth fixing now, when only optional or deferred feedback remains, when a decision needs me, or at the cap. Then inspect the final diff yourself, confirm the checks, and summarize: rounds run, fixes applied, checks, what was deferred, and why the loop stopped.

Implementation request, target, round cap or review focus:

$@
