# @anorebel/pi-ano-automode

A permission gate for Pi Coding Agent. Every tool call is checked before it runs: deny rules,
protected paths, allow rules, an optional classifier, then a human approval dialog. Decisions are
written to a bounded audit log. Subagent sessions forward their calls to the owning session over
a local relay, so one human approves everything. The gate is off on a fresh install. The package also holds the
`ask_user` tool, which lets the model ask you questions.

![shift+tab cycling automode to Allow all, with its confirmation beside the sidebar](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/automode.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-automode
```

Then `/automode on`, or press `shift+tab`.

As a library (gate, rules, classifier adapter, audit, legacy migration):
`npm install @anorebel/pi-ano-automode` or `jsr:@anorebel/pi-ano-automode`, with subpaths `./migrate` and `./launcher`.

Since 0.18 this package also holds what was `@anorebel/pi-ano-ask`: the `ask_user` tool. Its
commands, settings and config file (`ask.json`) are unchanged.

### Extensions in this package

| Extension | File | Adds |
|---|---|---|
| Ask | `dist/ask/index.js` | The `ask_user` tool; see [Ask the user](#ask-the-user-ask_user) |
| Automode | `dist/index.js` | The permission gate described below |

### Turning one extension off

Each extension can be switched off on its own, with `pi config` or a filter on the package's
entry in `settings.json` (paths are relative to the package):

```json
{ "source": "npm:@anorebel/pi-ano-automode", "extensions": ["-dist/ask/index.js"] }
```

`pi-ano migrate` writes this filter for you while the legacy permissions extension, which has its
own ask tool, is still active.

## What it adds

| Kind | Name | Use |
|---|---|---|
| Shortcut | `shift+tab` | Cycles Strict → Ask risky → Allow all (session, asks to confirm) → Strict. Turns a disabled gate on. |
| Command | `/automode` | Prints the mode, rule count and classifier. `/automode on\|off`, `/automode allow-all` (this session), `/automode revoke-session` (drops session grants), `/automode rules` (editor; `rules add\|remove` by text, confirmed), `/automode logs` (decisions, newest first; `logs clear`). |
| CLI | `pi-ano-automode` | Verified launcher: starts Pi with only the gate and the tools it reads, and exits instead of running unguarded if the gate fails to load. `--check` verifies without a TUI or model call. |
| Hook | `tool_call` | Allows or blocks each call, and pins the approved arguments so a later extension can't change them. |
| Dialog | approval | Allow once, Deny, Remember (identical calls, this session), Allow all for this session, Other (deny with a note for the model), View full request. Remember and Allow all ask for confirmation. |
| Status | `permissions` key | `Strict`, `Ask risky` or `Allow all (session)` while the gate is on. |
| Settings tab | Automode | Gate on/off, mode (Strict, Ask risky, Allow all for the session), classifier model and threshold apply at once; turning the gate off, Allow all, a classifier or a lower threshold asks first, as `/automode` does. Rules and the log open `/automode rules` and `/automode logs`; protected paths are read-only. All read-only while the config is invalid. |

**`shift+tab` is reserved by Pi** for its thinking-level cycle, and Pi skips extension shortcuts
on that key. Move thinking-level cycling elsewhere in `~/.pi/agent/keybindings.json` so automode
gets it:

```json
{ "app.thinking.cycle": "alt+shift+a" }
```

Modes: **Strict** asks for every unresolved call. **Ask risky** (default) runs verified read-only
commands, reads and workspace edits without asking. **Allow all (session)** runs unresolved calls
until the session ends; deny rules, built-in blocks and protected paths still block, commands
that might reach a deny rule after expansion still ask, and it is never saved. MCP and extension
tools always ask outside Allow all.

A few calls pass without a dialog in Ask risky, also where no one can answer (print mode, an
editor without prompts), because they change nothing:

- reading a skill's `SKILL.md` (the file Pi lists for the agent, wherever it is installed, after
  symlinks; never a hard link);
- reading a pi-ano sub-agent's `report.md` in `~/.pi/agent/pi-ano/subagents/`, which the agent
  reads after every run (the rest of the Pi agent directory still asks);
- the `subagent` tool's `list`, `status`, `wait` and `stop`; `run`, `chain` and `council` when every
  task turns out read-only in Pi; `reply`, `steer` and `followUp` to a live run; and `resume` of a
  read-only one. pi-ano-subagents answers what a call would really start, so built-in agents, your
  own templates and `subagents.json` profiles all count by their actual mode. Such a sub-agent has
  no bash, write or edit tools, and its own calls come back through this gate. Edit tasks, agents
  that load extra extensions and ACP agents (they read under their own rules) still ask, and so do
  workflows, missions and schedules;
- what a sub-agent uses to talk: `contact_agent`, `message` and `board` (text only, so in Strict
  too), its read-only Git `diff`, and `remember` for agents with `memory: true`. Only pi-ano's own
  tools pass; another extension's tool with one of these names asks;
- the `sessions` tool of pi-ano-misc: `list`, `rename`, and `send` to another of your open Pi sessions
  that has automode on. A session with automode off or on Allow all could act on the message without
  asking, so sending to one asks you first. Strict asks for every call.

Sub-agents load this gate also where no one can answer (print mode): what would ask is then refused.

A file path where `..` follows a symbolic link and could name two different files is refused, since
Pi and Pi-Bolt resolve it differently; the agent is told to use the direct path.

Shell commands are parsed (`;`, `&&`, pipes, `$(…)`, backticks, quoting, `sudo`/`env`/`bash -c`
wrappers), so deny rules match every program a command starts.

## In an editor (ACP)

Run through [pi-acp](https://github.com/svkozak/pi-acp) (Zed and other ACP clients), Pi has no
terminal UI. Automode then asks through Pi's plain choice dialog, which pi-acp shows as the editor's
permission prompt: Allow once, Deny, Remember permission… or Allow all for this session…. Dismissing
the prompt denies the call. Before, every call that needed you was denied there.

## Configuration

`~/.pi/agent/pi-ano/automode.json`:

```json
{
  "version": 1,
  "enabled": true,
  "mode": "ask-risk",
  "rules": [
    { "kind": "allow", "match": "command", "pattern": "git status" },
    { "kind": "deny", "match": "command", "pattern": "rm -rf *" },
    { "kind": "allow", "match": "path", "pattern": "src/**" }
  ],
  "classifierModel": "provider/model",
  "threshold": 0.65,
  "protectedExtra": []
}
```

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Gate on or off. |
| `mode` | `"ask-risk"` | `strict` or `ask-risk`. |
| `rules` | `[]` | `allow`/`deny` globs over a `command` or a `path`. |
| `classifierModel` | unset | `provider/model` that may allow a call it rates `safe`; it sees the tool name, command or path and the gate's own evidence, never file contents, and secret-looking calls are never sent. |
| `threshold` | `0.65` | Minimum classifier confidence, 0–1. |
| `protectedExtra` | `[]` | Extra paths to protect. |

Remembered permissions last for the session only; add an allow rule to keep one. An old
`rememberScope` key, a stored `session-allow` mode and allow rules containing shell syntax load
with a warning.

While the file is invalid the gate runs strict with no rules, never overwrites it, and refuses
`on`, `off` and `allow-all`. Audit log: `~/.pi/agent/pi-ano/logs/automode.jsonl`.

## How it connects

- Opens its approval dialog through [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme)
  (placement `permissions` in `dialogs.json`).
- Answers `ask_user_question` calls relayed from subagents with
  the [ask](#ask-the-user-ask_user) form; child
  sessions get a forwarding `ask_user_question` tool.
- Registers its child carrier in pi-subagents' global registry
  (`Symbol.for("pi-subagents.required-child-extensions.v1")`), with no import of pi-subagents.
- Takes part in the shared dialog coordination: answers `local-permissions:prompt-state` and emits
  `local-permissions:human-wait:v1` while an approval or question waits on you, and holds an approval
  back until another dialog's `local-permissions:ui-lease` is released.
- Answers pi-mcp-adapter's approval broker (`pi-mcp-adapter:tool-approval-request`) so an MCP call
  you just approved in automode's dialog is not asked again by the adapter. It answers "allow once"
  only for that exact call (tool and arguments), once, within two minutes. Calls automode allowed
  without asking you (rules, remembered calls, Allow all), MCP UI windows, other extensions' scripts
  and anything that doesn't match are left to the adapter's own approvals and `approveTools`.
- Registers the Automode tab with the settings hub in [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#settings-hub).
- pi-powerline-footer can show the `permissions` status key.
- [`@anorebel/pi-ano`](https://github.com/AnoRebel/pi-ano/tree/main/packages/pi-ano#readme)'s `migrate` uses
  `migrateLegacyPermissions` to convert an old `permissions/config.json`.

**This is not a sandbox.** Decision order, the Ask risky allowances, protected locations and the
classifier are described in [docs/automode.md](https://github.com/AnoRebel/pi-ano/blob/main/docs/automode.md).

Parts are adapted from pi-automode (MIT, Gagan Devagiri); see [UPSTREAM.md](UPSTREAM.md).

MIT License

## Ask the user (`ask_user`)

<!-- Was @anorebel/pi-ano-ask until 0.18. -->

Lets the model ask you questions. `ask_user` takes `single`, `multi` and `text` questions, can
ask in the background and can time out to a fallback. The form opens inline above the composer
through the pi-ano dialog host, with options, a custom answer and notes. Pending and answered
questions are journalled in the session, so they survive `/reload` and resume.

![Ask settings tab](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/ask.png)

Remove `pi-ask-user` or `rpiv-ask-user-question` first: only one ask provider may be active, and
duplicate tool registrations are reported at `session_start`. To keep the gate but use another ask
tool, filter this extension out (see [Turning one extension off](#turning-one-extension-off)).

### What it adds

| Kind | Name | Use |
|---|---|---|
| Tool | `ask_user` | Questions of type `single`, `multi` or `text`. `background: true` returns `queued` at once and delivers the answer later as a message; `timeoutSeconds` applies each question's `fallback` on expiry (status `expired`). ~250 tokens per request. |
| Tool | `ask_user_question` | The rpiv-ask-user-question contract (name, schema, limits, envelope, error codes). Opt-in with `legacyTool: true`; ~200 tokens per request. |
| Command | `/answer` | Turns the last assistant message's prose questions into a form (one side call to the chat model). |
| Command | `/ask-panel` | Opens the first waiting question. |
| Command | `/ask-settings` | Prints placement, legacy tool and notification settings. |
| Settings tab | Ask | Placement (saved to `dialogs.json`), legacy tool and notify (saved to `ask.json`) apply when chosen. The legacy tool is switched on or off at once (it is always registered, so it appears in the Tools tab even when off); on a Pi without tool switching it applies after `/reload` instead (marked `↻`; Ctrl+R in the hub reloads). Background and timeout are per call (read-only). |

Keys in a form: `t` switches single/multi select, `Ctrl+L` answers later, Pi's paste key pastes
files, images or text, `n` adds a note, `s` skips, `c` cancels with a reason.

### In an editor (ACP)

Under [pi-acp](https://github.com/svkozak/pi-acp) there is no terminal UI, so questions arrive as the
editor's choice prompts: one per single-choice question, and for multi-choice one prompt per pick
until you choose ✓ Done. pi-acp can't show text input yet, so free-text questions come back
unanswered. Before, both tools failed there with `no_custom_ui`.

### Configuration

`~/.pi/agent/pi-ano/ask.json` (applies on `/reload`):

```json
{ "legacyTool": false, "notify": "bell" }
```

`notify` is `bell`, `osc9`, `osc777` or `off`. `ask_user_question` is not registered while the
legacy local permissions extension (`~/.pi/agent/extensions/permissions/index.ts`) exists, because
that extension provides it. `pi-ano migrate` turns `legacyTool` on for users of
`rpiv-ask-user-question` or that extension.

Form placement comes from `~/.pi/agent/pi-ano/dialogs.json`:

```json
{ "default": "inline", "perDialog": { "ask": "inline" } }
```

Placements are `inline`, `centered` or `auto`.

### How it connects

- Opens its form through [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#readme)'s
  dialog host, marked as a question wait.
- Registers the Ask tab with the settings hub in [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#settings-hub)
  when the hub is loaded.
- [`@anorebel/pi-ano-automode`](https://github.com/AnoRebel/pi-ano/tree/main/packages/automode#readme) imports its
  legacy executor to answer `ask_user_question` calls relayed from subagents.

Full details: [docs/ask.md](https://github.com/AnoRebel/pi-ano/blob/main/docs/ask.md). Journal,
delivery, `/answer` and paste are adapted from
[pi-ask](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-ask) (MIT, Gagan Devagiri).

MIT License
