---
"@anorebel/pi-ano-subagents": minor
"@anorebel/pi-ano": patch
---

LSP checks for edit runs, like pi-subagents' watchdog: the files an edit run changed are checked by a language server (TypeScript/JavaScript, Python, Go, Rust; or fresh pi-lens diagnostics), and errors and warnings are appended to its report for the reviewer and acceptance gate, with a timeout, capped output and the server killed afterwards. Configure with `lsp` in `subagents.json`; `/subagents doctor` lists the servers. Built-in agents now prefer installed skills when present (planner: writing-plans, brainstorming; worker: test-driven-development, verification-before-completion, systematic-debugging; reviewer: requesting-code-review, verification-before-completion), a new `designer` agent prefers the impeccable and taste design skills, templates accept `preferredSkills`, and `agents.<name>.skills` in `subagents.json` overrides them. `pi-ano migrate` no longer lists LSP checks among what is not carried over.
