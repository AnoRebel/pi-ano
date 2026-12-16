# @anorebel/pi-ano-subagents

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-shared@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-shared@0.11.0

## 0.10.1

### Patch Changes

- eef3efb: Agents still get skills you excluded from your own sessions with Pi's `skills` setting, as long as they are installed in `~/.agents/skills` or the agent dir's `skills` folder (e.g. `designer` keeps its design skills while they stay out of every request).
- @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-shared@0.7.0

## 0.6.2

### Patch Changes

- @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-shared@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- f5ccf3e: Prompt shortcuts no longer load twice when the package is listed in object form (`{"source": ...}`), and `/parallel-research` loads (its description is quoted YAML).
- @anorebel/pi-ano-shared@0.4.1

## 0.4.0

### Minor Changes

- bfdbe67: LSP checks for edit runs, like pi-subagents' watchdog: the files an edit run changed are checked by a language server (TypeScript/JavaScript, Python, Go, Rust; or fresh pi-lens diagnostics), and errors and warnings are appended to its report for the reviewer and acceptance gate, with a timeout, capped output and the server killed afterwards. Configure with `lsp` in `subagents.json`; `/subagents doctor` lists the servers. Built-in agents now prefer installed skills when present (planner: writing-plans, brainstorming; worker: test-driven-development, verification-before-completion, systematic-debugging; reviewer: requesting-code-review, verification-before-completion), a new `designer` agent prefers the impeccable and taste design skills, templates accept `preferredSkills`, and `agents.<name>.skills` in `subagents.json` overrides them. `pi-ano migrate` no longer lists LSP checks among what is not carried over.
- 9ba00cb: Subagents: workflow scripts and prompt shortcuts, the two pi-subagents features that were not carried over.
  
  - A workflow can be a `.js` or `.mjs` file (and `.ts` where the runtime loads TypeScript) in the workflow folders. Its default export drives sub-agents with `wf.run`, `wf.parallel`, `wf.chain`, `wf.gate` and `wf.ask`, and its return value becomes the chain's `output`. Scripts run in a worker thread with a deadline, so a load error, throw or busy loop fails the workflow, never Pi; their children are checked and launched like a Markdown workflow's. Project scripts load only when Pi trusts the project. They work detached and on schedules.
  - Prompt shortcuts `/parallel-review`, `/review-loop`, `/parallel-research`, `/gather-context-and-clarify` and `/parallel-cleanup`, offered with the skill; `"prompts": false` in `subagents.json` turns them off.
  - `pi-ano migrate` no longer lists these two as not carried over.
  - Shared `scanImports` accepts a computed `import()` on a line marked `// packaging: user code, loaded at runtime` (the script worker's import of the user's file).

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0

## 0.3.0

### Minor Changes

- 81166ba: Sub-agents can now outlive Pi: `detach: true` runs work in a detached runner (a headless Pi), and the next session in the project picks up its status, results, questions and messages. Approvals there follow automode without a dialog (what it would ask about is denied). Also new: `/council` (several models, then a synthesis, with a cost estimate first), missions (plan, then each step worked and reviewed; pause and resume), schedules (interval or cron, run detached whether Pi is open or not), `context: "fork"` children, acceptance gates in workflows, whole-chain resume, `researcher` and `evidence-auditor` agents with web search through pi-ano-search, and per-agent `skills`, `extensions` and `memory`. `/subagents doctor` lists runners and schedules; `/subagents cleanup` stops stuck runners. `pi-ano migrate`'s warning lists what is still not carried over.
- 7c1e13e: Subagents become a full replacement for npm `pi-subagents`:
  
  - Built-in agents (scout, planner, worker, reviewer, oracle, delegate) as Markdown templates you can replace globally or per project; per-agent profiles (`agents`: model, thinking, tools, limits).
  - `chain` (steps run in order, tasks within a step in parallel, `{previous}` hands reports on) and saved `workflow`s (built-in `review` and `implement`; your own in `subagent-workflows/`).
  - Runs keep working through `/reload`; quitting or switching sessions ends them `interrupted` and resumable from their transcripts. Runs are recorded in the session and shown again after a restart. `wait` blocks on runs and chains.
  - `worktree: true` gives an edit task its own Git worktree and branch; `merge` shows the diff, squashes it into the checkout, or discards it.
  - Nested sub-agents up to `maxDepth` (2 by default).
  - Messages between sub-agents and the agent (`message` and `board` tools in children), delivered once and in order, rate-limited and guarded.
  - A run guard: per-task deadlines, turn, token and cost budgets, idle detection and repeated-tool-call detection, each stopping the run with a report.
  - A fleet view (`/subagents`, `ctrl+alt+s`) with chains, nesting, mail counts, stop and resume; the thread view offers steer or follow-up and stays out of the sidebar's column. `/subagents doctor`, `/subagents cost`, `/subagents merge`.
  - Compatibility with extensions written for pi-subagents: `subagents:rpc:v1`, the `prompt-template:subagent:*` delegation events, runtime agent registration, capability ceilings and the `subagent:*` lifecycle events.
  - Works in RPC, print and JSON modes; in print and JSON, launches wait for their results.
  - Settings move to `~/.pi/agent/pi-ano/subagents.json` like every other pi-ano package (the `minimalSubagents` key in `settings.json` is still read when the file is missing, and `/subagents doctor` says so); run data and worktrees move to `~/.pi/agent/pi-ano/subagents/` (the old `minimal-subagents/` directory can be deleted); the widget id is `pi-ano-subagents`.
  
  Panels: the SUBAGENTS panel shows interrupted runs as stopped, per-run cost, and the fleet shortcut. pi-ano: the migrate warning lists what is still not carried over from pi-subagents.

### Patch Changes

- Updated dependencies [43ad222]
  - @anorebel/pi-ano-shared@0.3.0

## 0.2.0

### Minor Changes

- 920867a: New `@anorebel/pi-ano-subagents`: a lean `subagent` tool adapted from GaganSD's pi-subagents (MIT). One run takes 1–4 tasks in inspect (read-only) or edit mode, each in a fresh in-process Pi session; `/subagents` steers, replies to or stops them. Child sessions load automode's relay carrier and automode itself, so their approvals and `ask_user_question` reach the owning session. It stays inactive (no tool, command or skill) while npm `pi-subagents` is installed.
  
  The SUBAGENTS panel now shows pi-ano-subagents runs (`pi-ano:subagents:runs:v1`) and still reads pi-subagents when that is the provider. `pi-ano install` includes the new package; `pi-ano migrate` replaces `npm:pi-subagents` (with a backup, a warning listing what is not carried over, and `pi-ano revert`). The unwired subagent drill-in client (`createSubagentClient`, `createSubagentView`, `parseFleet`) is removed from `@anorebel/pi-ano-ui`.
