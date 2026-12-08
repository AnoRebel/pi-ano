# Automode

Every tool call is checked before it runs. The gate is off on a fresh install; enable it with
`/automode on`.

## Decision order

1. **Deny rules** block, even when an allow rule also matches.
2. **Protected locations** block writes and ask for sensitive reads.
3. **Allow rules** run the call.
4. **Classifier**, when configured, may allow a `safe` verdict at or above the threshold.
5. **Human dialog** decides everything else.

An unparseable rule refuses evaluation instead of being ignored, and any error blocks or asks —
never silently allows.

## Modes and `shift+tab`

- **Strict**: every unresolved call opens the dialog.
- **Ask risky** (default): read-only commands (`ls`, `cat`, `head`, `wc`, …, and
  `git status|diff|log|show|blame` with output-only flags, inside a real repository) and edits
  inside the workspace run without asking. Every operand must stay inside the workspace (no `..`,
  no secret files). Anything with shell syntax (`;`, `|`, redirects, `$(…)`, quotes, globs, `~`),
  `rg` (it can run helper programs), package scripts and tests still ask: the agent can edit files
  freely here, so running them would be arbitrary code. A subagent working outside this workspace
  gets no routine allowances.
- **Allow all (session)**: unresolved calls run until the session ends; deny rules and protected
  paths still block. Never stored: a restart falls back to Ask risky. It also covers tools whose
  target pi-ano cannot see (MCP and third-party tools), so their paths are not checked.

`shift+tab` cycles Strict → Ask risky → Allow all (asks to confirm) → Strict, and turns a
disabled gate on. Pi binds `shift+tab` to its thinking-level cycle and skips extension shortcuts
on that key, so move thinking-level cycling to another key in `~/.pi/agent/keybindings.json`:

```json
{ "app.thinking.cycle": "alt+shift+a" }
```

## Rules

```json
{
  "rules": [
    { "kind": "allow", "match": "command", "pattern": "git status" },
    { "kind": "deny", "match": "command", "pattern": "rm -rf *" },
    { "kind": "allow", "match": "path", "pattern": "src/**" }
  ]
}
```

Patterns are globs (`*`, `?`) matched against the full command or the path relative to the
workspace. A path pattern may be absolute. An invalid pattern is reported when the config loads.

- An **allow** command rule matches only a plain command (no shell syntax) and is trusted as
  written: it skips the workspace and secret-file checks, so keep allow patterns narrow.
- A **deny** command rule is tested against every chained or grouped sub-command, with
  `sudo`/`env`/`command`, quotes and escapes removed. It is best-effort against a determined shell;
  protected paths are the hard line.
- Remembered permissions cover identical calls only (for writes and edits, the same content)
  and last until the session ends. To keep a permission, add an allow rule. The old
  `rememberScope` option is ignored with a warning and dropped the next time the file is saved.
- While the config file is invalid the gate runs strict with no rules, never overwrites the file,
  and refuses `on`/`off`/`allow-all` until it is fixed.

## Protected locations

Writes are refused regardless of rules, classifier or approval: the Pi agent directory,
project `.pi` configuration, Git metadata, CI configuration, the installed toolkit, and secret
files (`.env*`, `id_rsa`, `id_ed25519`, `*.pem`, `*.key`, `auth.json`, `credentials.json`).
Reading the agent directory or a secret file asks the human.

**This is not a sandbox.** An approved command runs with your user permissions; protected
paths cannot be overridden; a model can never approve another model.

## Classifier

Optional. It receives only the tool name, command and path — never file contents, edits, rules
or the conversation. Only `safe` at or above `threshold` skips the dialog; `unsafe`, `uncertain`,
a missing classifier, an invalid confidence or an error all ask.

```json
{ "classifierModel": "provider/model", "threshold": 0.65 }
```

## Working with other dialogs

While an approval or a relayed question waits on you, automode answers
`local-permissions:prompt-state` with `active: true` and emits `local-permissions:human-wait:v1`
(`{ version: 1, sessionId, waitId, kind: "permission" | "question", active }`) when it starts and
stops waiting, so the Git diff, the stash, pringled and the settings hub hold off or close. If
another dialog holds a `local-permissions:ui-lease`, the approval is shown once that lease is
released; a session ending meanwhile denies the call.

## State and audit

- Config: `~/.pi/agent/pi-ano/automode.json`.
- Audit: bounded JSONL at `~/.pi/agent/pi-ano/logs/automode.jsonl`, oldest entries rotated out.
- Status: the `permissions` key shows `Strict`, `Ask risky` or `Allow all (session)`; the
  powerline `guard` item keeps working. Showing the badge never changes policy.
- Non-interactive runs deny unresolved calls instead of waiting for a human.

## Migration

Automode exports `migrateLegacyPermissions`, which converts a previous `permissions` config:
allow/deny rules that map to a command or path are imported, `ask` rules and non-applicable rules
are reported as dropped, `mode` becomes `strict` or `ask-risk`, and the remember scope is not
carried over (remembered permissions are session-only). `pi-ano migrate` runs it when `automode.json` does not exist yet (see
[migration](migration.md)); the old file is left untouched.
