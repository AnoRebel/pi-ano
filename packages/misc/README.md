# @anorebel/pi-ano-misc

Small extensions for [pi-ano](https://github.com/AnoRebel/pi-ano). `background` runs shell jobs
that keep going after the turn, and after Pi quits, and tells the agent when they end. `queue-status`
shows a message queue's state as a status key. `session-defaults` sets environment variables from a
file before the session starts, so you can give other extensions a baseline without editing your
shell.

## Install

```bash
pi install npm:@anorebel/pi-ano-misc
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
| `wait` | `id?`, `timeout?` | Blocks until the job ends (all of this session's running jobs without `id`), up to `timeout` seconds (default 60, at most 600). |
| `kill` | `id` | Stops the job's whole process group: SIGTERM, then SIGKILL after 3 s. |

Commands run in Bash (`/bin/sh` when there is no Bash), in their own process group and session, with
stdin closed and stdout and stderr in one log.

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

### Settings

The hub's **Jobs** tab lists the project's jobs (running ones can be stopped) and these settings, saved
to `~/.pi/agent/pi-ano/jobs.json`:

```json
{ "persist": true, "logCapMb": 10, "retentionDays": 7, "footer": "all", "shortcut": "shift+down" }
```

| Key | Default | Values |
|---|---|---|
| `persist` | `true` | Jobs keep running after Pi quits. |
| `logCapMb` | `10` | 1–1024. |
| `retentionDays` | `7` | 1–365. |
| `footer` | `all` | `all` (running and unseen finished), `running`, `off`. Display only. |
| `shortcut` | `shift+down` | `shift+down`, `ctrl+alt+b`, `off` (`/jobs` still works). Applies after `/reload`. Shift+↓ opens the dock only when the input is empty: with text in it, pi-ano-ui uses Shift+↓ to extend a text selection, so the dock does not open. Pick `ctrl+alt+b` to open the dock from anywhere. |

A malformed file is never overwritten; the defaults apply until it is fixed.

## Configuration

`~/.pi/agent/pi-ano/session-defaults.json` (`PI_CODING_AGENT_DIR` replaces `~/.pi/agent`):

```json
{ "env": { "SOME_EXTENSION_FLAG": "0" } }
```

Values must be strings.

## How it connects

`queue-status` needs a queue extension that emits `queue-steer:state` on Pi's event bus; it does
nothing without one. `background` works alone; with pi-ano-ui it adds the status-line button and the
JOBS panel, and with pi-ano-settings the Jobs tab rows. All of it goes over Pi's event bus, so none of
these packages depends on another. All three extensions use `@anorebel/pi-ano-shared` for config paths.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#other-packages).

MIT License
