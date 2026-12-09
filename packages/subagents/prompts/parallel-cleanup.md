---
description: Parallel cleanup review after implementation (slop and verbosity passes)
argument-hint: "[scope or focus] [autofix]"
---

Run a parallel cleanup review of the current work with the `subagent` tool: two `reviewer` sub-agents in one `run`, in fresh context (no `context: "fork"` unless I ask). They read the repository, its instructions and the current diff from files and commands, not this conversation, and do not edit.

Reviewer 1, slop pass (pass the `deslop` skill if the session has it). Look in the changed scope for: comments that restate code, placeholders, stale rationale or debug leftovers; defensive checks that hide errors or re-validate trusted data; type escapes, broad casts and duplicated types; style drift from nearby code; generated-sounding docs, changelog text, UI copy or test names; pass-through wrappers, dead helpers and duplicated test setup. Tool output is a lead, not a verdict: report only concrete issues with evidence, file:line and the smallest safe fix.

Reviewer 2, verbosity pass (pass the `verbosity-cleaner` skill if the session has it). Look for: single-use helpers that paraphrase an expression; temporaries that only name obvious expressions; branches that can become direct returns; repeated boilerplate an existing helper covers; tests that repeat what a cheaper test covers; prose that says the same thing twice. Shorter wins only when it is clearer and keeps behaviour, error signals, cleanup and local style.

Yield while they run; their results wake you. Then sort the feedback into fixes worth doing now, optional improvements, and feedback to drop or defer (with a reason). Do not apply every suggestion blindly.

If the invocation contains the word `autofix`, it is a control word, not scope: apply only the fixes worth doing now, check them, and summarize; edit nothing if there are none. Without it, ask before applying, ending with:

```text
Reply with [1], [2], or further instructions:
[1] Apply only the fixes worth doing now.
[2] Apply those plus the optional improvements.
```

Scope or focus:

$@
