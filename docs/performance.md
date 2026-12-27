# Performance

Render budget for the UI hot paths, and what pi-ano adds to the model context ([Context cost](#context-cost)). Budget: **p95 ≤ 12 ms** per render; idle CPU must stay ~0 (no timers).

<!-- perf:start -->
| Path | p95 (ms) |
|---|---:|
| `settings hub render(200), 60 rows` | 0.237 |
| `settings hub, 300-model picker render(200)` | 0.158 |
| `diff card, cold (parse + render 200)` | 0.618 |
| `diff card, cached render(200)` | 0 |
| `read groups, 3000 labels` | 0.505 |
| `panels.render(40)` | 0.215 |
| `FILES panel, 1000 changes, data + render(40)` | 0.383 |
| `pane.render(200)` | 0.44 |
| `callouts, 200-line reply, uncached` | 0.088 |
| `turn receipt, 100 calls expanded, cold render(200)` | 0.298 |
| `framed composer render(200), 40-line prompt` | 0.083 |
| `sub-agent thread, 200 turns render(200), cached` | 0.049 |
| `sub-agent thread, 200 turns, streaming delta + render(200)` | 0.857 |
| `thought rows, 200 messages render(200), cached` | 0.118 |
| `thought rows, 200 messages render(200), after a run ends` | 1.421 |

Fixture: a 400-line edit diff (split view at 200 columns), 3000 grouped reads, 9 panels expanded, 200×50 terminal, 200 samples.
<!-- perf:end -->

Recorded on a loaded machine; the cold diff card is paid once per tool result, after which Pi
reuses the cached card. Syntax highlighting runs asynchronously and is not in these numbers.

Run: `bun run perf`.

## Installed size

A fresh `bunx @anorebel/pi-ano install` takes about 25 MB. `/feedback`'s browser review is an
optional add-on of about 195 MB (pi-feedback's difit with mermaid, lucide-react, react, express…;
323 packages), installed only on request: see [installation](installation.md#from-npm).

## Context cost

What pi-ano adds to every request: each registered tool's name, description and input schema, plus
its line in Pi's system prompt (`promptSnippet`, `promptGuidelines`). Measured in a real Pi session
at about 3.5–4 characters per token; each package has a footprint test that fails above its ceiling.

| Tool | Package | Default | Tokens per request |
|---|---|---|---:|
| `ask_user` | ask | on | ~250 |
| `search` | search | on | ~240 |
| `subagent` (+ skill entry) | subagents | on unless pi-subagents is installed | ~860 |
| `background` | misc | on | ~290 |
| `sessions` | misc | on | ~130 |
| `ask_user_question` | ask | off (`legacyTool`) | ~200 |
| **Total by default** | | | **~1,770** (~910 without subagents) |

The subagents tool is about 790 tokens and its skill entry about 72 (~710 before council `purpose`
and `repair`, task `attest` and `status` `verify`; ~620 before `council`,
`mission`, `schedule`, `detach` and `context: "fork"`; ~950 + ~80 before chains, workflows,
`wait`, `merge` and worktrees: one flat parameter object costs less than the old union of
per-action branches). The skill body (~2,550 tokens, ~1,600 before) loads only when the agent
opens the skill, and carries the guidance for the new actions. Sub-agent sessions get `message` and `board` tools (~120 tokens) in their own context,
not the parent's.

- **Background job wake-ups (misc, on).** Each job the agent started adds one message when it ends: a
  summary line, at most 20 output lines (2,000 characters) and the log path, ~50–600 tokens. `wait` and
  `kill` report the end themselves and send no wake-up; `logs` returns at most 16 KB per call.
- **Stale todo reminder (panels, on).** With rpiv-todo loaded, when tasks are open and the model
  has gone `todoReminderTurns` turns (default 3) without a `todo` call, each request ends with a
  short reminder listing the open tasks: ~40 tokens plus ~10 per task (at most 10 listed, subjects cut
  at 80 characters), so ~60–140 tokens, and only while the list is stale. It is added through Pi's
  per-request `context` hook at the end of the messages, so the cached prefix is untouched and
  nothing is saved in the session. Off with `"todoReminder": false` in `ui.json` (UI tab → Todos).
- **Tool cards add nothing.** The UI draws Pi's `read`, `edit` and `write` through Pi's
  `registerToolRenderer` and registers no tools; `packages/ui/test/context-cost.test.ts` loads a
  real Pi session with and without the UI and checks the system prompt and tool schemas are
  identical and that no extension tool replaces Pi's.
- **Transcript extras add nothing.** Callouts are a Markdown transformer (render only), the thinking
  fold sets Pi's folded-thinking label and working row and relabels folded rows at render time
  (cached per message, recomputed only when a run ends), and the per-run receipt is a custom session
  entry, which Pi leaves out of the model context (`context-cost.test.ts` checks it). The fold's
  1-second ticker runs only while a thinking block streams.
- **No system prompt changes by default.** No package edits the system prompt or injects hidden
  context messages unless you turn on memory (in `@anorebel/pi-ano-misc`, below). The sidebar, panels, footer, dialogs, settings hub and automode decisions run in the
  terminal only and never reach the model.
- **One ask tool by default.** `ask_user_question` keeps the old name and schema for prompts that
  call it; turn it on with `legacyTool` in `pi-ano/ask.json` (`pi-ano migrate` does this when you
  used it). Child subagent sessions get their own relayed copy from automode.
- **Tool results.** `search` shows the 400-character passage of each hit that best matches the
  query and packs whole records into `maxInlineChars` (default 8,000 characters); each URL read gets
  its own share and ends with the call that fetches more. On the test fixture, 10 hits went from
  ~2,000 tokens (7 visible) to ~1,100 (all 10). Full responses stay in the tool's details, which the
  model doesn't see. A `note:` line (8–25 tokens) is added only when a limit applied (results
  capped, deduplicated or filtered, a thin or partial answer, recency not applied, a page cut at
  fetch); an ordinary search adds none.
- **Messages you trigger.** `/diff` "explain", feedback comments and background `ask_user`
  answers arrive as ordinary follow-up messages, sized by what you wrote.

### Memory (in `@anorebel/pi-ano-misc`, off by default)

Off: nothing at all (no tool, no skill, no prompt text). On: one block appended to the system prompt
by `before_agent_start`, capped by the injection budget (default 3,000 characters, about 750–850
tokens; the frame is ~450 characters, so a store with one short record costs ~150 tokens and an
empty store costs nothing). Lines are index form (opening claim + `/sleep show <id>` pointer) and
relevance-ranked against the session's first prompt. The block is built once per session and is
byte-identical on later turns until the store or the Memory settings change, so it stays inside the
cached prefix; set the budget to 0 to capture and consolidate without injecting.

### Extra model calls

These run outside the conversation, so they don't grow the context, but they are billed:

| Feature | Default | Cost per call |
|---|---|---|
| Helpers (`/recap`, `/heads-up`, `/next`) | Manual; `/helpers <name> on` runs them automatically | Resends the conversation (usually a prompt-cache hit) plus one short instruction; at most 2,000 output tokens |
| Automode classifier (`classifierModel`) | Off | One small request per tool call the rules leave undecided |
| Search ranking (`rankingModel`) | Off | One request per `thorough` search |
| Search off-topic check (`offTopicModel`) | Off | One small request per search |
| Ask `/answer` | Manual | One side call (retried once if the reply is invalid) |
| Memory consolidation | Off (package off); when on, after each run, gated to 3 captures and 6 h apart | One request per project with captures: ~120 short capture lines and ~60 candidate summaries in (typically 2–6k tokens), at most 4,000 out; with the Command engine it is billed by that CLI instead |
| Subagents | When the agent calls `subagent` | Each child is a full session with its own context; a chain or workflow runs one per task (the built-in `review` workflow is 4, `implement` 4); nested sub-agents count too |
| Subagent wake-ups | Per finished batch or chain, question, or message to the agent | Each starts (or joins) a parent turn; `wait` collects results without one |
| `/council` | Manual (or the `council` action) | One full child per member (2–4) plus a synthesis child; an estimate from registry prices is shown first |
| `/council --<purpose>` | Manual (or `purpose` on the `council` action) | One child per member, a blind evaluator and a merger; `--repair` adds at most one more member child; the estimate counts every stage |
| Missions | When the agent starts one | A planner, then per step a worker and a reviewer; a rejected step reruns both (twice at most) |
| Acceptance gates | Workflows with `gate` | One review per gated step, plus a rerun of the step per rejection (`loops`) |
| Schedules | Only those created | Each fire is a full detached run (or workflow) |
| Preferred skills of built-in agents | Per child, when the skills are installed | Their listing in the child's system prompt: ~230 (planner), ~310 (worker), ~250 (reviewer), ~1,200 (designer) tokens; bodies only when read |
| LSP checks | Per edit run, on by default (`lsp`) | No model call; up to `lsp.timeoutMs` (5 s) per language of wall time, and a capped diagnostics block in the report the next step reads |
| Forked context (`context: "fork"`) | Per task | The child carries the conversation, up to `forkMaxChars` (~30,000 tokens at the default) |
| Agent memory (`memory: true`) | Per agent | Up to 8 KB of notes in the child's system prompt |
| Detached runs and the scheduler | With `detach` or active schedules | No model calls of their own; one headless Pi process per runner, polled by open sessions every 2 s through small files |
| Run guard | On (deadline, idle, repeated calls); budgets off | No model calls; a repeated tool call costs the child one warning message |
