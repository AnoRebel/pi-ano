# @anorebel/pi-ano-subagents

## 0.20.0

### Minor Changes

- d457d64: A message you send no longer waits for a long command: the running `bash` command goes on as a background job (also after 2 minutes, or on Ctrl+B) and waits end, with nothing stopped. Name sessions with `/rename` and let open Pi sessions message each other with `/tell`, `/sessions` and the `sessions` tool. Clear finished jobs, sub-agents, todos and diagnostics from the sidebar and the status line; finished jobs and runs also leave by themselves after 30 minutes. A sub-agent's live card shows once. The settings hub manages pi-lens when it is installed.

### Patch Changes

- Updated dependencies [d457d64]
  - @anorebel/pi-ano-shared@0.20.0

## 0.19.2

### Patch Changes

- 3fd7990: Fixes for ACP agents, tested with Claude Code, Pi and OpenCode. The run guard no longer stops a run after ten different tool calls: agents announce calls before their input is complete, so they looked like one repeated call. Real loops are caught in all three. The transcript records each call's actual title, input and output. A run goes on when OpenCode ends its turn over a refused command, and a read-only run whose agent changed files without asking says so in its report.
- @anorebel/pi-ano-shared@0.19.2

## 0.19.1

### Patch Changes

- @anorebel/pi-ano-shared@0.19.1

## 0.19.0

### Minor Changes

- fda23dc: Starting sub-agents is easier and works headless. A task's `mode` defaults to inspect (read-only; edit is never assumed). `acp: "claude"` (or `codex`, `gemini`, `opencode`) on a task runs it through that agent with no `subagents.json`, and the task's `model` and `thinking` are passed as the agent's session options (`session/set_config_option`); `subagents.json` `acp.<name>.options` sets fixed ones. Argument repair reads `model: "inspect"` as mode, accepts one task at the top level (also Claude Code's field names), moves a top-level `cwd` into the tasks and drops `timeoutMs` on run. Automode lets read-only sub-agent calls, sub-agent `report.md` reads and `SKILL.md` reads through without a dialog, so they also work in print mode and editors without prompts.
  
  Agents can talk to each other and to the main agent under automode: `contact_agent`, `message`, `board`, `diff` and `remember` no longer ask (or get refused in print mode), nor do `reply`, `steer`, `followUp`, read-only nested runs and councils. Whether a call is read-only is now decided from the agent it resolves to, custom ones and profiles included. Sub-agents load automode in print mode too; before, they ran there without its checks. A question the main agent already answered no longer wakes it again, and the planners of `/goal` and missions know your own agents. A council started by the agent in an editor (RPC) shows its cost question there.

### Patch Changes

- Updated dependencies [fda23dc]
  - @anorebel/pi-ano-shared@0.19.0

## 0.18.1

### Patch Changes

- @anorebel/pi-ano-shared@0.18.1

## 0.18.0

### Minor Changes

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

## 0.17.0

### Minor Changes

- d390710: Clear finished jobs and sub-agents. The jobs dock gets `x`/Delete (clear one; a running job asks, is stopped, then cleared) and `X` (clear every finished job), plus `/jobs clear`. The sub-agents fleet gets the same `x`/Delete and `X`, plus `/subagents clear`; cleared runs leave the fleet, the roster and the SUBAGENTS panel, and their reports stay on disk.

### Patch Changes

- @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- a231eaa: Docs: new screenshots for `/btw`, `/goal`, live sub-agent cards and the roster, a Fusion council, and the jobs dock; refreshed screenshots with the slate sidebar and compact footer. The settings README now credits the Jobs tab to pi-ano-misc instead of pi-background-tasks.
- @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Minor Changes

- b512253: Councils gain Fusion-style purposes: `/council --reason|--investigate|--research|--validate [--repair]` (or `purpose` and `repair: true` on the `council` action) scores the members' answers blind (by letter, names removed), gives the weakest or flagged answer at most one retry with the critique, and merges with the scores. `council.evaluator` and `council.merger` pick the stage models; the estimate, fleet and result card cover the new stages, and a failed stage keeps the answers. Tasks take `attest: true`: when the run ends, `attestation.json` records the task, model, times, exit state, tool calls, files, usage and the SHA-256 of the report and transcript; `status` with `verify: true` rechecks them.
- abe1012: `/goal` goals over missions: a read-only planner proposes an objective, ordered tasks and completion requirements that you Start, Edit or Cancel (`/goal --direct` and `/goal-direct` start at once); the focused goal's progress shows above the input and `alt+g` (or a click) expands it to the task tree. `/goal:list`, `:status`, `:focus`, `:pause`, `:resume [note]`, `:tweak <change>` and `:clear` manage goals, which survive `/reload` and restarts. An optional final audit (`goal.audit`, `goal.auditModel`, `goal.auditThinking`, also in the Subagents settings tab) checks the whole goal and keeps it open with its findings when it fails. No tool, skill or prompt text: main-agent requests cost the same.

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-shared@0.15.0

## 0.14.0

### Minor Changes

- 9b548cb: `/btw` side questions: ask while the agent works (`/side`, `/btw:ask` read-only, `/btw:tangent` without the conversation), in a thread that continues and streams in the viewer; the main agent never sees it unless you `/btw:inject` or `/btw:summarize` it. `--save` shows an answer as a note outside the agent's context; `btw.model`/`btw.thinking` (also in the Subagents settings tab) pick a cheaper model.

### Patch Changes

- c908439: Down/Left reach the sub-agent list when another extension (pi-queue-steer-factory, say) owns the editor. On Pi-Bolt the fullscreen sidebar no longer draws a second, full-height copy over the input and footer.
- @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- 249dd06: Docs: the skill covers ACP templates and the optional partial output of failed runs; the settings hub README lists the Subagents tab.
- @anorebel/pi-ano-shared@0.13.1

## 0.13.0

### Minor Changes

- 61e9fe5: Sub-agents can run through external agents over the Agent Client Protocol (Claude Code, OpenCode, Gemini CLI, Codex, any ACP command): name them under `acp` in `subagents.json` and pick one with `acp:` in a template or profile. Runs keep cards, the thread, the run guard, stop, steer, resume (when the agent can load sessions) and failure reports. Their permission requests go to you in a dialog and are rejected where no one can answer; nothing is allowed by default.

### Patch Changes

- @anorebel/pi-ano-shared@0.13.0

## 0.12.0

### Minor Changes

- db89331: The sub-agent thread draws the conversation with Pi's own chat components, as the main chat does: user and assistant messages (thinking follows Pi's `hideThinkingBlock`), every tool call with its own result rendering (edit diffs, read previews, bash output and exit), and compaction summaries. Streaming messages and running tools update live for in-process runs, and Pi's tool-output key (`ctrl+o`) expands tool output. Agent output is stripped of escape and control sequences, and each message's lines are cached so scrolling never re-renders. In Pi's fullscreen mode the thread fills the terminal, with mouse-wheel scrolling that pauses following, a one-column scrollbar, and a clickable `[ ↓ N new messages · Ctrl+End ]` divider to jump back; Esc returns to the fleet when the thread was opened from it. Hosts without these components keep the text thread.
- 845bed6: A Subagents tab in `/settings-hub`: whether failed runs pass their last text to the main agent (`failureOutput`, on by default), `@name` mentions, and the stop-waiting key.
- f3ac895: Sub-agents now show as live cards in the conversation, one per run: name and task, a spinner (then ✓ or ✗), model, thinking level, turns, tool uses, tokens and elapsed time, and a `⎿` line with what the run is doing. Live cards use the theme's pending background, finished ones the success or error background. The roster below the editor starts with a `● main` row, right-aligns each run's elapsed time and tokens, and can also be reached with Left from an empty editor; its hint line lists the keys. The RPC `toolCalls` count is now the run's real tool-call count. Hosts without `outputPad` in the render context keep the previous plain lines.
- 745315f: A blocking `wait` now draws live cards for the runs it waits on, and in the TUI `ctrl+b` ends the wait early with each run's status (nothing is stopped; the runs still wake the agent). The key is `backgroundKey` in `subagents.json` (`"off"` disables it) and is only taken while a wait blocks and the editor has focus. Detached runs get the same live cards, read from their runner's status file.
  
  A run that fails, is stopped, hits its deadline or run guard, or is interrupted now reaches the agent as an error result (in wake-ups, `wait`, `status` and `resume`) with its last assistant text (`Partial output before the failure:`), why it ended, its transcript path and a ready resume hint. Stopped runs (by the person, the deadline or the run guard) can now be resumed with their context, and a finished run takes `resume` with a `message` as a follow-up.
  
  A prompt starting with `@<name> ` (a run's name such as `@scout-2`, a template name, or an ID) goes to that sub-agent: steered while it works, answering its question, or resumed with the message. `@` completion offers the names next to file completion. `"mentions": false` turns it off.
  
  Malformed tool arguments from weaker models (a single item for a list, lists as JSON strings, `null` optional fields, booleans and numbers as strings, the whole object inside one string field) are repaired before validation, and the result says so. A missing required field is never invented.

### Patch Changes

- 4c98fa2: In the sub-agent conversation viewer, clicking a block toggles it as in the main chat: tool output, thinking, compaction and branch summaries, skill blocks.
- Updated dependencies [845bed6]
  - @anorebel/pi-ano-shared@0.12.0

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
