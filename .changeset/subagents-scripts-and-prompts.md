---
"@anorebel/pi-ano-subagents": minor
"@anorebel/pi-ano": patch
"@anorebel/pi-ano-shared": patch
---

Subagents: workflow scripts and prompt shortcuts, the two pi-subagents features that were not carried over.

- A workflow can be a `.js` or `.mjs` file (and `.ts` where the runtime loads TypeScript) in the workflow folders. Its default export drives sub-agents with `wf.run`, `wf.parallel`, `wf.chain`, `wf.gate` and `wf.ask`, and its return value becomes the chain's `output`. Scripts run in a worker thread with a deadline, so a load error, throw or busy loop fails the workflow, never Pi; their children are checked and launched like a Markdown workflow's. Project scripts load only when Pi trusts the project. They work detached and on schedules.
- Prompt shortcuts `/parallel-review`, `/review-loop`, `/parallel-research`, `/gather-context-and-clarify` and `/parallel-cleanup`, offered with the skill; `"prompts": false` in `subagents.json` turns them off.
- `pi-ano migrate` no longer lists these two as not carried over.
- Shared `scanImports` accepts a computed `import()` on a line marked `// packaging: user code, loaded at runtime` (the script worker's import of the user's file).
