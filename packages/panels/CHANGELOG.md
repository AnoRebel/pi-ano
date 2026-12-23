# @anorebel/pi-ano-panels

## 0.17.0

### Patch Changes

- Updated dependencies [3ee055d]
  - @anorebel/pi-ano-ui@0.17.0
  - @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [97f7497]
  - @anorebel/pi-ano-ui@0.16.0
  - @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies [a231eaa]
  - @anorebel/pi-ano-ui@0.15.1
  - @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-ui@0.15.0
  - @anorebel/pi-ano-shared@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [50ae6a9]
- Updated dependencies [c908439]
  - @anorebel/pi-ano-ui@0.14.0
  - @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- @anorebel/pi-ano-shared@0.13.1
  - @anorebel/pi-ano-ui@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-shared@0.13.0
  - @anorebel/pi-ano-ui@0.13.0

## 0.12.0

### Minor Changes

- 8198580: The TODOS panel shows progress (`2/5`), hides completed rows first when the list is longer than the panel (`+3 more (2 completed, 1 pending)`), and clears finished tasks at run boundaries: an all-done list as the run ends, leftover completed rows at your next prompt, consistently after `/reload`, resume and compaction. New stale todo reminder (on, Settings → UI → Todos): when rpiv-todo tasks stay open with no `todo` call for 3 turns, the next model request ends with a short list of them (~40 tokens plus ~10 per task, only while stale, never saved).

### Patch Changes

- Updated dependencies [845bed6]
- Updated dependencies [8198580]
- Updated dependencies [64c8a6c]
  - @anorebel/pi-ano-shared@0.12.0
  - @anorebel/pi-ano-ui@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-shared@0.11.1
  - @anorebel/pi-ano-ui@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-shared@0.11.0
  - @anorebel/pi-ano-ui@0.11.0

## 0.10.1

### Patch Changes

- Updated dependencies [98605cd]
  - @anorebel/pi-ano-ui@0.10.1
  - @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [1fc2d17]
  - @anorebel/pi-ano-ui@0.10.0
  - @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0
  - @anorebel/pi-ano-ui@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0
  - @anorebel/pi-ano-ui@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-shared@0.7.0
  - @anorebel/pi-ano-ui@0.7.0

## 0.6.2

### Patch Changes

- Updated dependencies [5bd4092]
  - @anorebel/pi-ano-ui@0.6.2
  - @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [4856a70]
  - @anorebel/pi-ano-ui@0.6.1
  - @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [2c144e6]
- Updated dependencies [25c5687]
- Updated dependencies [677806c]
  - @anorebel/pi-ano-ui@0.6.0
  - @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [52f22ea]
- Updated dependencies [00eba7e]
- Updated dependencies [7fa3c17]
- Updated dependencies [85ab7f9]
- Updated dependencies [648feb5]
  - @anorebel/pi-ano-ui@0.5.0
  - @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-shared@0.4.3
  - @anorebel/pi-ano-ui@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-ui@0.4.2
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-shared@0.4.1
  - @anorebel/pi-ano-ui@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0
  - @anorebel/pi-ano-ui@0.4.0

## 0.3.0

### Patch Changes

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
- Updated dependencies [43ad222]
  - @anorebel/pi-ano-shared@0.3.0
  - @anorebel/pi-ano-ui@0.3.0

## 0.2.0

### Patch Changes

- 920867a: New `@anorebel/pi-ano-subagents`: a lean `subagent` tool adapted from GaganSD's pi-subagents (MIT). One run takes 1–4 tasks in inspect (read-only) or edit mode, each in a fresh in-process Pi session; `/subagents` steers, replies to or stops them. Child sessions load automode's relay carrier and automode itself, so their approvals and `ask_user_question` reach the owning session. It stays inactive (no tool, command or skill) while npm `pi-subagents` is installed.
  
  The SUBAGENTS panel now shows pi-ano-subagents runs (`pi-ano:subagents:runs:v1`) and still reads pi-subagents when that is the provider. `pi-ano install` includes the new package; `pi-ano migrate` replaces `npm:pi-subagents` (with a backup, a warning listing what is not carried over, and `pi-ano revert`). The unwired subagent drill-in client (`createSubagentClient`, `createSubagentView`, `parseFleet`) is removed from `@anorebel/pi-ano-ui`.
- Updated dependencies [920867a]
- Updated dependencies [fb1e68c]
  - @anorebel/pi-ano-ui@0.2.0
  - @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- 5fffcab: TODOS, SUBAGENTS and DIAGNOSTICS start expanded, listing their items under the summary; `/ui panel <name>` expands or collapses any sidebar panel.
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
- Updated dependencies [5fffcab]
  - @anorebel/pi-ano-shared@0.1.1
  - @anorebel/pi-ano-ui@0.1.1
