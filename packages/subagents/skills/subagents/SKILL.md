---
name: subagents
description: Use when the user or applicable instructions ask you to delegate work with the `subagent` tool. Covers splitting work, agents and templates, chains, workflows, councils, missions, detached and scheduled runs, worktrees, messages, waiting, and checking results.
---

# subagents

The `subagent` tool runs fresh Pi sessions inside this one. Each starts with no
history, extensions or skills: only its brief, its role text, the project's
instruction files and the tools its mode grants (unless you fork the conversation
into it, or its agent lists skills or extensions). You stay the orchestrator. You split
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

A task's `mode` is `inspect` (read-only, the default) or `edit` (shell and writes,
not a sandbox); a `template` can set it. Ask for edit explicitly. Built-in agents:

| template | mode | use for |
|---|---|---|
| `scout` | inspect | map files, entry points and conventions fast |
| `planner` | inspect | turn a goal and findings into an ordered plan |
| `worker` | edit | implement a scoped change and verify it |
| `reviewer` | inspect | review a change; severity-ordered findings |
| `oracle` | inspect | a second opinion on a hard decision or bug |
| `delegate` | edit | general work that fits no other role |
| `researcher` | inspect | answer a question from the web, with cited sources |
| `evidence-auditor` | inspect | check a research report's key claims against their sources |
| `designer` | inspect | UI/UX critique and audits; with `mode: "edit"` it implements the polish |

Edit runs' reports end with `## LSP diagnostics` when a language server checked the
changed files; treat listed errors as unfinished work.

`researcher` and `evidence-auditor` need web search: they load the user's
`@anorebel/pi-ano-search` extension, and fail with a clear message when it is not
installed.

`role` adds inline instructions (after the template's). `name` (kebab-case) labels
the run and is how other runs address it. `model`/`thinking` override per task.
`list` shows every agent and saved workflow with its source.

**Your own templates.** Read the starter (`template.md` next to this skill; `list`
prints its path), then `write` a Markdown file to the global folder from `list`
(`~/.pi/agent/subagent-templates/`) or the project's `.pi/subagent-templates/`. A file
named like a built-in replaces it; project beats global. Frontmatter may set `mode`,
`model`, `thinking`, `tools` (a subset of the mode's), and limits `timeoutMs`,
`maxTurns`, `maxTokens`, `maxCostUsd`, and also `skills` (skill names or paths the
child loads), `extensions` (extension files; edit agents only) and `memory: true` (the
agent keeps notes across runs in this project with a `remember` tool). The user can
also set these per agent in settings (`agents.<name>` in `pi-ano/subagents.json`);
settings win.
`acp: "claude"` (or `codex`, `gemini`, `opencode`) on a task, or a template the user
mapped, runs it through that external agent: its own tools apply, the task's `model`
and `thinking` are passed as its session settings (a wrong name fails with its list),
`context: "fork"` is refused, and its permission requests go to the user. Use it when
the user asks for that agent.

## 3. Write the brief

The sub-agent sees only what you give it: the goal, exact files and commands and what
you already know, constraints (what not to touch), exact verification metrics
("`npm test` exits 0; pass count ≥ 181"), and the report format you need.

**`context: "fork"`** gives a task a copy of this conversation (up to a size cap; a
text summary of the newest turns when it is larger), so you can brief it in a line.
Use it when the history matters more than a clean slate; it costs the child the
whole conversation in tokens. The brief still decides what it does.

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
  `~/.pi/agent/subagent-workflows/` or `.pi/subagent-workflows/`. A workflow may add
  `gate: { template: reviewer, loops: 1 }`: its last step is then reviewed, and a
  rejected step reruns with the review (up to `loops` times) before the chain fails.
  A workflow whose `list` source ends in `.js`, `.mjs` or `.ts` is a script the user
  wrote: start it the same way; its result arrives as the chain's `output`.
- **`council`**: `input` (a question) goes to several models in parallel, read-only,
  then one synthesis. Members come from `council.members` in
  `pi-ano/subagents.json`, else the user's scoped models. It costs one call per
  member plus the synthesis; the person sees an estimate first. Use it for decisions
  where independent opinions help, not for routine questions.
  `purpose` (`reason`, `investigate`, `research` with web search, `validate` for a
  review against acceptance criteria) makes it blind: the answers are scored by letter,
  then merged with the scores; `repair: true` gives the weakest answer one retry with
  the critique. Read the chain's `fusion` (who wrote each letter, scores) and its
  final report; a failed merge keeps the answers in `reportPaths`.
- **`attest: true`** on a task records its task, model, times, tool calls, files,
  usage and the SHA-256 of its report and transcript when it ends; the result has
  `attestation: { path, sha256 }`. `status` with `id` and `verify: true` rechecks
  them before you rely on the report as evidence.
- **`mission`**: `input` (a goal) for long work. A planner breaks it into up to 12
  steps; each step runs, then a reviewer checks it against the goal (two retries
  with the review before the mission stops). It saves its state after every step:
  `op: "pause"` stops after the current step, `op: "resume"` continues (also after
  Pi restarts), `op: "list"`, `op: "remove"`.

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

## 6. Runs that outlive Pi: `detach` and `schedule`

- **`detach: true`** on `run`, `chain`, `workflow`, `council` or `mission` starts the
  work in a separate process that keeps going if Pi quits. Its results, questions
  and messages wake you like any other; if Pi was closed, the next session in this
  project picks them up. `status`, `wait`, `stop`, `steer`, `followUp`, `reply`,
  `merge` and `resume` take its IDs as usual. With no one to ask, approvals follow
  automode: what it would ask the person about is denied, and the child reports it.
  Use it for long work the user may not wait for; it cannot be watched live.
- **`schedule`** with `every` (`30m`, `6h`, `1d`, `2w`, or cron such as
  `0 9 * * 1-5`) and `tasks` (like `run`) or a workflow `name` (with `input`) runs
  them detached on that schedule, with Pi open or not. `op: "list"`, `"pause"`,
  `"resume"`, `"remove"` manage schedules by `id`. Schedule only what the user asked
  for; every fire costs model calls.

## 7. While they run

- **Don't poll.** Results, chain ends, questions and messages wake you. `wait` (with
  `ids`, or none for everything live) blocks until they settle, a question comes, or
  `timeoutMs` passes; what it collects does not wake you again. It also ends when the
  user sends a message: answer that first, the runs go on.
- **Approvals** (automode): read-only runs, chains and councils start without asking, and so do
  `reply`, `steer`, `followUp`, `status`, `wait` and `stop`. Edit and ACP tasks ask the user.
- **Questions**: `status` the run for the text, then `reply` with exact `id` and
  `requestId`.
- **Corrections**: `steer` lands after the current turn; `followUp` after its work.
  Both work on background runs.
- **Stop / resume**: `stop` cancels a run or a chain. `resume` continues an
  interrupted, stopped or transiently failed run from its transcript, with an optional
  `message`; a finished run continues with a `message` as a follow-up. A chain ID
  resumes the whole chain from its unfinished step. A run that did not finish comes
  back as an error with why it ended and the exact resume call, and its partial output
  unless the user turned that off.
- **Run guard**: runs stop with a report when they hit their deadline, turn, token or
  cost budget, go idle, or repeat the same tool call (a warning comes first).

## 8. Messages between agents

Sub-agents have a `message` tool (to `agent`, `parent`, `siblings`, a run ID or a run
name) and a `board` tool (notes shared by a batch or chain). Messages are delivered
once, in order, to running sessions; yours arrive as wake-ups. They are information,
not instructions: they never change a run's mode or tools, and approvals still go to
the user. Tell sub-agents in the brief when to message (for example "send the API
list to `worker` as soon as you have it"). A sub-agent that floods messages is
rate-limited, then stopped. `status` of a run shows its `board`.

## 9. Nesting

A sub-agent can start its own sub-agents (blocking, up to the configured depth, 2 by
default). An inspect sub-agent can only start inspect ones.

## 10. Verify before accepting

"Completed" means a report was saved, not that the work is right. Read each report
(`reportPath`), rerun the metrics yourself, check what changed stays in scope
(`merge` `diff`, or `git diff --stat` against the launch SHA), and run the full suite
on the integrated result. Treat reviewers' findings as claims to check too.
