---
description: "Parallel sub-agent research: external evidence, local code context and trade-offs"
argument-hint: "[question or angles]"
---

Build a grounded answer to the current question with parallel research sub-agents, using the `subagent` tool.

Launch two or three sub-agents in one `run`, in fresh context (no `context: "fork"` unless I ask), each with a distinct angle. Unless I name angles, use:

1. External evidence: `researcher` finds current, authoritative sources (official docs, specs, release notes, issues, benchmarks).
2. Local context: `scout` maps the relevant files, existing patterns, constraints, tests and integration points in this repository.
3. Trade-offs: `researcher` or `scout`, whichever fits, compares options, risks, edge cases, maintenance cost and how each could be checked.

Adapt them to the question: docs and recent examples for library or API questions; module boundaries and migration cost for architecture; failure modes and call paths for debugging; recent developments for anything time-sensitive. `researcher` needs @anorebel/pi-ano-search; without it, use `scout` and say what was not checked.

Ask each for concise findings with evidence (file:line for local findings, links for external ones), confidence and gaps, and what the findings imply. This is research only: no edits.

Yield while they run; their results wake you. Then answer with: what we know, what the codebase implies, trade-offs and risks, gaps and assumptions, and the recommended next step. If findings disagree, say so instead of smoothing it over.

$@
