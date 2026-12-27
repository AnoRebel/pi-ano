# Verification

## Local

```bash
bun run ci        # build + packaging + tests + render budget
bun run pi-ano doctor
```

Last run (0.20.0): build clean, packaging clean (7 publishable packages), **1195 tests pass, 1 skipped / 155 files**, every
render inside its budget (`docs/performance.md`). Doctor: workspace, host floor (Pi 1.7.0),
settings and configs pass on Pi 1.11.0. Hosts in current use: Pi 1.11.0 and Pi-Bolt 1.7.2 (Pi 1.11); the sections below record what was checked on the hosts of their time.

## Messages, sessions and clearing (0.20.0, Pi 1.11, Pi-Bolt 1.7.2)

- **Live, two instances side by side, automode on, a scripted local model.** On Pi and on Pi-Bolt: `/rename`,
  `/tell` answered by the other agent, an agent's `sessions send` waking the other one, and a message sent
  4 s into `sleep 25` answered within half a second while the command went on as a job and woke the agent when it ended.
- **With a full real-world package set (Pi and Pi-Bolt):** the same results. With `@utpalsinghdev/pi-remote-workspace`
  installed (Pi), sessions work, but it provides `bash`, so commands move only with `bash: "always"`.
- **Tests:** one process per moved command (same PID, one log), exit codes, abort, timeout before and after the
  move; waits released by a message; one live card per run; clearing in each panel; messages delivered once, the
  20-message limit, ambiguous names, and automode asking for a session without a gate.

## Starting sub-agents easily (0.19.0, Pi 1.11)

- **The failure:** in a real session the model sent `model: "inspect"` for `mode` eight times in a
  row and got the same error each time. Repair now reads it as `mode`, `mode` defaults to inspect,
  one task at the top level (`{task, agent, async}` or Claude Code's `prompt`, `subagent_type`,
  `run_in_background`) becomes `run`, a top-level `cwd` moves into the tasks and `timeoutMs` is
  dropped. Tests replay those exact calls.
- **Print mode, before:** "Use a sub-agent to summarize math.js" — every `subagent` call (even
  `list`) was denied as an unresolved call, and the model made 60+ calls trying other routes.
  **After:** the run started at once; reading its `report.md` and the subagents `SKILL.md` passed;
  11 calls in all, most of them the model looking around first.
- **ACP:** `acp: "claude"` needs no `subagents.json`. Against the real `claude-agent-acp` 0.117.1,
  `model: "opus"` + `thinking: "high"` set its `model` and `effort` options, `haiku` worked, a
  wrong model failed with its list, and a full inspect run on `haiku` returned a correct report
  ($0.011). Pi's `provider/id` (`anthropic/claude-haiku-4-5`) matches by its id.
- Automode tests: read-only sub-agent calls pass headless; edit and ACP tasks still ask; a `report.md` symlinked or hard-linked elsewhere, other agent-dir files and a symlink named
  `SKILL.md` to another file are still refused.

## ACP agents: tool calls, repeats and refusals

Run against the real `claude-agent-acp` 0.117.1 (`haiku`), `pi-acp` 0.0.36 (Pi 1.11, automode on) and
`opencode acp` 2.6.6, each in a read-only run with 12 different commands, one command repeated, and a
file write. Codex and Gemini were not installed and are untested.

- **Calls:** all three announce a call before its input is complete. Claude Code sends a bare
  "Terminal" and streams the input; OpenCode sends only the folder first; pi-acp sends a shell command
  only as a title, and its output in `_meta.terminal_output`. The guard compared the announcements, so
  ten different commands could stop a run. Calls are now compared, and written to the transcript, when
  they finish.
- **Repeats:** caught in all three, also when Claude Code rewrites the command's description each time.
- **Writes:** Claude Code and OpenCode ask and are refused. pi-acp asks nothing, so the write happens;
  the report now carries a warning.
- **Refusals:** OpenCode ends its whole turn when a shell command is refused. The run now tells it to
  go on without the command, and fails with the refused permission named if that does not help.

## Pi-Bolt 1.7.2 (Pi 1.11) and `..` after a symlink

- **Automode gate:** since 1.7.2, `read`, `edit` and `write` take `link/../x` to the folder above the
  link's target, as a shell does; Pi 1.11 drops `link/..` as text. The gate read it Pi's way, so a
  repository with a link to an outside folder could get a write outside the workspace approved as an
  inside one. A probe on both hosts showed the two results. The gate now refuses a path whose two
  readings differ; ordinary `..` paths work as before. Shell commands and routine reads never passed
  with `..` in a path. Test: fails on the old gate.
- **Live on 1.7.2, a copy of the real setup, not compiled in:** starts without extension errors; agent
  messages, board, questions and replies work in print mode; `/bg` reports back; keyboard and mouse
  selection with Backspace remove the right word, also beside double-width characters.
- 1.7.1 and 1.7.2 no longer fire message events for custom messages stored without a turn; our
  listeners only read user and assistant messages.

## Agents talking to each other under automode (0.19.0, Pi 1.11 and Pi-Bolt 1.7.0)

- **Found by reading the gate:** automode treated `contact_agent`, `message`, `board`, `diff`,
  `remember` and a child's own `subagent` tool as unknown tools, so each call asked, and was refused
  with no one to ask. In print mode children did not load automode at all and ran unchecked.
- **Test, real child sessions with the real gate and no one to ask:** message to the agent and to a
  sibling, board, question and reply, and a nested read-only run all work; reading `.env` is refused.
- **Live, print mode, automode on, a copy of the real setup, both hosts:** two siblings exchanged a
  message and a board note, each asked the main agent a question and got its answer. The first run
  woke the main agent again for both answered questions; after the fix neither host did.
- **Live, custom agents, both hosts:** a read-only custom agent with `memory: true` ran, used
  `remember` and sat on a council; an editing one was refused with no one to ask.
- **Live, `/goal --direct`, Pi terminal:** the planner picked two custom agents by name, one
  explained the file and the other edited it after its `node` check was approved in the dialog, and
  both tasks passed review. Not run on Pi-Bolt.
- `grep` over a folder still asks (it also reads hidden files), so it is refused in print mode.

## Pi-Bolt 1.7.0 (Pi 1.11) and literal `@` paths

- **Pi-Bolt 1.7.0** moves Pi-Bolt onto Pi 1.11. A copy of the real setup starts on it and on Pi 1.11.0
  with no errors; the sidebar stops above the full-width input, and selecting "world" in
  "hello brave world" with Ctrl+Shift+Left then Backspace leaves "hello brave" on both.
- **Automode gate:** Pi 1.11 keeps a leading `@` in file-tool paths (`@types/x` is a file named
  `@types`), where Pi 1.10 stripped it. The gate now reads the path literally and also checks the
  stripped form, keeping the stricter decision. Test: a planted symlink `@hook -> .git` makes a write
  to `@hook/config` denied (it was allowed before the fix), `@.git/config` is still denied, and a
  plain `@types/global.d.ts` in the workspace stays allowed.

## Merging to seven packages (0.18.0, Pi 1.11 and Pi-Bolt 1.6.0)

Checked on the `merge-packages` branch against 0.17.0 (a worktree of `main`):

- **Registered surface unchanged:** a script that loads every extension file with a recording Pi
  API listed the same commands, tools, flags, renderers and event handlers (60 lines across 17
  extension files) on both.
- **Handler order:** with automode installed first, `tool_call` runs automode, then ui, and
  `tool_result` runs automode, then diff-review, the same as 0.17.0's default order.
- **Packing:** `bun scripts/pack.ts` for ui (220 files), automode (80) and misc (47) includes every
  extension entry, the moved licence and upstream notes, and resolved `@anorebel/*` versions.
- **Migrate:** on a copy of a real settings file with the fifteen checkout paths, `--apply` removed
  the eight retired entries and added automode, search, ui, misc and subagents in that order; other
  keys unchanged. A test covers `npm:` entries of the retired names, with and without a version.
- **Pi 1.11, live, with that migrated copy:** starts without extension errors; the hub shows General,
  Models, Tools & safety, Ask, Automode, Search, MCP, Jobs, Sessions, Appearance, Helpers, Memory and
  Subagents; 149 slash commands. With `"extensions": ["-dist/ask/index.js"]` on automode the Ask tab
  is gone and every other tab stays.
- **Pi-Bolt 1.6.0:** starts and opens the hub the same way. `compile --list` finds all 15 pi-ano
  extension files: ui ×8, automode ×2, misc ×5 (pringled too, which 0.17.0's optional pi-feedback
  peer kept out), search, subagents.

## Pi-Bolt 1.4.0 (Pi 1.7.0)

```bash
pi-bolt --version   # 1.7.0 (Pi-Bolt 1.4.0, linux-x64, JIT off)
pi-bolt doctor
PI_CODING_AGENT_DIR=<temp-dir> pi-bolt compile --list
```

`compile --list` discovers 14 extension entries (ask, automode, clipboard, diff-review, misc ×2,
panels ×3, prompt-stash, search, settings, subagents, ui). Checked with v0.2.0 plus the subagents
update:

- A full `pi-bolt compile --out <dir>` builds Pi-Bolt 1.4.0 with all 14 compiled in (about 3 min,
  including the one-time runtime and kit download).
- Loaded from files in a TUI session, every package starts without extension issues;
  `/subagents doctor` reports Pi 1.7.0 with the six built-in agents and two workflows, and the
  fleet view opens.
- Tool cards need Pi 1.8's `registerToolRenderer`: on Pi-Bolt (Pi 1.7) the UI keeps Pi's own cards.
- Transcript extras use Pi 1.7 APIs and look the same on both hosts: a resumed session (temp
  `PI_CODING_AGENT_DIR`, `hideThinkingBlock: true`, captured with `scripts/capture_tui.py`) shows the
  folded run as `Thought`, `> [!WARNING]`/`> [!TIP]` as callouts, and the turn receipt with its
  files line; Ctrl+O expands the receipt into the tool log. Receipt writing needs a model and is
  covered by unit tests only.
- Per-run `Thought for Ns`: checked live on `pi` 1.8.0 and `pi-bolt` 1.4.0 (extension loaded from
  files) against a local fake OpenAI-compatible endpoint streaming ~2.6 s of `reasoning_content`
  (temp `PI_CODING_AGENT_DIR` with a `models.json`, `hideThinkingBlock: true`): the folded row reads
  `Thinking…` while the run streams and `Thought for 2s` after; resuming the session with `-c` shows
  the restored runs as `Thought` and a new run as `Thought for 2s`. A probe showed that the
  extension's own `@earendil-works/pi-coding-agent` import resolves to another copy when the package
  has its own `node_modules` (a local checkout), so the hook takes the class from a live instance in
  the host's tree. Not checked: a `pi-bolt compile`d binary.
- `pringled` is passed over by `pi-bolt compile` because two `cose-base` copies resolve to
  different folders; it still loads at runtime.
- Pi-Bolt reports Pi 1.7.0; the packages target the 1.7 floor and probe for anything newer.

## Detached sub-agent runs (Pi 1.8 and Pi-Bolt 1.4)

Checked headless with a temporary `PI_CODING_AGENT_DIR` (a `models.json` pointing at a local fake
OpenAI-compatible endpoint, so no real model or key was used), on both `pi` 1.8.0 and `pi-bolt`
1.4.0 (Pi 1.7.0, JIT off):

- `subagent` with `detach: true` from a `pi -p` session starts a runner (the same program: Node
  plus script for Pi, the compiled binary for Pi-Bolt); the runs complete after that session has
  exited, and a new `pi -p` session in the same folder lists them in `status`.
- Stopping a detached chain through its control file ends it as `cancelled` and the runner exits;
  no runner process is left. A runner killed with `SIGKILL` shows its chain and runs as
  `interrupted` and resumable; `chain-resume` in a new runner finishes the chain from its step.
- A due schedule is fired by a scheduler runner as its own detached run; removing the schedule
  lets the scheduler exit.
- With automode enabled (`ask-risk`) and its gate loaded into a detached edit child, a
  `git push --force origin main` call is denied with `non-interactive: unresolved call` (logged in
  the temp agent dir's `automode.jsonl`) and the child reports it; with automode disabled the call
  runs, as it would in Pi.
- `context: "fork"` copies the session natively on both hosts (the child's transcript starts with
  the parent's messages); `researcher` loads pi-ano-search's extension when it is loaded and
  fails with an install hint when it is not.

Not checked live: the TUI fleet and thread with detached rows, `/council`'s confirmation dialog,
missions with a real planner, and `pi-bolt compile` with the runner (the runner is loaded with
`-e` from the package's `dist/`, outside the compiled set).

## Sub-agent cards and roster (Pi 1.10 and Pi-Bolt 1.4.9)

Checked live on `pi` 1.10.0 and `pi-bolt` 1.4.9 (Pi 1.10; scratch `PIBOLT_HOME`), the package loaded
from files with a temp `PI_CODING_AGENT_DIR` (`"theme": "dark"`) against a fake OpenAI-compatible
endpoint whose main agent calls `subagent run` with two inspect tasks and whose sub-agents make three
`ls` calls each, captured through a pty at 120 and 50 columns:

- While the runs work, each card shows a spinner, `↻`, tool uses, tokens and a ticking elapsed time
  on the pending background, with `⎿  Thinking…`; once they finish the same cards read `✓ … · 8s`
  and `⎿  Done` on the success background. At 50 columns every line is truncated to the width.
- The roster shows `● main` and both runs with right-aligned `elapsed · ↓ tokens`; Left in the
  empty editor focuses it (hint switches to `↑↓ move · enter open · esc back`), Up reaches
  `● main` and Enter there returns to the editor.
- Not checked live: a Pi 1.7 host (Pi-Bolt 1.4.0). There the cards depend on `outputPad` in the
  render context; without it the tool keeps the plain `name · state` lines (unit-tested).

## Todos panel and stale reminder (Pi 1.10 and Pi-Bolt 1.4.9)

Temp `PI_CODING_AGENT_DIR` with packages/ui, packages/panels and the installed rpiv-todo 2.16.0 (by path,
read-only), driven by a scripted OpenAI-compatible fake that creates two tasks, starts one, runs three
`bash` calls, completes it, then on a second prompt completes the other:

- The request after three quiet turns ended with the reminder (`#1 [in_progress] alpha`, `#2 [pending] beta`);
  no other request did, and the session file has no `system-reminder` text. Same on `pi-bolt` 1.4.9.
- The header read `1/2` with `✓ alpha ○ beta` after the first run; resuming that session (`pi -c`) kept both;
  the next prompt dropped `alpha`; when the second run ended with every task done the panel read `no todos`,
  and another `pi -c` kept it that way.
- Not checked live: Pi-Bolt 1.4.0 (Pi 1.7). The hooks used (`context`, `before_agent_start`,
  `agent_start`, `agent_end`) predate it; a host without `context` simply never adds the reminder.

## Sub-agent waits, failures, `@name` and argument repair (Pi 1.10 and Pi-Bolt 1.4.9)

Checked live on `pi` 1.10.0 and `pi-bolt` 1.4.9 with the same setup (temp `PI_CODING_AGENT_DIR`,
fake endpoint, pty capture at 120 columns):

- A main agent blocked in `wait` shows the waited run's live card, and after two seconds
  `(ctrl+b to stop waiting)`. `ctrl+b` returns the wait with the run still `running` and the note
  that nothing was stopped; the agent replies, and the run wakes it when it finishes.
- A detached launch (`detach: true`) shows the same live card, read from the runner's
  `runner.json`, instead of the `detached runner` line.
- A sub-agent that wrote text and then hit a provider error (HTTP 400) wakes the agent with
  `Sub-agent did not finish`, `error: 400 …`, `Partial output before the failure:` (its text),
  the transcript and evidence paths and a resume hint; the wake-up title is drawn in the error color.
- `@ex` at the start of the prompt offers `@explore-1  sub-agent · working · …` above file
  completion; Tab completes it. `@explore-1 <text>` while it works reports `Explore 1: steered` and
  the text reaches the sub-agent's next request, not the agent; after it finished, the same prompt
  reports `continuing with your message` and the run answers again in the same conversation.
- A call with `tasks` as one object, `worktree: "false"` and `null` fields runs, and its result ends
  with `Note: the arguments were malformed and repaired (…)` (the `prepareArguments` notes reach
  `execute`). Arguments sent as a bare JSON string are rejected by Pi itself before any tool hook
  (`Tool arguments must be a JSON object`), on both hosts.
- Not run live: a Pi 1.7 host. The hooks used (`prepareArguments`, `onTerminalInput`,
  `addAutocompleteProvider`, the `input` event with `handled`) are in Pi 1.7's extension types;
  each is feature-probed and skipped when missing.

## Live UI (fallback)

The UI extension mounts the panel stack as a widget above the editor and the activity line under
`pi-ano`, driven by `tool_execution_start/end`, `agent_start` and `agent_settled`. This works on
Pi 1.8 and Pi-Bolt without owning the host render.

## Experimental side column

`/ui pane column` (the default, persisted as `"pane": "column"`) mounts a non-capturing overlay
on the chosen edge and reserves that column in the host render. `/ui pane widget` is the fallback.
Changing side, width, mode or pane remounts the UI immediately; no restart needed.
The column mount is exercised by unit tests with a fake TUI; physical-terminal checks follow the
checklist in `docs/ui-merge-map.md`.

## ACP sub-agents (Pi 1.10 and Pi-Bolt 1.4.9)

Checked headless on `pi` 1.10.0 and `pi-bolt` 1.4.9 with a temp `PI_CODING_AGENT_DIR`, the package
loaded from files, and a fake OpenAI-compatible endpoint whose main agent calls `subagent run` with
two templates that set `acp:`, both backed by the fake ACP agent in
`packages/subagents/test/fixtures/fake-acp.ts`: the inspect run completes with its report, usage
and cost; the edit run's permission request is rejected (print mode has no dialog) and the agent
reports it. No agent process is left behind.

Against the real agents, only the handshake was checked (`initialize` and `session/new`, no prompt,
so no model use): `claude-agent-acp` and `opencode acp` both start, advertise `loadSession`, and
exit when the run ends. Not checked live: a prompted turn with a real agent, and the permission
dialog in the TUI (unit tests cover allow, reject, no UI and `permissions: "deny"`).

## Subagent package decision

The subagent integration targets `pi-subagents` 0.90.0 (Nicobailon), not `@gagansd/pi-subagents`. The GaganSD package
offers run/list/status/resume/steer/stop and an inspect view, but it has no required-child-extension
registry and no EventBus RPC; its README states print/RPC hosts are unsupported. Automode needs the
required-child registry to relay child approvals, so the GaganSD package cannot replace it yet.
Automode no longer imports `pi-subagents` at all: it uses the versioned `globalThis` registry.

## Not yet verified

- Physical-terminal visuals (mouse, images, themes) need a human check.
- The side column on every terminal: if it misbehaves, `/ui pane widget` uses the widget fallback.

## `/btw`, roster keys, Pi-Bolt sidebar and compact footer (Pi 1.10 and Pi-Bolt 1.6.0)

Checked live on `pi` 1.10.0 and `pi-bolt` 1.6.0 (Pi 1.10) with a temp `PI_CODING_AGENT_DIR` and a fake
OpenAI-compatible model:
- `/btw` while the main agent sat in a 14 s bash call: the viewer opened at once and the side answer
  streamed in; the model server saw no main-agent request when the side run answered. `/btw:ask`,
  `/btw:tangent`, continuing a settled thread from the viewer, `/btw:inject`, `/btw:summarize` and
  `--save` behaved as documented. A settled side thread's bar drops Stop and the steer toggle.
- With pi-queue-steer-factory owning the editor, Down and Left in an empty input reach the sub-agent
  roster, and again after going back to `main`.
- Fullscreen sidebar on Pi-Bolt stops above the input; the input, its hint row and the footer span the
  full width (Pi-Bolt had drawn the hidden overlay copy as a second full-height column).
- Compact footer: one row at 160 columns, Pi's two lines at 70 columns, in both hosts.

## Fusion councils and attested runs (Pi 1.10 and Pi-Bolt 1.6.0)

Checked live on `pi` 1.10.0 and `pi-bolt` 1.6.0 with a temp `PI_CODING_AGENT_DIR` and a fake
OpenAI-compatible server answering per model (three members, an evaluator/merger model):
- `council` with `purpose` and `repair: true`, headless (`-p`) and in the TUI: the evaluator's prompt held
  answers A–C and none of the members' names; the flagged answer was retried once by its member; the
  merger's prompt had the scores and the revised answer. The result card and the fleet showed the stage
  moving (`candidates 2/3`, `evaluated · repairing B`, `repaired B · merged`).
- A failing merger (HTTP 500, Pi-Bolt): the chain failed with `merge failed` and kept the three answers and
  the evaluation as `reportPaths`. `detach: true` councils completed in the runner on both hosts.
- `/council --investigate --repair <question>` showed the staged estimate in its dialog; `/council --fast`
  explained the options.
- `attest: true` (both hosts, headless and TUI): `attestation.json` beside `run.json` with tool counts,
  files read, usage and both hashes; the card showed `attested ✓ sha256:…`; `status` with `verify: true`
  reported every hash matching, and before the run had ended said there was no attestation yet.
- Not checked live: a research council with pi-ano-search installed (the researcher agent's search is
  covered by its own checks), and the viewer's Details line.

## `/goal` and background jobs with timeouts (2026-12-22)

`/goal`, checked live on `pi` 1.10.0 and `pi-bolt` 1.6.0 with a temp `PI_CODING_AGENT_DIR` and a fake
OpenAI-compatible model:
- The plan dialog showed the objective, tasks and requirements; Start ran the mission, the progress line
  above the input updated as tasks finished, and `alt+g` expanded it to the task tree.
- `/goal:pause` and `/goal:resume`.
- With the final audit on: a failing audit kept the goal open, `/goal:resume` added a task that fixed the
  findings, and the next audit passed.
- Edit revised the plan, with the dialog at 80 columns.
- `/goal:tweak` while the goal was running.

Background jobs, checked live on `pi` 1.10.0:
- A finished job woke the agent; the dock opened and its keys worked; killing a job left no processes behind.
- A job that outlived a killed Pi was adopted by the next session and its wake-up delivered once.
- A click on the footer's `[bg …]` button opened the dock.
- `/bg --timeout 3 sleep 30` stopped the job, and its end said "stopped after 3s (timeout)".

Background jobs on `pi-bolt` 1.6.0: wake-up, the dock, kill, and adoption after quitting and restarting.
