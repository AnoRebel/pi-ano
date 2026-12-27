# @anorebel/pi-ano-misc

Small extensions for [pi-ano](https://github.com/AnoRebel/pi-ano). `background` runs shell jobs
that keep going after the turn, and after Pi quits, and tells the agent when they end. `queue-status`
shows a message queue's state as a status key. `session-defaults` sets environment variables from a
file before the session starts, so you can give other extensions a baseline without editing your
shell. The pringled helpers add recap, heads-up and next-prompt suggestions, and memory (off by
default) keeps reviewable notes between sessions.

## Install

```bash
pi install npm:@anorebel/pi-ano-misc
```

Since 0.18 this package also holds what were `@anorebel/pi-ano-pringled` and `@anorebel/pi-ano-memory`.
Their commands, settings and config files are unchanged. Memory stays off until you turn it on.

### Extensions in this package

| Extension | File | Adds |
|---|---|---|
| Background jobs | `dist/background.js` | The `background` tool, `/bg`, `/jobs`; see [Background jobs](#background-jobs) |
| Pi sessions | `dist/sessions/index.js` | The `sessions` tool, `/rename`, `/tell`, `/sessions`; see [Pi sessions](#pi-sessions) |
| Queue status | `dist/queue-status.js` | The `queue-steer` status key |
| Session defaults | `dist/session-defaults.js` | Environment variables from `session-defaults.json` |
| Pringled helpers | `dist/pringled/index.js` | Recap, heads-up and next-prompt helpers; see [Pringled helpers](#pringled-helpers) |
| Memory | `dist/memory/index.js` | Reviewable memory, off by default; see [Memory](#memory) |

### Turning one extension off

Each extension can be switched off on its own, with `pi config` or a filter on the package's
entry in `settings.json` (paths are relative to the package):

```json
{ "source": "npm:@anorebel/pi-ano-misc", "extensions": ["-dist/memory/index.js"] }
```

## What it adds

| Extension | Use |
|---|---|
| `background` | The `background` tool, wake-ups when jobs end, the `/jobs` dock (Shift+↓ from an empty input), a `bg` footer segment, a JOBS sidebar panel and rows on the hub's Jobs tab. Replaces `pi-background-tasks`' process side. |
| `queue-status` | Listens for `queue-steer:state` (`{ pending, paused, blocked }`) from a queue extension and publishes the `queue-steer` status key: the pending count, with `paused` or `control` when set. Clears on shutdown. |
| `session-defaults` | Reads `session-defaults.json` when the extension loads and sets each variable that is not already set. The shell environment always wins; a malformed file is ignored. Ships no defaults. |

## Background jobs

### The tool

One tool, `background`, with an `action` (about 290 tokens per request with its prompt line):

| Action | Arguments | Does |
|---|---|---|
| `run` | `command`, `name?`, `cwd?`, `timeout?` | Starts the command and returns its id (`j1a2b3c`) at once. With `timeout` (seconds), the job gets TERM when it runs out, then KILL 5 s later; the wake-up says "stopped after Ns (timeout)". The limit is enforced by the job's own wrapper, so it holds after Pi quits (needs `setsid` and `pgrep`, standard on Linux). |
| `logs` | `id`, `lines?` or `from?` | The last `lines` lines (default 40, at most 400), or the bytes after offset `from`, with the next offset. At most 16 KB. |
| `status` | `id?` | The project's jobs (running first), or one job with its command, cwd and log path. |
| `wait` | `id?`, `timeout?` | Blocks until the job ends (all of this session's running jobs without `id`), up to `timeout` seconds (default 60, at most 600). Ends early, with nothing stopped, when you send a message or press Ctrl+B. |
| `kill` | `id` | Stops the job's whole process group: SIGTERM, then SIGKILL after 3 s. |

Commands run in Bash (`/bin/sh` when there is no Bash), in their own process group and session, with
stdin closed and stdout and stderr in one log.

### Long `bash` commands move to the background

Pi delivers a message you send only after the running tool returns, so a long command used to hold it.
With this package, a `bash` command lets go of the agent and goes on as a job when:

- you send a message while it runs (commands that end within 2 seconds of starting are left to finish),
- it has run for `autoBackgroundSeconds` (120), or
- you press Ctrl+B.

It stays the same process: nothing is stopped or run again. The tool's result says it is still running
and gives the job's id, and the agent gets a message with the exit code when it ends. A `timeout` the
agent set still applies while Pi is open. Esc still stops the command.

Pi's `bash` tool keeps its arguments, output limits and look. It is left alone in print and JSON mode, for
calls made by codemode scripts, on Windows, and **when another extension provides `bash`** (for example
`@utpalsinghdev/pi-remote-workspace`): the setting then says so. Set `bash` to `always` to replace that
extension's `bash`; this package must load before it, and pi-remote-workspace then refuses `/remote`.

**To send a message right away:** press Enter; it reaches the agent as soon as the wait or command lets go.
To cut the agent off instead, press Esc, then send. A queued follow-up (Alt+Enter) waits for the agent to finish.

### Wake-ups

When a job ends, the agent gets one message: its name, exit code (or *stopped*), duration, the last 20
lines of output and the log path. It arrives after the current turn, or starts a turn when the agent is
idle (`followUp` with `triggerTurn`). The transcript shows it as one line with the last three output
lines; expand it to see what the agent read. `wait` and `kill` report the end themselves, so no
wake-up repeats it. A job the person stops in the dock or the hub, or reruns from the dock, is
reported without starting a turn.

### Jobs that outlive Pi

Each job is a folder under `~/.pi/agent/pi-ano/jobs/<project-hash>/<id>/`: `meta.json`, `out.log`,
and an `exit` file that a small wrapper shell writes when the command ends, even after Pi has exited.
When a session starts it adopts the project's jobs: a job is running while its wrapper's process is
alive and there is no `exit` file. A job whose session is gone (Pi quit, or `/new`) has its wake-up
delivered once to the next session in that project; the session claims it by creating a `delivered`
file, so two Pi windows never both deliver it.

With **Jobs keep running after Pi quits** off, a session's running jobs are stopped when it ends
(quit, `/new`, `/resume`), but not on `/reload`.

While Pi runs, a job's log over the cap keeps its newest half after a note; with Pi closed the log
grows unchecked. Finished jobs older than the retention period are removed when a session starts.

### The dock

`/jobs` or Shift+↓ from an empty input (or a click on the `[bg …]` button in pi-ano-ui's status line)
opens the dock at the bottom of the main column: every job of the project, running first, with the selected job's last
output lines. `/jobs <id>` opens one job; `/jobs logs <id>` prints its last 40 lines and `/jobs kill <id>`
stops it, without opening the dock. `/jobs clear` removes every finished job (its folder and log) and
leaves running ones alone.

![The jobs dock: a running dev server and a finished build, with the selected job's output tail](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/jobs-dock.png)

`/bg [--timeout <seconds>] [--name <name>] <command>` starts a job yourself, in the current folder: a dev
server or a long test run, say. It shows in the dock like the agent's jobs, and its end is shown in the chat
without starting an agent turn.

Background jobs need Linux or macOS; on Windows, starting one fails with a clear message.

| Key | List | Details |
|---|---|---|
| ↑ ↓, PgUp PgDn | select | scroll the output (scrolling up pauses following; End or `r` follows again) |
| Enter, → | details | |
| ← | | back to the list |
| `k` | stop the job (asks first) | same |
| `K` | stop every running job (asks first) | same |
| `x`, Delete | clear the job: removes its folder and log. A running job asks first, is stopped, then cleared | same |
| `X` | clear every finished job (asks first); running jobs are kept | same |
| `R` | run the command again as a new job | same |
| `c` | copy the log path | same |
| Esc, `q` | close | close |

Opening the dock marks the finished jobs as seen.

### Footer and sidebar

While a job runs or a finished one is unseen, the footer shows `bg 1 running · 1 failed · 2 done`.
With pi-ano-ui it is a button in the status line; without it, Pi's footer status line shows it. The
JOBS sidebar panel (pi-ano-ui) lists the same jobs while there are any.

Finished jobs leave both after `clearAfterMinutes`, or at once with the `[✕]` beside the button, the
panel's `✕ clear N finished` row, or `x` on the focused panel. That only takes them out of view: `/jobs`
still lists them with their logs. `/jobs clear` deletes them.

### Settings

The hub's **Jobs** tab lists the project's jobs (running ones can be stopped) and these settings, saved
to `~/.pi/agent/pi-ano/jobs.json`:

```json
{ "persist": true, "logCapMb": 10, "retentionDays": 7, "footer": "all", "shortcut": "shift+down",
  "bash": "auto", "autoBackgroundSeconds": 120, "backgroundKey": "ctrl+b", "clearAfterMinutes": 30 }
```

| Key | Default | Values |
|---|---|---|
| `persist` | `true` | Jobs keep running after Pi quits. |
| `logCapMb` | `10` | 1–1024. |
| `retentionDays` | `7` | 1–365. |
| `footer` | `all` | `all` (running and unseen finished), `running`, `off`. Display only. |
| `shortcut` | `shift+down` | `shift+down`, `ctrl+alt+b`, `off` (`/jobs` still works). Applies after `/reload`. Shift+↓ opens the dock only when the input is empty: with text in it, pi-ano-ui uses Shift+↓ to extend a text selection, so the dock does not open. Pick `ctrl+alt+b` to open the dock from anywhere. |
| `bash` | `auto` | `auto` (long commands move to the background, unless another extension provides `bash`), `always`, `off`. Applies after `/reload`. |
| `autoBackgroundSeconds` | `120` | 0–3600; `0`: only when you send a message or press the key. |
| `backgroundKey` | `ctrl+b` | `ctrl+b`, `alt+b`, `off`. Only while a command or wait holds the agent. |
| `clearAfterMinutes` | `30` | 0–10080 minutes until a finished job leaves the sidebar and status line; `0`: only when you clear it. |

A malformed file is never overwritten; the defaults apply until it is fixed.

## Pi sessions

Give a session a name, and let your open Pi sessions talk to each other.

| Command | Does |
|---|---|
| `/rename <name>` | Renames this session (without a name, asks for one). The same name as Pi's `/name`; it shows in the sidebar's WORKSPACE panel and in `/resume`. |
| `/tell <session> <message>` | Sends your message to another open session, by name (Tab completes it) or ID. It steers that agent as if you had typed it there, or wakes it when idle. |
| `/sessions` | Lists the open sessions; pick one to write to it. |

A session without a name is called after its folder plus four characters of its ID, such as `api-4f2c`.

The agent has one tool, `sessions` (about 130 tokens per request): `list`, `send` (`to`, `message`) and
`rename`. So "ask the session called web which port it uses" works. The message wakes the other agent
when its turn ends, and an answer arrives the same way.

- **Who can be reached:** interactive and RPC sessions of your user on this machine, on Pi and Pi-Bolt alike,
  with this package and the same agent folder. Print runs can send but not receive.
- **Safety:** an agent's message is marked as coming from a peer, not from you, and changes no rules, tools or
  approvals. Automode lets `list`, `rename` and messages to a session with automode on pass; for any other
  session it asks you first. An agent can send 20 messages before you have to say something again.
- **Off switch:** hub, Sessions tab, **Messages from other sessions** (`receive` in `sessions.json`). The same
  tab renames the session.

Messages are files under `~/.pi/agent/pi-ano/sessions/`, readable only by you and deleted when read.
Sub-agents write to their own agent; it can pass a message on.

## Configuration

`~/.pi/agent/pi-ano/session-defaults.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`):

```json
{ "env": { "SOME_EXTENSION_FLAG": "0" } }
```

Values must be strings.

## How it connects

`queue-status` needs a queue extension that emits `queue-steer:state` on Pi's event bus; it does
nothing without one. `background` works alone; with pi-ano-ui it adds the status-line button and the
JOBS panel, and with the settings hub (in pi-ano-ui) the Jobs tab rows. All of it goes over Pi's event
bus. Memory opens its review dialog through pi-ano-ui's dialog host, so this package depends on it. All three extensions use `@anorebel/pi-ano-shared` for config paths.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#other-packages).

MIT License

## Pringled helpers

<!-- Was @anorebel/pi-ano-pringled until 0.18. -->

Feedback and helper commands for Pi Coding Agent. `/feedback` opens your local Git changes in a
browser review (difit, through pi-feedback, an optional ~195 MB add-on) and sends your comments
back to the agent. The helpers
(`/recap`, `/heads-up`, `/next`) each make one extra request to the current model for a short
recap, a warning about something you might have missed, or a suggested next prompt. Helpers are
manual by default and can be switched to automatic for the session.

### Browser review add-on

The browser review needs pi-feedback's difit, which is not installed with pi-ano-misc: it is about
195 MB (mermaid, react, express…), roughly nine tenths of a full pi-ano install. The first
`/feedback` without it says so and offers to install it right there; or install it any time:

```bash
pi-ano feedback install      # or: bunx @anorebel/pi-ano feedback install
pi-ano feedback status
pi-ano feedback remove
```

The Helpers tab of `/settings-hub` has the same: **Browser review (/feedback)** shows where it is
installed and its size, with **Install (~195 MB)** and **Remove**. Each takes effect without a
reload. It goes into `~/.pi/agent/pi-ano/vendor/feedback` with `npm install --omit=dev
--legacy-peer-deps --ignore-scripts pi-feedback@^0.1` (npm must be on `PATH`) and is never loaded as
a Pi extension, so there is no second `/feedback`. A pi-feedback installed next to this package, as in a
checkout, is used first.

### What it adds

| Command | Use |
|---|---|
| `/feedback [base]` | Reviews the working tree in the browser, against `base` or, by default, the remote's default branch (else `main`/`master`). Uses a temporary Git index, so your real index is untouched. Offers to install the [browser review add-on](#browser-review-add-on) when it is missing. Asks for a repository directory when the session is not in one. Click **Send to Pi** in the page, or run `/feedback` again, to send the comments as a follow-up message. Local sessions only. |
| `/recap` | At most 40 words: what was done and what is next. |
| `/heads-up` | One important tradeoff, assumption or unchecked result from the last task, or nothing. |
| `/next` | Suggests your next message. While the composer is empty, `Tab` or `→` (or `/next accept`) puts it there without sending it; typing hides it, `Esc` dismisses it. |
| `/helpers` | Shows each helper's mode. `/helpers <recap\|heads-up\|next> <on\|off>` makes it automatic for this session; the choice resets on reload. |

Automatic helpers run after the agent finishes a turn you started: `next` every time, `heads-up`
after 3 or more tool calls, `recap` 3 minutes after a reply once the branch has 3 user messages.
Results appear as widgets above the composer and clear on your next input. Helpers need an idle
terminal with no open approval or dialog.

No config file of its own. To have Pi act on automatic heads-up notes itself, for example during a
long run you're not watching, set pi-heads-up's key in Pi's `settings.json`; Pi's answer to a note
gets no second look:

```json
{ "headsUp": { "send": true } }
```

### How it connects

- Registers a settings owner (`pi-ano:settings-owner:register:v1`) each session, so
  the settings hub in [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#settings-hub)
  shows a Helpers tab whose toggles flip the same session-only flags as `/helpers`, plus the
  browser review add-on's status, Install and Remove.
- Stays quiet while another dialog holds a `local-permissions:ui-lease` (diff-review,
  prompt-stash, the settings hub) and takes one itself while asking for a directory.
- `/feedback` runs difit from pi-feedback (installed next to this package, or the add-on folder above), and serves
  it through a small loopback proxy that adds the **Send to Pi** button.

Prompts follow Pringled's MIT-licensed helpers; the review protocol follows pi-feedback (MIT).

Part of [pi-ano](https://github.com/AnoRebel/pi-ano). MIT License

## Memory

<!-- Was @anorebel/pi-ano-memory until 0.18. -->

Reviewable memory for Pi Coding Agent. While you work it captures observations (your prompts and
which tools ran on which files). When the session goes quiet, a consolidation pass turns them into
provisional candidates. Nothing becomes permanent until you promote it. A TypeScript port of
[pi-sleep-agent](https://github.com/aydinnyunus/sleep) by Yunus Aydin (MIT); see
[licenses/memory-UPSTREAM.md](licenses/memory-UPSTREAM.md) for what was ported and what was not.

**Off by default.** Installing it changes nothing: no capture, no injected text, no model calls,
zero tokens. Turn it on in `/settings-hub` → **Memory**, or set `"enabled": true` in
`<agent dir>/pi-ano/memory.json`.

**Part of this package, off by default**: installing pi-ano-misc changes nothing here until you
turn memory on.

### Tiers

| Tier | What | Written by |
|---|---|---|
| T0 captured | Your prompts (`source=user`, kind `preference`) and tool events (`session touched src/a.ts via edit (ok)`, `session ran bash (failed)`, `source=agent`) | The extension, in-process; no processes spawned |
| T1 provisional | Candidates proposed by consolidation or `mine` | The engine's proposals, after every gate |
| T2 approved | Memory you promoted | Only `/sleep promote` |

Safety, as upstream: secrets are redacted before any tier; text shaped like prompt injection,
exfiltration, data egress, destructive commands or "according to the file…" is quarantined;
directive-shaped text ("always…", "never…") is accepted only from you; prompts a program wrote
(delegate briefs, "then reply DONE" probes, sessions spawned by a host) lose your provenance;
model output is always `agent`/`observed` whatever it claims; a refusal is a recorded verdict and
a paraphrase of a refused idea is refused again. A **preference** the agent inferred can only be
promoted with `--confirmed-by-user` (or `c` in the review list), which records you as its source.

Memory is scoped to the project (git root, else the working directory). `/sleep promote <id> --global`
files an approved record for every project.

### Commands

| Command | Use |
|---|---|
| `/sleep` or `/sleep status` | Counts per tier, last sleep and last skipped attempt, recent approved/provisional/refused/quarantined |
| `/sleep review` | Review list (TUI): `p` promote, `c` promote as confirmed by you, `r` refuse (asks why), `k` keep, Enter shows the full record. Text list in other modes |
| `/sleep now [--dry-run]` | Consolidate now in the background, past the gates; `--dry-run` only reports what the gates say |
| `/sleep show <id>` | Every field, both clocks, the supersede chain, how it is shown to the model |
| `/sleep promote <id> [--confirmed-by-user] [--global] [--dry-run]` | T1 → T2 |
| `/sleep refuse <id> [reason]` | Record that a candidate is wrong |
| `/sleep demote <id> [note]` | Retract approved memory (kept on record) and re-open the candidate as refused |
| `/sleep keep <id> [weeks]` | Park a candidate (default 8 weeks): the queue findings stop naming it |
| `/sleep supersede <old> <new>` | `<old>` stops being valid now, `<new>` starts |
| `/sleep doctor [--stale <value>]` | Read-only findings (below); `--stale` lists approved records still holding a changed value |
| `/sleep mine [--dry-run]` | Instructions you typed in two or more sessions of a project become provisional preferences, without a model call |
| `/sleep inject [preview] [query] [--full]` | Shows the block that would be injected here |
| `/sleep prune [session]` | Archive captured records (all, or one session) |
| `/sleep forget <id>` | Delete a candidate, an approved record or a quarantined entry for good |
| `/sleep capture [--kind k] <text>` | Capture a note in your own words |

### Consolidation

A pass reads the newest 120 captures per project, plus the project's existing candidates (so it
does not restate them), and asks the engine for `{"proposals": [...]}`. Upstream's
`===PROPOSAL===` block format is accepted too. Every proposal then goes through the gates above.
What the pass read is archived; captures it could not read stay when they are preferences,
procedures or warnings. A failed or unparseable answer consumes nothing.

**Engine** (settings → Memory → Engine):

- **Current model**: Pi's active model, one request per project with captures.
- **Specific model**: a `provider/id` from the Model row.
- **Command**: an external CLI. The prompt goes on **stdin**; stdout must be JSON or text that
  contains it. Presets: `claude -p --model haiku`, `codex exec -`, `opencode run`, `pi -p`; or edit
  the Command row. The template is split into arguments without a shell (quotes group words; there
  are no pipes, variables or redirections), runs in the project root with `PI_ANO_MEMORY_CHILD=1`
  (a child Pi with this package stays off), and is stopped after the timeout (default 180 s).

**When** (a list; none selected means manual only): after each run (upstream's wake), after N idle
minutes, at session end (Pi tears extensions down on exit, so the pass runs at the next start), and
the first session start after N hours (replacing upstream's nightly cron). Automatic passes run only
in interactive sessions, in the background, one at a time across sessions (a lock), and stop when
the session shuts down. Each one goes through the gates: at least **min records** captures (3),
and **min interval** hours since the last pass (6), unless doctor findings add up to the **urgency**
bar (2). A skipped attempt is recorded and shown by `/sleep status`.

### Injection and token cost

With memory on, `before_agent_start` appends one block to the system prompt: approved memory
first, then (if **Include provisional** is on) provisional candidates marked unverified, with hosts,
URLs, paths and ports masked. Each line is the record's opening claim plus a pointer
(`[+412 chars: /sleep show c1a2b3c4]`), ranked by overlap with your prompt, newest first on ties,
and packed into the **injection budget** (default 3,000 characters, about 750–850 tokens; the frame
is about 450 characters). The block is built once per session, from the first prompt, and stays
byte-identical on every turn until the store or the Memory settings change, so the provider's
prompt cache keeps hitting. No tool is registered and no skill is listed.

Consolidation costs one engine request per project with captures, with up to 120 short capture
lines and 60 candidate summaries (typically 2–6k input tokens) and up to 4,000 output tokens.

### Doctor findings

Report only; nothing is dropped. `near-duplicate-candidates`, `contradicting-candidates` (names the
older claim by `event_at`, else `ts`, and the `supersede` command to run), `stale-candidate-unrediscovered`,
`unused-candidate-never-served`, `served-ignored`, `buffer-exceeds-consolidation-window`,
`candidate-duplicates-memory`, `broken-supersede-link`, `quarantine-awaiting-review`,
`stale-value-in-memory`. Quiet periods are per kind (stale / unused weeks): fact 4/8, preference
13/26, procedure 8/12, warning 52/52.

### Storage

`<agent dir>/pi-ano/memory/` (`PI_CODING_AGENT_DIR` moves it): `store.json` (candidates, approved
memory, sleep state; written atomically under a lock file shared by every session), `buffer/<session>.jsonl`,
`archive/buffer/`, `quarantine.jsonl`. Settings live in `<agent dir>/pi-ano/memory.json`.

### Coexistence

Works next to pi-memory: different storage, no tools, no shared names. It registers `/sleep`, so
uninstall pi-sleep-agent first if you used it. On Pi-Bolt (Pi 1.7 API) everything works the same;
injection needs `before_agent_start`'s `systemPrompt` and is skipped on a host without it.

### Settings

Memory tab: Enabled, Scope, Include provisional, Injection budget, Engine, Model, Command preset,
Command, Command timeout, When to consolidate, Idle minutes, Startup after, Min records, Min
interval, Doctor urgency; counts (captured, provisional, approved, refused, quarantined, last
sleep); actions Sleep now, Run doctor, Mine preferences, and Review candidates (prepares
`/sleep review`). Every row applies at once; none needs a reload.

### License

MIT. Ported from pi-sleep-agent, MIT, Copyright (c) 2026 Yunus Aydin; both notices are in
[licenses/memory-LICENSE](licenses/memory-LICENSE) and the repository's LICENSE.
