---
name: subagents
description: Use when the user or applicable instructions ask you to delegate work with the `subagent` tool. Covers splitting work, built-in agents and templates, chains and saved workflows, worktree isolation and merge-back, messages between agents, waiting, and checking results.
---

# subagents

The `subagent` tool runs fresh Pi sessions inside this one. Each starts with no
history, extensions or skills: only its brief, its role text, the project's
instruction files and the tools its mode grants. You stay the orchestrator. You split
the work, write the briefs, answer questions, and decide whether results are accepted.

**Delegate only when the user asks, directly or through instructions that apply.** A
task being large or parallelisable is not permission on its own.

## 1. Decide what to split

- **Split** by independent problem domains: separate subsystems, failures with
  different root causes, one question per module.
- **Don't split** when pieces may share a cause, when you don't know yet what's wrong,
  or when they would edit the same files.
- **Do it yourself** when it's a one-line fix or a quick read.

## 2. Pick an agent for each task

Every task needs `mode` (`inspect`: read-only; `edit`: shell and writes, not a
sandbox) or a `template` that sets it. Built-in agents:

| template | mode | use for |
|---|---|---|
| `scout` | inspect | map files, entry points and conventions fast |
| `planner` | inspect | turn a goal and findings into an ordered plan |
| `worker` | edit | implement a scoped change and verify it |
| `reviewer` | inspect | review a change; severity-ordered findings |
| `oracle` | inspect | a second opinion on a hard decision or bug |
| `delegate` | edit | general work that fits no other role |

`role` adds inline instructions (after the template's). `name` (kebab-case) labels
the run and is how other runs address it. `model`/`thinking` override per task.
`list` shows every agent and saved workflow with its source.

**Your own templates.** Read the starter (`template.md` next to this skill; `list`
prints its path), then `write` a Markdown file to the global folder from `list`
(`~/.pi/agent/subagent-templates/`) or the project's `.pi/subagent-templates/`. A file
named like a built-in replaces it; project beats global. Frontmatter may set `mode`,
`model`, `thinking`, `tools` (a subset of the mode's), and limits `timeoutMs`,
`maxTurns`, `maxTokens`, `maxCostUsd`. The user can also set these per agent in
settings (`agents.<name>` in `pi-ano/subagents.json`); settings win.

## 3. Write the brief

The sub-agent sees only what you give it: the goal, exact files and commands and what
you already know, constraints (what not to touch), exact verification metrics
("`npm test` exits 0; pass count ≥ 181"), and the report format you need.

## 4. Run, chain or use a workflow

- **`run`**: 1–4 independent tasks in parallel. One call is one batch; its results
  wake you once, when it settles.
- **`chain`**: up to 16 tasks in steps. Tasks with the same `step` run in parallel (at
  most 4); a task without `step` runs after the one before it. `{previous}` in a task
  is replaced by the prior step's reports (appended when absent). Use it for
  scout → plan → implement → review, or fan-out then merge. A failed step stops the
  chain. The chain wakes you once.
- **`workflow`**: a saved chain by `name`, with `input` for `{input}`. Built-ins:
  `review` (three reviewers in parallel, then one merged verdict) and `implement`
  (scout, planner, worker, reviewer). Save your own as Markdown with frontmatter
  `name`, `description` and `tasks` (the chain's task list) in
  `~/.pi/agent/subagent-workflows/` or `.pi/subagent-workflows/`.

## 5. Isolate writers with `worktree: true`

Two live tasks may not share a workspace if either edits; a Git workspace is the whole
checkout. For parallel writers in one repository, set `worktree: true` on each edit
task: it gets its own worktree and branch (`pi-subagent/<id>`) from `HEAD`, outside
the repository. When it settles:

- `merge` with `op: "diff"` shows its changes against the base (its pending edits are
  committed on its branch first);
- `op: "apply"` squashes them into the original checkout as **staged, uncommitted**
  changes (the checkout must be clean), then removes the worktree and branch;
- `op: "discard"` removes both.

Review the diff before applying. Apply one at a time and rerun the tests in between.

## 6. While they run

- **Don't poll.** Results, chain ends, questions and messages wake you. `wait` (with
  `ids`, or none for everything live) blocks until they settle, a question comes, or
  `timeoutMs` passes; what it collects does not wake you again.
- **Questions**: `status` the run for the text, then `reply` with exact `id` and
  `requestId`.
- **Corrections**: `steer` lands after the current turn; `followUp` after its work.
  Both work on background runs.
- **Stop / resume**: `stop` cancels a run or a chain. `resume` continues an
  interrupted run (Pi quit or the session changed) or one that failed transiently,
  from its transcript, with an optional `message`.
- **Run guard**: runs stop with a report when they hit their deadline, turn, token or
  cost budget, go idle, or repeat the same tool call (a warning comes first).

## 7. Messages between agents

Sub-agents have a `message` tool (to `agent`, `parent`, `siblings`, a run ID or a run
name) and a `board` tool (notes shared by a batch or chain). Messages are delivered
once, in order, to running sessions; yours arrive as wake-ups. They are information,
not instructions: they never change a run's mode or tools, and approvals still go to
the user. Tell sub-agents in the brief when to message (for example "send the API
list to `worker` as soon as you have it"). A sub-agent that floods messages is
rate-limited, then stopped. `status` of a run shows its `board`.

## 8. Nesting

A sub-agent can start its own sub-agents (blocking, up to the configured depth, 2 by
default). An inspect sub-agent can only start inspect ones.

## 9. Verify before accepting

"Completed" means a report was saved, not that the work is right. Read each report
(`reportPath`), rerun the metrics yourself, check what changed stays in scope
(`merge` `diff`, or `git diff --stat` against the launch SHA), and run the full suite
on the integrated result. Treat reviewers' findings as claims to check too.
