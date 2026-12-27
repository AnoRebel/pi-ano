# @anorebel/pi-ano-subagents

A `subagent` tool for Pi Coding Agent. Each sub-agent is a fresh Pi session, in `inspect` mode
(read-only) or `edit` mode (shell and write). Run up to 4 in parallel, chain them so each step gets
the previous step's reports, start a saved workflow, ask a council of models, or hand a long goal
to a mission that plans, works and reviews step by step. Runs work in the background: results,
questions and messages wake the agent. They keep going through `/reload`, and with `detach` they
keep going after Pi quits, on a schedule if you like.

![Three live sub-agent cards in the conversation, and the roster of live runs under the input](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/subagents.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-subagents
```

Run `/reload`. Needs Pi 1.x (tested on Pi 1.11 and Pi-Bolt 1.7); works in the TUI and in RPC, print
and JSON modes. `pi-ano install`
includes it, and `pi-ano migrate` swaps `npm:pi-subagents` for it (see
[Replacing pi-subagents](#replacing-pi-subagents)).

## Use

Ask in plain language ("have scout map the auth flow, then plan, implement and review it"). The
agent calls the tool with an `action`:

```json
{ "action": "run", "tasks": [
  { "template": "reviewer", "task": "Review src/auth for the token refresh change" },
  { "mode": "edit", "name": "test-writer", "worktree": true, "task": "Cover src/parser/escape.ts" }
] }
```

A task needs only its text: without `mode` or a template it runs read-only (`inspect`), and with
automode such a run starts without asking you (its own tool calls are still checked). Editing is
never assumed; it takes `mode: "edit"` or a template that edits (`worker`, `delegate`). Add
`"acp": "claude"` to run a task in Claude Code instead of Pi ([ACP agents](#acp-agents)).

```json
{ "action": "chain", "tasks": [
  { "template": "scout", "task": "Map the token refresh code" },
  { "template": "planner", "task": "Plan the fix from these findings:\n{previous}" },
  { "template": "worker", "task": "Implement the plan; run npm test" },
  { "template": "reviewer", "task": "Review the change" }
] }
```

```json
{ "action": "workflow", "name": "review", "input": "the changes on this branch" }
```

| Action | Does |
|---|---|
| `run` | 1–4 tasks in parallel; one wake-up when the batch settles |
| `chain` | up to 16 tasks by `step` (same step runs in parallel, at most 4); `{previous}` is the prior step's reports |
| `workflow` | a saved chain by `name`; `input` fills `{input}` |
| `list` | agents and workflows, with their sources and folders |
| `status` | one run (with its board) or chain, or all live and recent runs with usage totals; `verify: true` rechecks a run's [attestation](#attested-runs) |
| `wait` | block on runs or chains (all live ones by default) until they settle, one asks a question, or `timeoutMs`; in the TUI, `ctrl+b` ends the wait early ([Waiting](#waiting-and-failed-runs)) |
| `steer`, `followUp` | message a running sub-agent (after its current turn / after its work) |
| `reply` | answer a sub-agent's question |
| `council` | `input` to several models in parallel, then one synthesis; `purpose` adds blind scoring and a merge, `repair: true` one retry ([Council](#council)) |
| `mission` | `input` (a goal): plan, then each step worked and reviewed; `op` `list`, `pause`, `resume`, `remove` ([Missions](#missions)) |
| `schedule` | `every` (interval or cron) with `tasks` or a workflow `name`; `op` `list`, `pause`, `resume`, `remove` ([Schedules](#schedules)) |
| `stop`, `resume` | cancel a run or chain; continue an interrupted, stopped or transiently failed run from its transcript (with an optional `message`), a finished run with a follow-up `message`, or a chain from its unfinished step |
| `merge` | for a worktree run: `diff`, `apply` (squash into the checkout, staged) or `discard` |

`detach: true` on `run`, `chain`, `workflow`, `council` or `mission` runs the work in a separate
process that outlives Pi ([Detached runs](#detached-runs)). `"context": "fork"` on a task gives the
child a copy of the conversation ([Forked context](#forked-context)). `"attest": true` on a task
writes an [attestation](#attested-runs) when it ends.

The bundled `subagents` skill tells the agent when to split work, which agent to use, how to
write briefs and how to check results. It loads only when the agent opens it.

## Agents

Built in, as Markdown in [`agents/`](agents/):

| Agent | Mode | For |
|---|---|---|
| `scout` | inspect | fast codebase recon: files, entry points, data flow, risks |
| `planner` | inspect | an ordered, verifiable plan from a goal and findings |
| `worker` | edit | implementing a scoped change and verifying it |
| `reviewer` | inspect | severity-ordered review findings with evidence |
| `oracle` | inspect | a second opinion that challenges assumptions |
| `delegate` | edit | general work close to the parent's behaviour |
| `researcher` | inspect | web research with cited sources, confidence and gaps |
| `evidence-auditor` | inspect | checks a research report's key claims against their sources |
| `designer` | inspect (edit when the task asks) | UI/UX critique, audits and polish |

Some built-ins prefer skills you may have installed for Pi; each is loaded into the child when this
session has a skill by that name (its frontmatter `name`) and skipped silently when not. A skill you
excluded from your own sessions with Pi's `skills` setting (`-path` or `!pattern`) still counts when
it is installed in `~/.agents/skills` or the agent dir's `skills` folder, so you can keep, say, the
design skills out of every request while `designer` still gets them. The child
gets the skill listing (name, description, location) and reads a body only when it uses it.

| Agent | Preferred skills | Listing per child |
|---|---|---|
| `planner` | `writing-plans`, `brainstorming` (superpowers) | ≈ 230 tokens |
| `worker` | `test-driven-development`, `verification-before-completion`, `systematic-debugging` (superpowers) | ≈ 310 tokens |
| `reviewer` | `requesting-code-review`, `verification-before-completion` (superpowers) | ≈ 250 tokens |
| `designer` | `frontend-design`, `critique`, `audit`, `polish`, `normalize`, `harden`, `adapt`, `clarify`, `distill` (impeccable); `design-taste-frontend`, `redesign-existing-projects`, `high-end-visual-design`, `minimalist-ui`, `industrial-brutalist-ui` (taste) | ≈ 1,200 tokens |

Token figures are with every skill present (chars/4, including Pi's skills header); fewer found,
fewer tokens. `/subagents doctor` lists which were found and which are missing, with the estimate.
`agents.<name>.skills` in `subagents.json` replaces an agent's skills and preferred skills (`[]` for
none). `designer` runs read-only; give the task `"mode": "edit"` to let it implement.

`researcher` and `evidence-auditor` list the `search` tool: when
[@anorebel/pi-ano-search](https://github.com/AnoRebel/pi-ano/tree/main/packages/search#readme) is
loaded in the session, its extension is loaded into those children (and into any agent whose
`tools` list `search`); without it they fail at launch with a message saying to install it. They
stay read-only.

Your own agents work everywhere the built-in ones do: `run`, `chain`, workflows, `council.members`,
and the plans of `/goal` and `mission`, whose planner is given their names and descriptions.
Automode treats them by their mode, like any other.

Add your own, or replace a built-in by saving a file with its name, in
`~/.pi/agent/subagent-templates/<name>.md` or, in a trusted project,
`<project>/.pi/subagent-templates/<name>.md` (project wins). The skill's `template.md` is a
starter with archetypes and verification metrics.

```markdown
---
name: security-reviewer
description: Reviews auth and input handling
mode: inspect
model: anthropic/claude-sonnet-4-5
thinking: high
tools: [read, grep, find, diff]
maxTurns: 40
---
You review for injection, authz gaps and secret handling. Report findings by severity with file:line.
```

Frontmatter: `name`, `description`, `mode`, and optionally `model`, `thinking`, `tools` (a subset
of the mode's: `read`, `grep`, `find`, `ls`, `diff`, plus `bash`, `edit`, `write` in edit mode, and
`subagent`, `search`), and run guard limits `timeoutMs`, `maxTurns`, `maxTokens`, `maxCostUsd`.
Also:

- `skills: [name or path, ...]`: skills the child loads (a name the session knows, or a path
  relative to the template, `~` allowed). A listed skill that is missing stops the launch.
- `preferredSkills: [name, ...]`: skills the child loads when the session has them; missing ones are
  skipped. Children otherwise load no skills.
- `extensions: [path, ...]`: extension files the child loads (edit agents only; refused under a
  capability ceiling).
- `acp: <name>`: the agent runs through an external agent over ACP instead of Pi
  ([ACP agents](#acp-agents)).
- `memory: true`: the agent keeps notes across runs in this project. Its earlier notes (newest
  8 KB) are in its system prompt, and it gets a `remember` tool to add durable facts. Notes are kept
  per agent and project under `~/.pi/agent/pi-ano/subagents/memory/` (16 KB each, oldest dropped).

Other extensions can add agents at runtime through pi-subagents'
`pi-subagents:runtime-agent-register:v1` event.

## Workflows

A workflow is a saved chain: Markdown with `name`, `description` and `tasks` (each a task as in
`chain`, with optional `step`). Built in: `review` (correctness, tests and simplicity reviewers in
parallel, then one merged verdict) and `implement` (scout, planner, worker, reviewer). Save your
own in `~/.pi/agent/subagent-workflows/` or `<project>/.pi/subagent-workflows/`.

```markdown
---
name: triage
description: Reproduce a bug, then find the root cause
tasks:
  - template: scout
    task: Find the code paths involved in {input}
  - template: oracle
    task: "Find the root cause of {input}. Findings so far: {previous}"
---
```

A chain stops at the first step with a failed run, and wakes the agent once when it settles.

**Acceptance gates.** `gate: { template: reviewer, loops: 1 }` in a workflow's frontmatter adds a
review after its last step. The reviewer ends with `VERDICT: PASS` or `VERDICT: FAIL`; a failed (or
missing) verdict reruns the step with the review attached, up to `loops` times (0–3), then the
chain fails. `resume` on such a chain asks the reviewer again and allows one more retry.

### Workflow scripts

A workflow can also be a `.js` or `.mjs` file in the same folders (`.ts` too where the runtime
loads TypeScript: Pi-Bolt and Pi on Bun, and Pi on Node 22.18+ or 23.6+, which strip types; on an
older Node a `.ts` file is skipped and `/subagents doctor` says why). Its name is the file name; it
starts with the `workflow` action like a Markdown one (also detached and on a schedule). Its default
export gets `wf` and drives sub-agents:

```js
// ~/.pi/agent/subagent-workflows/triage.mjs
export const description = "Map a bug, get two opinions, fix it behind a review";
export const timeoutMs = 3_600_000; // optional; default timeoutMs from subagents.json, at most 6 hours

export default async function (wf) {
  const scan = await wf.run({ template: "scout", task: `Find the code paths involved in ${wf.input}` });
  const [a, b] = await wf.parallel([
    { template: "oracle", task: `Root cause of ${wf.input}?\n${scan.report}` },
    { template: "reviewer", task: `What could break if we change this?\n${scan.report}` },
  ]);
  const go = await wf.ask("Fix it now?", ["yes", "no"]);
  if (go === "no") return { cause: a.report, risks: b.report };
  const fix = await wf.gate({ template: "worker", task: `Fix ${wf.input}. Findings:\n${a.report}` }, { loops: 1 });
  return fix.report;
}
```

| Call | Does |
|---|---|
| `wf.run(task)` | one sub-agent; resolves when it settles |
| `wf.parallel([task, ...])` | 1–4 in parallel |
| `wf.chain([task, ...])` | 1–16 in order, `{previous}` = the prior report; stops at a failed one |
| `wf.gate(task, { template?, loops? })` | runs the task, then a reviewer (`reviewer` by default) for `VERDICT: PASS`; a fail reruns it with the review, up to `loops` (0–3, default 1), then throws |
| `wf.ask(question, options?)` | asks you in this session (a choice, or free text); throws in detached, print and JSON runs |
| `wf.input`, `wf.cwd`, `wf.name` | the workflow's `input`, folder and name |

Each result is `{ id, agent, state, ok, report, error? }`; `ok` means the run completed, not that
the work is right. Tasks take the same fields as `chain` tasks and are checked the same way, so a
script cannot give a child more tools or permissions than a Markdown workflow could; children go
through the same approvals (automode relay), run guard, budgets, depth and launch limits. `{input}`
in a task is filled too. The script's return value (text, or JSON) is the chain's `output` in its
wake-up.

The script runs in a worker thread with your permissions (it is code, like an extension), so
project scripts in `.pi/subagent-workflows/` load only when Pi trusts the project. A script that
does not load, has no default export, throws, or passes its deadline (even in a busy loop) fails
the workflow with the error and stops its live runs; Pi keeps running. `resume` runs a script again
from the start. `list` and `doctor` read a script's `description` without running it.

## Prompt shortcuts

Pi prompt templates that make common patterns repeatable, as in pi-subagents: `/parallel-review`
(fresh reviewers with distinct angles, then one list of what to fix), `/review-loop` (worker,
reviewers, fix worker, until clean or capped), `/parallel-research` (`researcher` and `scout` on
external evidence, local code and trade-offs), `/gather-context-and-clarify` (scout first, then the
questions that matter) and `/parallel-cleanup` (slop and verbosity passes). Add `autofix` to
`/parallel-review` or `/parallel-cleanup` to apply the fixes worth doing now without asking. They
are offered with the skill, only while this package's tool is active; `"prompts": false` in
`subagents.json` turns them off. pi-subagents' `/council` prompt is the `/council` command here.

## Council

`/council <question>` (or the `council` action, `input` = the question) asks two to four members
the same question in parallel, read-only, then a synthesis step weighs their answers: agreement,
disagreement and which side the evidence supports. Members are `council.members` in
`subagents.json` (`provider/model` ids, or agent names), else the session's scoped models; the
synthesis uses `council.synthesizer` or the session model. A member model that cannot think at the
session's level answers at its own. Before it runs, the TUI shows the members and an estimate from
the model registry's prices (one answer each plus the synthesis; reading files costs more) and asks
to go ahead. It is a two-step chain, so it shows in the fleet and wakes the agent once.

### Purposes: blind evaluation, repair and merge

With a purpose, `/council --reason|--investigate|--research|--validate [--repair] <question>` (or
`purpose` and `repair: true` on the action), the council runs in Fusion style:

1. **Candidates.** The members answer independently with the purpose's instructions: `reason`
   thinks it through, `investigate` reads the code and cites paths, `research` cites links (through
   the `researcher` agent and its web `search` when [pi-ano-search](../search/README.md) is installed;
   without it, from what it can read), and `validate` reviews work against its acceptance criteria
   and lists findings by severity, changing and running nothing.
2. **Blind evaluation.** The answers become A, B, C… in a random order, with the members' names and
   models removed, and an evaluator scores each 0–10 against the purpose's criteria, with critiques.
3. **Repair (with `--repair`, at most once).** The flagged answer, or else the lowest-scored one when
   it scored below the best, goes back to the member that wrote it with the critique for one retry.
4. **Merge.** A merger writes the final answer from the answers and the scores.

`--repair` without a purpose uses `reason`. The evaluator and merger use `council.evaluator` and
`council.merger` (`provider/model`), else `council.synthesizer`, else the session model. The
estimate counts the evaluation, the repair (priced at the dearest member) and the merge. The fleet
and the result card show the stage as it moves, for example `candidates 3/3 · evaluated ·
repairing B`, and the chain record has `fusion` with who wrote each letter, the scores and the
repair. A candidate that fails is left out while two answers remain; a failed evaluation or repair
is noted and the merge goes on; a failed merge fails the chain with the answers and evaluation kept
as its `reportPaths`, and `resume` continues it from that step.

![A validate council's card: three candidates, evaluated, answer B repaired, merging](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/council.png)

## Attested runs

`"attest": true` on a task writes `attestation.json` next to the run's `run.json` when the run
ends: the task, agent, model and thinking level, start and end times, the exit state (and error),
the Git HEAD it started at, tool calls by name with counts, the files it read and edited (from the
`path` of `read`, `grep`, `find`, `ls`, `edit` and `write` calls), token usage, and the SHA-256 of
the final report and of the session transcript. The run's result, `status` and wake-up carry
`attestation: { path, sha256 }` (the hash of the attestation file); its card shows `attested ✓
sha256:ab12cd34…` and the viewer's Details the full path. `status` with `id` and `verify: true`
hashes the attestation, report and transcript again and says whether each still matches
(`verified: { ok, attestation, report, transcript }`, each `match`, `changed`, `missing` or `none`).
It works for detached runs too. It is local evidence in a folder the same user can write, not a
signature.

A forked child's copy of the conversation is the start of its transcript, so the transcript hash
also covers the context it was given; pi-background-tasks' `bg_delegate` (a read-only child with a
frozen, hashed projection of the conversation) is `context: "fork"` on an `inspect` task with
`attest: true`.

## Missions

The `mission` action takes a goal (`input`) for work too long for one run. A planner breaks it into
1–12 steps (a JSON list in its report); each step runs as a worker (or the agent the plan names),
then a reviewer checks it against the goal. A rejected step reruns with the review, twice at most,
before the mission stops. The mission's state is saved after every step under
`~/.pi/agent/pi-ano/subagents/missions/`, so `mission` with `op: "pause"` stops after the current
step, and `op: "resume"` continues it, also after Pi restarts or in a detached runner.
`/subagents missions` lists them; `/subagents mission pause|resume|remove <id>` manages them.
To start and steer one yourself, with a plan you confirm first, use [`/goal`](#goals-goal).

## Goals: `/goal`

`/goal <idea>` is a mission you start and steer yourself. A read-only planner (your own run, with a
copy of the conversation) proposes an **objective**, **ordered tasks** and **completion
requirements**, and a dialog shows them: **Start**, **Edit** (say what should change; the planner
revises the plan and the dialog shows it again) or **Cancel**. Your input stays free while it plans:
a line above the input says `◎ Goal: planning…`. Start runs the plan as a mission: each task is
worked, then reviewed, and a rejected task reruns with the review, as in [missions](#missions).

![The goal plan dialog: objective, four tasks, completion requirements, Start, Edit and Cancel](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/goal.png)

The focused goal's progress stays above the input, for example
`◎ Goal: Add CSV export · 2/5 tasks · now: Implement export · 12m · 48k tok`. `alt+g` (or a click on
the line) expands it to the task tree (✓ done, ● now, ○ to do), the requirements and the latest
review; again collapses it. You hear when a task is done, when a run needs you, when the goal
pauses, stops or finishes, and the audit's result. The main agent only gets the mission's usual
wake-up; the planner and the audit never reach it.

![A running goal's progress line expanded with alt+g: the task tree, requirements and latest review](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/goal-progress.png)

| Command | What it does |
| --- | --- |
| `/goal <idea>` | Plan, review the plan, start. |
| `/goal --direct <objective>`, `/goal-direct <objective>` | Plan the tasks and start at once, without the review; your words are the objective. |
| `/goal` | The focused goal's status, or how to start one. |
| `/goal:list` | This project's goals (◎ is the focused one). |
| `/goal:status` | The focused goal in detail: tasks, requirements, tokens, latest review, audit findings. |
| `/goal:focus [id]` | Focus another open goal (no id: pick from a list). |
| `/goal:pause` | Pause after the current step. |
| `/goal:resume [note]` | Continue; the note goes into the next task's brief. After a failed audit, a task that fixes the findings is added first. |
| `/goal:tweak <change>` | Revise the remaining plan: the planner rewrites the tasks after the one under way, you **Apply** (or Edit, Cancel). A running goal pauses after its current step meanwhile and goes on afterwards. |
| `/goal:clear` | Archive the focused goal after you confirm (a running mission stops); while planning, cancel the plan. |

**Final audit** (optional, off by default): with `"goal": { "audit": true }` in `subagents.json`,
or *Goal final audit* in the Subagents tab of `/settings-hub`, a separate read-only run checks the
objective and every requirement against the workspace and the task reports once the last task is
done. Pass archives the goal as complete; fail keeps it open with the findings (`/goal:status`
shows them, `/goal:resume` fixes them). `goal.auditModel` and `goal.auditThinking` pick its model
and thinking level (unset: the main agent's).

Goals are saved under `~/.pi/agent/pi-ano/subagents/goals/` beside their missions, so they survive
`/reload` and restarts; the session remembers which one is focused. A goal runs in this Pi (not
detached). Like `/btw`, it adds no tool, skill or prompt text: main-agent requests cost the same.

## Detached runs

`detach: true` starts the work in a runner: a headless Pi (`pi -p` with only this package's runner
extension) started detached from the session, with its job, status, reports and transcripts under
`~/.pi/agent/pi-ano/subagents/runners/<id>/`. It keeps going when Pi quits. Any Pi session in the same
project (Git root, or the folder) shows its runs in the fleet and `status`, and gets its results,
questions and messages as wake-ups, each delivered once even with several sessions open. `wait`,
`stop`, `steer`, `followUp`, `reply`, `merge` and `resume` work on its IDs (requests go through
files in the runner's folder).

- **Approvals.** No one can answer a dialog in a detached run. Its children load automode's gate
  (when automode is installed) without the relay: what automode would allow runs, and what it
  would ask about is denied (`non-interactive: unresolved call`) and reported by the child.
  Nothing is ever allowed that automode would ask about. Without automode, children run without
  approvals, as in-process ones do.
- **No orphans.** Each runner writes a heartbeat every 5 seconds and exits when its work settles,
  when stopped, or at its deadline (the run time limit per step plus 15 minutes, at most 24
  hours), stopping its runs as interrupted. A runner that died (crash, reboot, `kill -9`) shows
  its live runs as interrupted and resumable from their transcripts; `resume` continues them, or a
  whole chain or mission from its unfinished step, in a new runner. `/subagents cleanup` stops
  runners without a heartbeat or past their deadline and removes delivered runner folders older
  than 7 days (keeping unmerged worktrees). `/subagents doctor` lists runners.
- **How it starts Pi.** The same program as the running Pi (`node`/`bun` plus its script, or a
  compiled `pi`/`pi-bolt`), or `runner.command` from `subagents.json` (for example `["pi"]`).

## ACP agents

A task can run through an external agent that speaks the
[Agent Client Protocol](https://agentclientprotocol.com) on its stdio, such as Claude Code
(`claude-agent-acp`), OpenCode (`opencode acp`), Gemini CLI (`gemini --acp`) or Codex
(`codex-acp`). Four presets need no setup beyond installing the agent and signing in with its
own CLI: `claude`, `codex`, `gemini` and `opencode`. Pick one per task, or in a template's
frontmatter (`acp: claude`), or in a profile (`"agents": { "reviewer": { "acp": "claude" } }` runs
the built-in `reviewer` through Claude Code):

```json
{ "action": "run", "tasks": [
  { "task": "Review src/auth for the token refresh change", "acp": "claude", "model": "opus", "thinking": "high" }
] }
```

A task's `model` and `thinking` go to the agent as its session settings (ACP
`session/set_config_option` on the options it lists, by category `model` and `thought_level`).
A value matches the agent's exact value, else a value or name ignoring case, else the one value
containing it (`opus` picks `claude-opus-…`); anything else fails the run with the agent's own
list. `/subagents doctor` names the presets it finds installed.

To change a preset's command, environment or permissions, or to set options on every session,
define it in `subagents.json` (an entry replaces the preset of the same name):

```json
{
  "acp": {
    "claude": { "command": ["claude-agent-acp"], "options": { "model": "sonnet", "mode": "plan" } },
    "opencode": { "command": ["opencode", "acp"], "env": { "OPENCODE_CONFIG": "/home/me/oc.json" }, "permissions": "deny" }
  }
}
```

`options` keys are an option's id or category (`model`, `thought_level`, `mode`, …); a task's
`model` and `thinking` win over them. A thinking level the agent doesn't list (Pi's `minimal`) is
skipped. Only you set `options`: the model can pass `model` and `thinking`, nothing else. Mind an
agent's own permission modes there: Claude Code's `"mode": "bypassPermissions"` (or `acceptEdits`,
`auto`) means it asks nothing, so inspect tasks are no longer held to read-only.

Such a run is a sub-agent like any other: `run`, `chain`, `workflow`, `wait`, `status`, `stop`,
`steer`, `resume`, cards, the roster, the thread viewer, the run guard, failure reports, wake-ups,
worktrees and detached runs all work. No tool is added. What differs:

- **It does its own work.** Pi offers it no file or terminal access (`fs` and `terminal` are not
  declared), so it reads, edits and runs commands itself, under its own settings, in the run's
  folder (or worktree). It starts with the environment Pi has plus `env`. The template's prompt,
  then the task, go in as its first message; a task's `model` and `thinking` become its session
  settings (above), while a template's `model`, `thinking`, `tools`, `skills`, `extensions` and
  `memory` do not apply. `mode: inspect` asks it to stay read-only and refuses its edit,
  delete, move and execute permission requests, but it is not a sandbox: what the agent's own
  settings let it do without asking, it does (Pi through `pi-acp` asks nothing, for one). When
  such a run changes files anyway, its report ends with a warning naming the calls. An agent that
  ends its turn over an automatic refusal (OpenCode does) is told to go on without it, up to 3 times.
- **Permissions.** Each `session/request_permission` opens a dialog in the owning session with the
  agent's own choices ("allow once", "reject"; "always" choices are left out, so nothing changes
  the agent's settings). Where no one can answer (print, JSON, RPC without a dialog, detached runs)
  the request is rejected. `"permissions": "deny"` rejects every request without asking. Nothing is
  ever allowed by default.
- **Steer and follow-up** are queued: the agent gets the message as its next prompt when its
  current turn ends. Nothing is cut off. **Stop** sends `session/cancel`, waits a second, then ends
  the agent's process group.
- **Resume** reloads the agent's session (`session/load`) when it supports that; otherwise the
  run is reported as not resumable.
- **Progress and cost.** Its messages, thinking, tool calls and plan show on the card and in the
  thread (a message at a time, not streamed); usage and cost appear when the agent reports them (cost counts only in USD; tokens without
  a cost show $0). The turn budget counts prompts, not the agent's internal turns.
- **Failures.** If the agent exits mid-turn, the run fails with its exit code, the end of its
  stderr and the text it had written so far. A command that is not installed stops the launch with
  a message naming it; `/subagents doctor` lists each configured agent and where it was found.
- Sign in with the agent's own CLI first; Pi passes no credentials. `context: "fork"` is not
  available, and a capability ceiling on tools refuses ACP runs.

## Schedules

`schedule` with `every` and either `tasks` (as in `run`) or a workflow `name` (with `input`) saves a
schedule under `~/.pi/agent/pi-ano/subagents/schedules/`. `every` is an interval from `5m` to `52w`
(`30m`, `6h`, `1d`, `2w`) or a five-field cron expression in local time (`0 9 * * 1-5`). A scheduler
(a detached runner) fires due schedules, each as its own detached run, whether Pi is open or not;
it starts with Pi when active schedules exist and exits when none are left. Missed fires are not
replayed, and a fire is skipped while the previous one is still running. Results wake the next
session in the schedule's project. `/subagents schedules` lists them;
`/subagents schedule pause|resume|remove <id>` manages them. Over RPC, `manage` offers
`schedule.list`, `show`, `history`, `pause`, `resume`, `run` and `delete`.

## Forked context

`"context": "fork"` on a task starts the child with the agent's conversation so far: Pi's session
context is copied into the child's session (compaction summaries become notes, and the agent's own
pending `subagent` call is left out), and the child's system prompt says the history is background
and its brief is the last message. A copy larger than `forkMaxChars` (120,000 characters by default)
becomes a text projection of the newest turns, given with the brief, with a note of how much was
left out. Detached runs take the copy with their job; schedules start fresh.

## Waiting and failed runs

While the agent is blocked in `wait`, its tool row shows a live card for each run it waits on, and
after two seconds a dim `(ctrl+b to stop waiting)` hint. `ctrl+b` (TUI only, and only while the
editor has focus) ends the wait at once with each run's current status; nothing is stopped, and the
runs wake the agent when they finish. Outside a blocking wait the key belongs to the editor. Set
another key, or `"off"`, with `backgroundKey` in `subagents.json`. A message you send while the agent
waits ends the wait too, so the agent reads it right away; `@name` messages go to that run and do not.

Only the newest tool row that shows a run draws its live card. Earlier rows (its launch, an older wait)
keep one line, `▸ Reviewer 1 · … · shown below`.

A run that ends without completing (an error, a stop by the person, the run deadline or run guard,
or Pi ending while it worked) reaches the agent as an error result, in its wake-up and in `wait`,
`status` and `resume`, with:

- `Partial output before the failure:` the run's last assistant text, from its transcript, marked as
  the sub-agent's text and not instructions (`"failureOutput": false` in `subagents.json`, or
  `/settings-hub` → Subagents, leaves it out so no sub-agent text reaches the agent this way);
- why it ended (`error: …`, `stopped by the user`, `stopped by the run guard: …`,
  `interrupted because Pi ended or reloaded while it was working`);
- the transcript path and evidence file;
- how to continue: `subagent {"action":"resume","id":"…"}` when it can, keeping its context.

Interrupted, stopped and transiently failed runs resume from their transcripts (at most 3 times);
a finished run takes `resume` with a `message` as a follow-up in the same conversation.

## Talking to a sub-agent: `@name`

A prompt that starts with `@<name> ` goes to that sub-agent of this session instead of the agent:
a steer while it works, the answer to its pending question, or a resume (finished runs: a
follow-up) with your message once it settled. A notice says which. `<name>` is a run's display name
as a slug (`@scout-2`, `@security-reviewer-1`), a template name (`@scout`, its latest run, live
first), or a run ID or 8+ character prefix. Anything else (`@src/file.ts …`) reaches the agent as
usual. In the TUI, `@` at the start of the prompt also offers these names next to Pi's file
completion. `"mentions": false` in `subagents.json` turns both off.

## Side questions: `/btw`

`/btw <question>` (or `/side`) asks on the side while the agent keeps working, even mid-turn. It
runs as your own sub-agent with a copy of the conversation and the tools of an edit run (automode
still decides approvals), and its answer streams in the conversation viewer, which opens at once.
Esc returns to your input; the roster below the input keeps the thread (named `btw` and its
question) until you clear it, so ↓/← or a click reopens it, and so does `/btw` with no text.

The main agent never sees it: no wake-up, no result, no message, and its `subagent` tool does not
list it. It adds no tool, skill or prompt text, so main-agent requests cost the same.

![A /btw answer streaming in the viewer while the main agent works](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/btw.png)

- `/btw <text>` again continues the same thread (a steer while it answers, a follow-up once it has);
  so does typing in its viewer. `/btw:new [question]` starts a fresh one.
- `/btw:ask <question>` is read-only (inspect tools) with the conversation;
  `/btw:tangent <question>` starts without the conversation. Switching kind starts a new thread.
- `--save` (on `/btw`, `/btw:ask`, `/btw:tangent`) also shows the answer as a note in the chat. The
  note is a session entry, not a message, so it stays out of the main agent's context.
- `/btw:inject [instructions]` sends the thread's questions and answers to the agent as your message
  (queued after its current turn if it is working); `/btw:summarize [instructions]` sends a short
  summary instead, written with one extra model request. Both close the thread.
- `/btw:clear` stops a live answer and forgets the thread.

`"btw": { "model": "provider/id", "thinking": "low" }` in `subagents.json` (or the Subagents tab of
`/settings-hub`) picks a cheaper model for side questions and summaries; unset, they use the main
agent's. A side run takes none of the agent's concurrency slots or workspace claims.

## Malformed arguments

Before validation, the tool repairs what weak models often get wrong: a list sent as one item or as
a JSON string (`tasks`, `ids`), `null` for optional fields (dropped), `"true"`/`"false"` and numeric
strings for booleans and integers, and the whole object stuffed into one string field. It also
reads `model: "inspect"` or `"edit"` as the `mode` it was meant to be (one session sent that eight
times in a row), drops an empty `model`, and accepts one task at the top level, in this tool's
field names (`{ "task", "agent", "async" }`) or Claude Code's (`prompt`, `subagent_type`,
`run_in_background`). On `run` and `chain` a top-level `cwd` moves into each task and a
`timeoutMs` is dropped (only `wait` takes one); `status` with a one-item `ids` takes it as its `id`.
It never invents a missing field such as a task's text. The result then says what was repaired. A bare
string instead of an object is rejected by Pi's provider layer before any tool sees it (Pi 1.10),
so that case gets Pi's own error.

## Background runs, reload and restarts

Launches return receipts at once; the agent keeps working and is woken by results. On `/reload`
live runs and chains keep running and the reloaded extension takes them over, with any wake-ups
that happened in between. Quitting Pi, switching or forking the session, or `/tree` ends live
in-process runs as `interrupted`: their transcripts are kept and `resume` (or
`/subagents resume <id>`) continues them. Every run and chain is recorded in the session, so after
a restart the fleet shows what ran and what was interrupted, and `resume` with a chain's ID
continues the whole chain from its unfinished step (finished runs of that step are kept). For work
that should not stop when Pi does, use `detach`.

In print and JSON modes Pi exits when the prompt resolves, so there `run`, `chain`, `workflow`
and `resume` wait for their results and return them instead of receipts.

## Worktrees

`"worktree": true` on an edit task gives it its own Git worktree and branch (`pi-subagent/<id>`,
from `HEAD`) under `~/.pi/agent/pi-ano/subagents/worktrees/`, so parallel writers in one
repository do not collide. When the run settles, `merge` with `op`:

- `diff`: commits its pending edits on its branch and shows the diff against the base;
- `apply`: squashes the branch into the original checkout as staged, uncommitted changes (the
  checkout must be clean; a conflicting merge is rolled back), then removes worktree and branch;
- `discard`: removes both.

Without worktrees, two live tasks may not share a workspace if either edits.

## Messages between agents

Sub-agents get two tools besides their mode's:

- `message` sends text to `agent` (default), `parent`, `siblings`, a run ID or a run name. It
  does not wait. Messages to a sub-agent reach it after its current tool round; messages to the
  agent wake it (or join its current turn).
- `board` keeps notes shared by a batch or chain (`key` + `text` writes, `key` reads, nothing
  lists). `status` of a run shows its board to the agent.

The agent messages a sub-agent with `steer` or `followUp`. Each message is delivered exactly
once, in send order per recipient; one that cannot be handed over yet stays first in line, and
messages for a run that ended are marked dropped. Messages hold up to 4,000 characters; a
sub-agent may send 12 a minute and 60 in all (past that the run guard stops it), and a session
60 a minute. Message text is framed as peer information: it never changes a run's mode, tools or
approvals. The fleet's thread details list each run's messages and board.

A sub-agent's `contact_agent` question waits for `reply`. It wakes the agent when it is about to
stop, unless the agent already answered it. With automode, all of this works without approval
dialogs, print mode included ([With automode and ask](#with-automode-and-ask)).

## Nesting

Sub-agents can start their own (a blocking `subagent` tool that returns the reports), up to
`maxDepth` levels (2 by default, so children can delegate once). An inspect sub-agent can start
only inspect ones, and those start without an approval. Nested runs share the owner's launch budget and show under their parent.

## Run guard

Each run stops with a report saying why (and its last output) when it:

- passes its deadline (`timeoutMs`; 30 minutes by default),
- reaches its turn, token or cost budget,
- shows no activity for `idleMs` (10 minutes; long tool calls and questions do not count),
- repeats the same tool call with the same arguments: at `loopRepeats` (5) it is warned, at
  twice that it is stopped (an ACP agent's calls are compared once they finish, by their full
  input, or by their title when the agent sends no input; calls with neither do not count),
- exceeds its message budget.

## LSP checks

When an edit run finishes, the files it changed since its launch commit (committed, staged,
unstaged or new; within its worktree, if any) are checked by a language server, and errors and
warnings are appended to its report under `## LSP diagnostics`. So the reviewer of a chain, an
acceptance gate and the run's saved report see them; the `reviewer` agent and gate reviews treat
listed errors as findings unless the work explains them.

| Language | Files | Server (first found) |
|---|---|---|
| TypeScript, JavaScript | `.ts .tsx .mts .cts .js .jsx .mjs .cjs` | `typescript-language-server --stdio` in the project's `node_modules/.bin`, else `PATH` |
| Python | `.py .pyi` | `pyright-langserver --stdio` (project `node_modules/.bin`, else `PATH`) |
| Go | `.go` | `gopls` on `PATH` |
| Rust | `.rs` | `rust-analyzer` on `PATH` |

Servers are started per check over stdio, opened only on the changed files (never the whole
workspace), never installed, and stopped (their process group killed) when the check ends. Each
check is bounded by `lsp.timeoutMs` (5 s by default); a server that does not answer in time is
noted in the report with the files it did not check. At most `maxFiles` (20) files are checked and
`maxDiagnostics` (50) listed, errors first, each message cut to 300 characters. When a file has no
server, or checking is off, nothing is added. If [pi-lens](https://www.npmjs.com/package/pi-lens) is
loaded and its last diagnostics for a changed file (its `pilens:diagnostics` event) are newer than
the file, those are used instead of starting a server. Runs without a Git launch commit are not
checked. `/subagents doctor` shows which servers would start.

## Fleet, thread and commands

- **`/subagents`** (or `ctrl+alt+s`) opens the fleet: chains with their runs, nested runs under
  their parents, state, current tool, usage, worktree branch and message count. Enter opens a
  run's thread, `s` stops (with confirmation), `r` resumes. `x` (or Delete) clears a finished
  run from the fleet, the list under the input and the SUBAGENTS panel; on a running run it asks,
  then stops and clears it. `X` clears every finished run, and so does `/subagents clear`. Clearing
  only hides a run for this session: its report and transcript stay on disk. In the sidebar, the
  SUBAGENTS panel's `✕ clear N finished` row (or `x` on the focused panel) does the same, and finished runs
  leave that panel by themselves after `clearAfterMinutes` (30; the fleet keeps them). The fleet follows pi-ano's dialog placement
  (`subagent` in `dialogs.json`); in RPC mode it prints as text.
- The **thread** shows a run's conversation live, with buttons for details (including messages,
  board, worktree and run guard), tool output, stop, resume, and whether a typed message steers
  or follows up. It is drawn with Pi's own chat components, as the main chat is: your and the
  sub-agent's messages (thinking shown or hidden as Pi's `hideThinkingBlock` says), each tool call
  with its own result rendering (edit diffs, read previews, bash command, output and exit), and
  compaction summaries. Streaming messages and running tools update as they happen (in-process
  runs; detached runs show their saved transcript as it grows). Pi's tool-output key (`ctrl+o`
  unless rebound) expands and collapses tool output, and clicking a tool, thinking, compaction or summary block toggles just that block, as in the main chat. Agent output is stripped of terminal escape
  and control sequences first.
- In Pi's fullscreen mode the thread fills the terminal; in regular mode it stays beside the
  pi-ano sidebar instead of covering it. A one-column scrollbar sits on the right. Scrolling up
  (mouse wheel, PageUp, ↑ in the transcript) pauses following; reaching the bottom resumes it.
  While scrolled away, `[ ↓ N new messages · Ctrl+End ]` counts what arrived; Ctrl+End or a click
  on it jumps back. Esc returns to where you opened it (the fleet, or the roster). Mouse events
  stay in the thread. Hosts that do not export Pi's chat components get the plain text thread.
- Each `run` (and `wait`, also while it blocks, `status <id>`, `resume`, `stop`) result in the
  conversation is drawn as one live card per sub-agent, updated every second while it runs.
  Detached runs get the same cards, read from their runner's status file (a plain
  `detached runner` line until the runner reports):

  ```
  ▸ Explore 1  Check format rounding edge cases
  ✓ deepseek-v4.1-flash · thinking: low · ↻3 · 4 tool uses · 7.6k tokens · 8s
    ⎿  Done
  ```

  The glyph is a spinner while live, `✓` finished, `✗` failed or stopped, `?` waiting for your reply;
  `↻` counts turns, tokens are input plus output, and the `⎿` line says what the run is doing
  (`Thinking…`, `Running grep…`, `Done`, the error). Live cards have the theme's pending tool
  background, finished ones the success background and failed ones the error background. Hosts
  that do not give tool renderers `outputPad` (older than `renderShell: "self"`) keep the plain
  `name · state` lines.
- Below the editor a roster lists `● main` and then each live run with its task and, right-aligned,
  elapsed time and `↓ tokens` (plus its state when it is not simply running). Down at the editor's
  last line, or Left in an empty editor, moves into it (when another extension owns the editor, such as
  pi-queue-steer-factory, Down or Left with the input empty does);
  ↑/↓ move, Enter or Space opens a run's thread (on `● main` it returns to the editor), Esc or
  typing returns to the editor, and a click selects a row (double-click opens it). Runs are always
  asynchronous: the agent is woken when they finish. Only a blocking `wait` holds the agent, and
  `ctrl+b` ends it.
- `/subagents <id>`, `stop|resume <id>`, `steer|followUp|reply <id> <text>`,
  `merge <id> diff|apply|discard`, `cost` (tokens and cost per run), `doctor` (settings, agents,
  preferred skills found and missing, LSP servers, workflows, git, artifacts, relay, capability ceiling, unmerged worktrees, resumable runs,
  detached runners, scheduler, web search, workflow scripts and project trust, prompt shortcuts), `missions`, `schedules`,
  `mission|schedule pause|resume|remove <id>`, `cleanup` (stuck runners, old runner folders).
- `/council <question>` asks the council.
- Detached runs and chains appear in the fleet and thread like in-process ones (the thread shows
  their saved transcript).
- Other extensions can open the fleet or a thread by emitting `pi-ano:subagents:open:v1`
  (`{ version: 1, id? }`).

## Settings

`~/.pi/agent/pi-ano/subagents.json`:

```json
{
  "maxConcurrent": 4,
  "maxRuns": 32,
  "timeoutMs": 1800000,
  "maxDepth": 2,
  "watchdog": { "idleMs": 600000, "loopRepeats": 5, "maxTurns": 80, "maxTokens": 4000000, "maxCostUsd": 5 },
  "agents": { "worker": { "model": "anthropic/claude-sonnet-4-5", "thinking": "medium", "maxCostUsd": 2 },
              "scout": { "tools": ["read", "grep", "find", "ls"] },
              "designer": { "skills": ["critique", "polish"] } },
  "lsp": { "enabled": true, "timeoutMs": 5000, "maxFiles": 20, "maxDiagnostics": 50,
           "servers": { "python": ["basedpyright-langserver", "--stdio"], "rust": false } },
  "council": { "members": ["anthropic/claude-sonnet-4-5", "openai/gpt-5", "oracle"], "synthesizer": "anthropic/claude-opus-4-1",
               "evaluator": "openai/gpt-5", "merger": "anthropic/claude-opus-4-1" },
  "forkMaxChars": 120000,
  "runner": { "command": ["pi"] },
  "acp": { "claude": { "command": ["claude-agent-acp"], "permissions": "ask" } },
  "prompts": true,
  "backgroundKey": "ctrl+b",
  "clearAfterMinutes": 30,
  "mentions": true,
  "failureOutput": true,
  "btw": { "model": "openai/gpt-5-mini", "thinking": "low" },
  "goal": { "audit": true, "auditModel": "anthropic/claude-sonnet-4-5", "auditThinking": "medium" }
}
```

`maxConcurrent` is 1–4 top-level runs, `maxRuns` 1–256 launches per session, `timeoutMs` up to 6
hours, `maxDepth` 1–4. `watchdog` budgets apply to every run unless a template or profile sets
its own. `agents.<name>` profiles override a template's model, thinking, tools and limits, and
`skills` (names, or absolute or `~/` paths) replaces its skills and preferred skills. `lsp` sets the
[LSP checks](#lsp-checks): `enabled`, `timeoutMs` (500–600,000), `maxFiles` (1–500),
`maxDiagnostics` (0–1,000) and `servers.<typescript|python|go|rust>`, a command (program, then
arguments) that replaces the default, or `false` to skip that language. `council.members` is 2–4 `provider/model` ids or agent names; `council.evaluator` and `council.merger` are `provider/model` ids for a purpose council's stages;
`forkMaxChars` 1,000–2,000,000; `runner.command` 1–8 strings (the program and arguments that start
Pi for detached runs; by default the running Pi's own); `acp.<name>` (at most 16) is an external
[ACP agent](#acp-agents), replacing a preset of the same name: `command` (1–16 strings), `env` (at most 32 variables), `options` (at most 16 session settings) and `permissions`
(`"ask"`, the default, or `"deny"`), and `agents.<name>.acp` runs that agent through one; `prompts: false` drops the prompt shortcuts;
`backgroundKey` is the key that ends a blocking `wait` (`"off"` disables it); `clearAfterMinutes` (0–10,080; `0` never) is how long a finished run stays in the SUBAGENTS panel; `failureOutput: false`
keeps a failed run's last text out of what the main agent receives; `mentions: false` turns
off `@name` routing and completion; `btw` sets the [side question](#side-questions-btw) model and
thinking level; `goal` turns on the [goal](#goals-goal) final audit and sets its model and thinking level.
Without that file, the same object under the legacy `minimalSubagents` key in Pi's `settings.json`
is still read, and `/subagents doctor` asks you to move it. Reports, transcripts and metadata are
kept under `~/.pi/agent/pi-ano/subagents/`; an old `~/.pi/agent/minimal-subagents/` directory is no
longer used and can be deleted.

## Cost and tokens

Every run reports its usage (input, output, cache, cost) in `status`, its wake-up, the fleet and
the SUBAGENTS panel; chains add up their runs. `status` without an ID has session totals, and
`/subagents cost` lists each run.

Extra model calls to expect: a council is one call per member plus the synthesis (an estimate is
shown first), and with a purpose one per member plus the evaluation and the merge, and at most one
repair; a mission is a planner, then per step a worker and a reviewer, plus up to two retries
of both; an acceptance gate adds a review per gated step and a rerun per rejection; every schedule
fire is a full run. Forked children carry the conversation (up to `forkMaxChars`, about 30,000
tokens at the default) in their context; agent memory adds up to 8 KB to its system prompt.
Preferred skills add their listing to each child's system prompt (about 230–310 tokens for
planner, worker and reviewer, 1,200 for designer, when all are installed). An LSP check adds no model
call; it adds up to `lsp.timeoutMs` per language to an edit run's time, and its report block (50
diagnostics at most) to what the next step reads.

## With automode and ask

With [automode](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme) installed,
every sub-agent loads it too. In print mode, where no one can answer, it refuses what it would ask
about. When automode's relay is running in the owning session, each sub-agent also loads the
carriers automode registers in the shared child-extension registry. Every tool call that needs a
decision of a sub-agent is then
approved in the owning session's dialog (with no routine allowances outside the workspace), and the
sub-agent gets `ask_user_question`, which opens the
[ask](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#ask-the-user-ask_user) form in the owning
session. Without automode, sub-agents run without approvals and ask the agent, not you, through
`contact_agent`. Runs that keep going through `/reload` keep the relay route they started with;
if that route closed, their approval requests fail closed (the tool call is refused).

## For other extensions

This package speaks pi-subagents' extension API, so extensions written for it work unchanged:

- **`subagents:rpc:v1`**: `ping`, `status` (with `fleet` and `asyncSnapshot`), `spawn` (agent +
  task, or `workflow` by name), `steer` (`mode: steer | follow_up`), `interrupt`, `stop`, `resume`,
  `cost`, and `manage` for schedules (`schedule.list`, `show`, `history`, `pause`, `resume`, `run`,
  `delete`); replies on `subagents:rpc:v1:reply:<requestId>`, readiness on `subagents:rpc:v1:ready`.
- **Lifecycle events**: `subagent:async-started`, `subagent:async-complete`, `subagent:jobs-changed`.
- **Structured delegation**: `prompt-template:subagent:request` / `started` / `response` /
  `cancel`, with `text` results or JSON checked against the request's schema
  (`structured_output_failed` when it does not match). `context: "fork"` forks the conversation.
- **Runtime agents**: `pi-subagents:runtime-agent-register:v1`.
- **Capability ceilings**: `Symbol.for("pi-subagents.capability-ceiling.v1")` limits which agents
  and tools this session's sub-agents get.
- **Display**: `pi-ano:subagents:runs:v1` (`{ version: 1, sessionId, runs: [{ id, name, state,
  startedAt, endedAt?, cost? }], hint }`) at session start, on every change and in answer to
  `pi-ano:subagents:runs:request:v1`; and the generic `pi:background-tasks` snapshot.

## Replacing pi-subagents

Only one `subagent` tool can be loaded. If [`npm:pi-subagents`](https://www.npmjs.com/package/pi-subagents)
is installed, this package registers no tool, command or skill and stays inactive, so nothing
breaks. `pi-ano migrate` removes `npm:pi-subagents` from `settings.json` (after a backup;
`pi-ano revert` restores it).

| pi-subagents | Here |
|---|---|
| `subagent` tool, parallel tasks | Yes: `run`, 1–4 per batch |
| Builtin agents | `scout`, `planner`, `worker`, `reviewer`, `oracle`, `delegate`, `researcher`, `evidence-auditor`, `designer`; overridable; installed superpowers, impeccable and taste skills used when present |
| `researcher`, `evidence-auditor` (web tools in the child) | Yes, through pi-ano-search's `search` tool |
| Custom agents, overriding builtins | Templates, global or project |
| Per-agent model, thinking, tools; profiles | Frontmatter and `agents` in `subagents.json` |
| Chains, parallel fan-out, saved workflows | `chain`, `workflow` (Markdown) |
| Review loops, acceptance gates | Workflow `gate` (verdict, retries with the review); missions review every step |
| Scripted (JS) workflows | Yes: `.js`/`.mjs` (and `.ts` where it loads) in the workflow folders, run in a worker; saved files, not inline reply blocks ([Workflow scripts](#workflow-scripts)) |
| Background runs, `bg_wait` | Yes; `wait` |
| Runs surviving `/reload` | Yes |
| Runs surviving Pi exit (detached runner) | Yes: `detach`, picked up by the next session in the project |
| Whole-chain resume after quit | Yes: `resume` with the chain's ID |
| Missions and schedules | Yes: `mission`, `schedule` (interval or cron), run detached when Pi is closed |
| Steer, follow up, stop, resume, inspect | Yes, from the tool, `/subagents` and the fleet, also for detached runs |
| FleetView, fleet inspector | Fleet view and thread |
| Child ↔ parent and child ↔ child messages | `message`, `board`, `contact_agent` |
| Recursive delegation with a depth limit | Yes, `maxDepth` |
| Worktree isolation and merge-back | `worktree: true`, `merge` |
| Forked-context children | Yes: `context: "fork"` (native copy, or a projection past `forkMaxChars`) |
| Watchdog: timeouts, budgets, loop detection | Run guard |
| Watchdog: adversarial change reviewer | Partly: acceptance gates and the `review` workflow |
| Watchdog: LSP checks | Yes, for edit runs: TypeScript/JavaScript, Python, Go and Rust servers, or fresh pi-lens diagnostics; in the run's report ([LSP checks](#lsp-checks)) |
| `/subagents-doctor` | `/subagents doctor` (also runners and schedules) |
| Per-run cost and tokens | Yes; `/subagents cost` |
| `/council` | Yes, with a cost estimate first |
| Prompt shortcuts | Yes: `/parallel-review`, `/review-loop`, `/parallel-research`, `/gather-context-and-clarify`, `/parallel-cleanup` ([Prompt shortcuts](#prompt-shortcuts)) |
| Approvals in children (automode relay) | Yes, same registry; detached children follow automode without a dialog (ask → denied) |
| `subagents:rpc:v1` (with `manage` for schedules), delegation API, runtime agents, capability ceilings | Yes |
| Child skills/extensions selection, per-agent memory | Yes: `skills`, `extensions`, `memory` in frontmatter or profiles |
| External CLI runners (other agent CLIs as children) | Yes, over ACP: Claude Code, OpenCode, Gemini CLI, Codex and others ([ACP agents](#acp-agents)) |
| Print, RPC and headless modes | Yes (print and JSON wait for results) |
| SUBAGENTS panel | Yes |

## Provenance

Adapted from [pi-subagents](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents)
by GaganSD (`@gagansd/pi-subagents` 0.1.0, commit `38e7ec23c85b670bc0e45190222abee098ad3bc5`).
Upstream copyright and MIT license are retained in `LICENSE`. The extension API surface follows
the documentation of nicobailon's [pi-subagents](https://github.com/nicobailon/pi-subagents)
(0.90.0); no code is copied from it, and the built-in agents' prompts are written here. The LSP
checks follow the behaviour of its watchdog's LSP pre-pass (changed files only, errors and warnings,
bounded wait, capped output), written here and extended to more languages.

Local changes: registers at `session_start` and only when pi-subagents is absent; the skill
(`subagents`) is offered through `resources_discover` on the same condition; children load the
owner's required child extensions and automode; the run list is published for the SUBAGENTS
panel; template frontmatter uses Pi's own parser (no `yaml` dependency); Bun hosts are allowed;
plus everything above from built-in agents onward (detached runs, councils, missions, schedules,
forked context, web research agents, gates, memory). Tests: `bun test packages/subagents`.

MIT License
