# @anorebel/pi-ano

## 0.20.0

### Patch Changes

- Updated dependencies [d457d64]
  - @anorebel/pi-ano-shared@0.20.0
  - @anorebel/pi-ano-automode@0.20.0
  - @anorebel/pi-ano-search@0.20.0

## 0.19.2

### Patch Changes

- @anorebel/pi-ano-automode@0.19.2
  - @anorebel/pi-ano-search@0.19.2
  - @anorebel/pi-ano-shared@0.19.2

## 0.19.1

### Patch Changes

- Updated dependencies [374f02f]
  - @anorebel/pi-ano-automode@0.19.1
  - @anorebel/pi-ano-search@0.19.1
  - @anorebel/pi-ano-shared@0.19.1

## 0.19.0

### Patch Changes

- Updated dependencies [fda23dc]
  - @anorebel/pi-ano-automode@0.19.0
  - @anorebel/pi-ano-shared@0.19.0
  - @anorebel/pi-ano-search@0.19.0

## 0.18.1

### Patch Changes

- Updated dependencies [8c7e026]
  - @anorebel/pi-ano-automode@0.18.1
  - @anorebel/pi-ano-search@0.18.1
  - @anorebel/pi-ano-shared@0.18.1

## 0.18.0

### Minor Changes

- `pi-ano doctor` flags local package paths in `settings.json` that no longer exist (for example the
  folders retired in 0.18), which Pi would fail to load on the next start.
- 9178f66: Merge fifteen packages into seven. `@anorebel/pi-ano-ui` now also holds the settings hub, the
  TODOS/SUBAGENTS/DIAGNOSTICS panel sources, the clipboard preview, the prompt stash and diff review;
  `@anorebel/pi-ano-automode` holds ask; `@anorebel/pi-ano-misc` holds the pringled helpers and memory.
  Commands, keys, settings tabs, config files and session data are unchanged, and each extension can
  still be switched off on its own with a filter in `settings.json`.
  
  `pi-ano migrate` and `pi-ano install` replace entries for the retired packages
  (`@anorebel/pi-ano-settings`, `-panels`, `-clipboard`, `-prompt-stash`, `-diff-review`, `-ask`,
  `-pringled`, `-memory`), and add automode before ui so the permission gate runs first. The settings
  owner API is `registerOwner` in `@anorebel/pi-ano-shared` (it was `@anorebel/pi-ano-settings/owners`).
  Pi-Bolt now compiles the pringled helpers too: misc no longer declares pi-feedback as a peer.

### Patch Changes

- Updated dependencies [9178f66]
  - @anorebel/pi-ano-shared@0.18.0
  - @anorebel/pi-ano-automode@0.18.0
  - @anorebel/pi-ano-search@0.18.0

## 0.17.0

### Patch Changes

- @anorebel/pi-ano-automode@0.17.0
  - @anorebel/pi-ano-search@0.17.0
  - @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- @anorebel/pi-ano-automode@0.16.0
  - @anorebel/pi-ano-search@0.16.0
  - @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- @anorebel/pi-ano-automode@0.15.1
  - @anorebel/pi-ano-search@0.15.1
  - @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-shared@0.15.0
  - @anorebel/pi-ano-automode@0.15.0
  - @anorebel/pi-ano-search@0.15.0

## 0.14.0

### Patch Changes

- @anorebel/pi-ano-automode@0.14.0
  - @anorebel/pi-ano-search@0.14.0
  - @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- @anorebel/pi-ano-automode@0.13.1
  - @anorebel/pi-ano-search@0.13.1
  - @anorebel/pi-ano-shared@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-automode@0.13.0
  - @anorebel/pi-ano-search@0.13.0
  - @anorebel/pi-ano-shared@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [30fda0b]
- Updated dependencies [845bed6]
  - @anorebel/pi-ano-search@0.12.0
  - @anorebel/pi-ano-shared@0.12.0
  - @anorebel/pi-ano-automode@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-automode@0.11.1
  - @anorebel/pi-ano-search@0.11.1
  - @anorebel/pi-ano-shared@0.11.1

## 0.11.0

### Patch Changes

- Updated dependencies [8a7c3a0]
- Updated dependencies [2ec5bdb]
  - @anorebel/pi-ano-automode@0.11.0
  - @anorebel/pi-ano-search@0.11.0
  - @anorebel/pi-ano-shared@0.11.0

## 0.10.1

### Patch Changes

- @anorebel/pi-ano-automode@0.10.1
  - @anorebel/pi-ano-search@0.10.1
  - @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- @anorebel/pi-ano-automode@0.10.0
  - @anorebel/pi-ano-search@0.10.0
  - @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Minor Changes

- d232d4d: `/feedback`'s browser review is now an optional ~195 MB add-on instead of a pringled dependency, so a fresh `bunx @anorebel/pi-ano install` drops from about 220 MB to about 25 MB. pi-feedback is an optional peer of pringled. When difit is missing, `/feedback` explains the add-on and offers to install it, then continues. You can also install it with `pi-ano install --feedback`, manage it with `pi-ano feedback install|remove|status`, or use the **Browser review (/feedback)** rows on the Helpers tab of `/settings`. It is installed with npm into `~/.pi/agent/pi-ano/vendor/feedback` and is never loaded as a Pi extension. Changes apply without a reload.

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0
  - @anorebel/pi-ano-automode@0.9.0
  - @anorebel/pi-ano-search@0.9.0

## 0.8.0

### Minor Changes

- 6bc4423: New optional package `@anorebel/pi-ano-memory`, off by default: a TypeScript port of pi-sleep-agent. It captures observations while you work, consolidates them in the background into provisional candidates (with Pi's current model, a chosen model or a CLI such as `claude -p`), and keeps permanent memory only after you promote it with `/sleep review` or `/sleep promote`. Safety follows upstream: redaction, quarantine, provenance rules, refusal as a verdict. Approved and provisional memory is injected as one cache-stable block within a character budget (default 3,000). The settings hub gains a Memory tab, and `pi-ano install` installs the package (still off); `migrate` leaves it alone.

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0
  - @anorebel/pi-ano-automode@0.8.0
  - @anorebel/pi-ano-search@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-shared@0.7.0
  - @anorebel/pi-ano-automode@0.7.0
  - @anorebel/pi-ano-search@0.7.0

## 0.6.2

### Patch Changes

- @anorebel/pi-ano-automode@0.6.2
  - @anorebel/pi-ano-search@0.6.2
  - @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- @anorebel/pi-ano-automode@0.6.1
  - @anorebel/pi-ano-search@0.6.1
  - @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- @anorebel/pi-ano-automode@0.6.0
  - @anorebel/pi-ano-search@0.6.0
  - @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- dd2790b: `pi-ano install`/`migrate` write clean package paths: a checkout path with a trailing slash no longer produces `//packages/...` entries (which Pi tracked as separate packages, duplicating changelog entries). Existing double-slash entries are replaced on the next run.
- @anorebel/pi-ano-automode@0.5.0
  - @anorebel/pi-ano-search@0.5.0
  - @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- Updated dependencies [37e2649]
  - @anorebel/pi-ano-automode@0.4.3
  - @anorebel/pi-ano-search@0.4.3
  - @anorebel/pi-ano-shared@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-shared@0.4.2
  - @anorebel/pi-ano-automode@0.4.2
  - @anorebel/pi-ano-search@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-automode@0.4.1
  - @anorebel/pi-ano-search@0.4.1
  - @anorebel/pi-ano-shared@0.4.1

## 0.4.0

### Patch Changes

- bfdbe67: LSP checks for edit runs, like pi-subagents' watchdog: the files an edit run changed are checked by a language server (TypeScript/JavaScript, Python, Go, Rust; or fresh pi-lens diagnostics), and errors and warnings are appended to its report for the reviewer and acceptance gate, with a timeout, capped output and the server killed afterwards. Configure with `lsp` in `subagents.json`; `/subagents doctor` lists the servers. Built-in agents now prefer installed skills when present (planner: writing-plans, brainstorming; worker: test-driven-development, verification-before-completion, systematic-debugging; reviewer: requesting-code-review, verification-before-completion), a new `designer` agent prefers the impeccable and taste design skills, templates accept `preferredSkills`, and `agents.<name>.skills` in `subagents.json` overrides them. `pi-ano migrate` no longer lists LSP checks among what is not carried over.
- 9ba00cb: Subagents: workflow scripts and prompt shortcuts, the two pi-subagents features that were not carried over.
  
  - A workflow can be a `.js` or `.mjs` file (and `.ts` where the runtime loads TypeScript) in the workflow folders. Its default export drives sub-agents with `wf.run`, `wf.parallel`, `wf.chain`, `wf.gate` and `wf.ask`, and its return value becomes the chain's `output`. Scripts run in a worker thread with a deadline, so a load error, throw or busy loop fails the workflow, never Pi; their children are checked and launched like a Markdown workflow's. Project scripts load only when Pi trusts the project. They work detached and on schedules.
  - Prompt shortcuts `/parallel-review`, `/review-loop`, `/parallel-research`, `/gather-context-and-clarify` and `/parallel-cleanup`, offered with the skill; `"prompts": false` in `subagents.json` turns them off.
  - `pi-ano migrate` no longer lists these two as not carried over.
  - Shared `scanImports` accepts a computed `import()` on a line marked `// packaging: user code, loaded at runtime` (the script worker's import of the user's file).
- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0
  - @anorebel/pi-ano-automode@0.4.0
  - @anorebel/pi-ano-search@0.4.0

## 0.3.0

### Patch Changes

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
- Updated dependencies [ebfcbe8]
- Updated dependencies [43ad222]
  - @anorebel/pi-ano-automode@0.3.0
  - @anorebel/pi-ano-shared@0.3.0
  - @anorebel/pi-ano-search@0.3.0

## 0.2.0

### Patch Changes

- 635ca10: Ask journals every form, draft and outcome in the session, so pending and answered questions survive `/reload`, resume and fork, and background answers reach the agent exactly once: at the next turn boundary while it works, waking it when idle, never waking it for a cancellation. New: `/answer` turns the assistant's last prose question into a form, `/ask-panel` reopens waiting questions, `Ctrl+L` answers later, `t` switches single/multi select, the paste key pastes files, images and text, a bell (or OSC 9/777) when a question waits, and any key stops a countdown. `ask_user_question` is now opt-in (`legacyTool` in `pi-ano/ask.json`); `pi-ano migrate` turns it on for users of `rpiv-ask-user-question` or the old permissions extension. Default context cost drops from ~460 to ~250 tokens per request. The unused `createQueue` export is removed.
- 920867a: New `@anorebel/pi-ano-subagents`: a lean `subagent` tool adapted from GaganSD's pi-subagents (MIT). One run takes 1–4 tasks in inspect (read-only) or edit mode, each in a fresh in-process Pi session; `/subagents` steers, replies to or stops them. Child sessions load automode's relay carrier and automode itself, so their approvals and `ask_user_question` reach the owning session. It stays inactive (no tool, command or skill) while npm `pi-subagents` is installed.
  
  The SUBAGENTS panel now shows pi-ano-subagents runs (`pi-ano:subagents:runs:v1`) and still reads pi-subagents when that is the provider. `pi-ano install` includes the new package; `pi-ano migrate` replaces `npm:pi-subagents` (with a backup, a warning listing what is not carried over, and `pi-ano revert`). The unwired subagent drill-in client (`createSubagentClient`, `createSubagentView`, `parseFleet`) is removed from `@anorebel/pi-ano-ui`.
- Updated dependencies [f6386c3]
- Updated dependencies [48ee1f0]
  - @anorebel/pi-ano-automode@0.2.0
  - @anorebel/pi-ano-search@0.2.0
  - @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- 9498c7f: `pi-ano install` and `install:local` replace pi-ano entries from the other source (npm vs a checkout, or another clone), so each package loads once. `shared` declares its `@earendil-works/pi-tui` peer and `automode` its `typebox` peer. Every package now ships its own README.
- Updated dependencies [c0dfbc4]
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
  - @anorebel/pi-ano-automode@0.1.1
  - @anorebel/pi-ano-shared@0.1.1
  - @anorebel/pi-ano-search@0.1.1
