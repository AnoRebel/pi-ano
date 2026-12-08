# @anorebel/pi-ano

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
