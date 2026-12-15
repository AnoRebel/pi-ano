# @anorebel/pi-ano-automode

A permission gate for Pi Coding Agent. Every tool call is checked before it runs: deny rules,
protected paths, allow rules, an optional classifier, then a human approval dialog. Decisions are
written to a bounded audit log. Subagent sessions forward their calls to the owning session over
a local relay, so one human approves everything. The gate is off on a fresh install.

![shift+tab cycling automode to Allow all, with its confirmation beside the sidebar](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/automode.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-automode
```

Then `/automode on`, or press `shift+tab`.

As a library (gate, rules, classifier adapter, audit, legacy migration):
`npm install @anorebel/pi-ano-automode` or `jsr:@anorebel/pi-ano-automode`, with subpaths `./migrate` and `./launcher`.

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
  [`@anorebel/pi-ano-ask`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ask#readme)'s form; child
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
- Registers the Automode tab with [`@anorebel/pi-ano-settings`](https://github.com/AnoRebel/pi-ano/tree/main/packages/settings#readme).
- pi-powerline-footer can show the `permissions` status key.
- [`@anorebel/pi-ano`](https://github.com/AnoRebel/pi-ano/tree/main/packages/pi-ano#readme)'s `migrate` uses
  `migrateLegacyPermissions` to convert an old `permissions/config.json`.

**This is not a sandbox.** Decision order, the Ask risky allowances, protected locations and the
classifier are described in [docs/automode.md](https://github.com/AnoRebel/pi-ano/blob/main/docs/automode.md).

Parts are adapted from pi-automode (MIT, Gagan Devagiri); see [UPSTREAM.md](UPSTREAM.md).

MIT License
