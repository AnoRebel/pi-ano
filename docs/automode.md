# Automode

Every tool call is checked before it runs. The gate is off on a fresh install; enable it with
`/automode on`.

## Decision order

1. **Deny rules** block, even when an allow rule also matches.
2. **Built-in blocks** stop catastrophic commands (below), whatever the mode or approval.
3. A command the gate **can't check against the deny rules** needs a human (below).
4. **Protected locations** block writes and ask for sensitive reads.
5. **Allow rules** run the call.
6. **Ask risky allowances**, then the **classifier** when configured, may run it.
7. **Human dialog** decides everything else.

An unparseable rule refuses evaluation instead of being ignored, and any error blocks or asks —
never silently allows.

## Modes and `shift+tab`

- **Strict**: every unresolved call opens the dialog.
- **Ask risky** (default): runs without asking
  - verified read-only commands (below),
  - `read`, `ls` and `find` inside the workspace (no `..`, not a secret, not hard-linked),
  - edits and writes inside the workspace (not hard-linked; protected paths are denied earlier).

  Package scripts, tests, interpreters, `rg`/`grep`, `find -exec` and anything composed still ask:
  the agent can edit files freely here, so running them would be arbitrary code. A subagent
  working outside this workspace gets no routine allowances.
- **Allow all (session)**: unresolved calls run until the session ends; deny rules, built-in
  blocks, protected paths and calls only a human may settle still stop. Never stored: a restart
  falls back to Ask risky.

`shift+tab` cycles Strict → Ask risky → Allow all (asks to confirm) → Strict, and turns a
disabled gate on. Pi binds `shift+tab` to its thinking-level cycle and skips extension shortcuts
on that key, so move thinking-level cycling to another key in `~/.pi/agent/keybindings.json`:

```json
{ "app.thinking.cycle": "alt+shift+a" }
```

The Automode tab of `/settings-hub` changes the same state: the gate, the mode, the classifier
model (picked from the signed-in models) and its threshold, each saved at once. Turning the gate
off, Allow all, a classifier and a lower threshold ask first, with the same text the shortcut
uses for Allow all; Undo goes through the same check. Rules and the log open `/automode rules`
and `/automode logs`. Protected paths are never relaxed there. While the config file is invalid
the tab is read-only and the file is not overwritten.

## MCP and extension tools

The gate reads the command or target of Pi's own tools (`bash`, `powershell`, `read`, `write`,
`edit`, `grep`, `find`, `ls`, `ast_grep_*`). Any other tool — MCP tools, `codemode`, tools added by
extensions — is opaque to it. Such a call is never run by a rule, an Ask risky allowance or the
classifier: in Strict and Ask risky it always opens the dialog (where it is labelled "not checked
by automode"), and only **Allow all** or a remembered identical call runs it without asking.
pi-automode blocks these tools outright; pi-ano asks instead so they stay usable. The one exception is
`ask_user` and `ask_user_question`: they only put a question to you, so they run without a dialog
first (asking permission to ask you something is just a second question). Calls a tool
makes to other tools (codemode scripts) go through the gate like any other call.

pi-mcp-adapter has its own approval step (`approveTools`), so an MCP call could be asked about
twice: once here and once by the adapter. Automode answers the adapter's approval broker
(`pi-mcp-adapter:tool-approval-request`) with "allow once" only when a person approved that exact
call in automode's dialog moments before. The match is the kind of call and its arguments,
normalized the way the adapter does (a missing or empty value becomes `{}`, a JSON string its
object; key order is ignored). A direct MCP tool must have exactly the approved Pi tool name. A call
through the `mcp` proxy must name the server-prefixed tool, or the tool together with its server;
a bare tool name without a server never matches. Any other tool, including `mcp__…` names, is only
ever matched as a direct tool, so its arguments are never read as a call to a different tool. Each
approval answers one request, within two minutes, and is dropped when the call ends. Automode
never claims anything else: a call it allowed without asking (a rule, a remembered call, Allow
all), an MCP UI window or another extension's script, or a request that doesn't match goes to the
adapter's own approvals unchanged. A declined call is blocked before it reaches the adapter.

## Shell commands

Commands are parsed the way bash runs them: `;`, `&&`, `||`, pipes, `&`, newlines, subshells,
`{ …; }`, `if`/`for`/`while`/`case`, quotes and escapes, `$'\x72\x6d'` strings, line
continuations, `$(…)`, backticks, `<(…)`, here-documents, and the commands inside each.
Wrappers are unfolded (`sudo`, `env A=1`, `command`, `exec`, `nohup`, `nice`, `timeout`,
`xargs`, …), and so are command strings run by `bash -c`, `sh -c`, `eval`, `env -S` and
`find -exec`.

**Deny rules** are matched against the whole command and against each program it starts, as
written and with its directory dropped (`/usr/bin/rm`, `./rm`, `r''m` and `\rm` are all `rm`),
and with Unicode lookalikes and invisible characters folded. A command whose expansion could
still reach a deny rule — the program is a variable or substitution (`$CMD -rf x`), a brace or
glob (`{rm,-rf,x}`, `r*m`), arguments come from `xargs`, or a dynamic argument sits where a rule
has a wildcard — can't be checked, so it needs a human even under Allow all. So does anything
the parser can't read exactly: unterminated quotes, a `${…}` or `$((…))` hiding a command.

**Built-in blocks** (adapted from pi-automode's default blocklist) stop, with no rule needed:
recursive `rm` of `/`, `~`, `$HOME` or a system root (`/etc`, `/usr`, …) or with
`--no-preserve-root`; `mkfs*`, `mke2fs`, `mkswap`, `wipefs`; `dd of=` a block device; any
redirect onto a block device; recursive `chmod`/`chown`/`chgrp` of a system root; the
`:(){ :|:& };:` fork bomb. A selection of catastrophic spellings, not a policy.

**Read-only commands** run in Ask risky only when every fact is established: one plain command
(no composition, redirect, substitution, variable, glob, `~`, assignment or invisible
character); the program resolves through the same PATH Pi's bash uses (with `<agentDir>/bin`
first) to a realpath under a root-owned system directory (`/bin`, `/usr/bin`, `/sbin`,
`/usr/sbin`, Nix store) with the same name — a `cat` in `~/bin`, the workspace or `/usr/local`
is not cat; each option is on that program's read-only list (`sort -o`, `file -C`, `--output`
are not); every path operand stays inside the workspace and is not secret or hard-linked. The
programs: `cat ls head tail wc file stat du df pwd echo printf which whoami hostname uname
basename dirname true false`, and `git status|diff|log|show|rev-parse|ls-files|ls-tree|blame`
with output-only options inside a repository. `BASH_ENV`, `ENV`, exported shell functions, or
Pi's `shellCommandPrefix`/`shellPath` turn read-only allowances off.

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

- An **allow** command rule matches only a plain command, as written: no shell syntax, no
  invisible characters, no `sudo`/`env` prefix. It is trusted as written: it skips the workspace
  and secret-file checks, so keep allow patterns narrow.
- A **deny** command rule is matched as described under Shell commands. It is best-effort against
  a determined shell (a copied or renamed binary is a different name); protected paths and
  built-in blocks are the hard line.
- `/automode rules` opens an editor: add, flip between allow and deny, delete, save. Warned
  rules (an allow rule that starts with `*`, or one with shell syntax that can never match) need
  a confirmation. `/automode rules add <allow|deny> <command|path> <pattern>` and
  `/automode rules remove <n>` change rules by text, after you confirm; without a UI they don't.
- Remembered permissions cover identical calls only (for writes and edits, the same content)
  and last until the session ends. To keep a permission, add an allow rule.
- While the config file is invalid the gate runs strict with no rules, never overwrites the file,
  and refuses `on`/`off`/`allow-all` and rule changes until it is fixed.

## Protected locations

Writes are refused regardless of rules, classifier or approval: the Pi agent directory,
project `.pi` configuration, Git metadata, CI configuration (`.github/workflows`, `.circleci`,
`.gitlab-ci.yml`, `Jenkinsfile`), the installed toolkit, shell startup files in your home
(`.bashrc`, `.zshrc`, `.profile`, …) and system ones (`/etc/profile*`, `/etc/sudoers*`,
`/etc/cron*`, …), and secret files (`.env*` and anything under a `.env` directory, `.envrc`,
`id_rsa`, `id_ed25519`, `authorized_keys`, `*.pem`, `*.key`, `auth.json`, `credentials.json`, and
everything under `.ssh`, `.aws`, `.kube`, `.gnupg`, `.docker`). Names are compared after Unicode
and case folding. Reading the agent directory or a secret file asks the human.

**This is not a sandbox.** An approved command runs with your user permissions; protected
paths cannot be overridden; a model can never approve another model.

## Arguments are pinned

Pi hands the same `input` object to every `tool_call` handler and then to the tool, without
checking it again. Automode copies and freezes the arguments before it decides, and on allow
writes that copy back and freezes Pi's object. A handler that changed the call while the dialog
was open is undone; a later handler that tries to change it fails, and Pi blocks the call.
Extensions that rewrite tool arguments must load before automode. Arguments that can't be copied
exactly (accessors, cycles, the wrong type for a field the gate reads) are blocked.

## The approval dialog

The dialog shows who is asking, the tool and a one-line summary (`$ command`, `write path (n
bytes)`, …). Control characters, bidirectional overrides, zero-width and other invisible
characters are shown escaped (`‮`) in the title, the summary, notes and the full request,
and text with characters outside printable ASCII is marked `⚠ non-ASCII`.

## Classifier

Optional. It receives the tool name, the command or path, and evidence the gate established
itself: the programs the command starts, the resolved executable, whether it is composed, the
canonical target and whether it is inside the workspace. Never file contents, write or edit
bodies, rules, environment or conversation. Calls that look like they carry a secret (`.env`,
`token`, `password`, `Authorization`, key files, …), contain control or invisible characters,
or exceed 8000 characters are never sent: they go to the human.

The reply must be exactly `{"label", "probabilities": {"safe", "unsafe", "uncertain"},
"confidence"}` (probabilities summing to 1, the label the most likely) or the older
`{"label", "confidence"}`. Only `safe` with confidence and safe probability at or above
`threshold` skips the dialog; `unsafe`, `uncertain`, malformed output, a missing classifier and
errors all ask. Each session sends at most 100 requests and stops after three consecutive
failures. MCP and extension tools, content searches and calls only a human may settle are never
sent.

```json
{ "classifierModel": "provider/model", "threshold": 0.65 }
```

## Verified launcher

Pi skips an extension that fails to load and carries on, so with automode installed as an
ordinary extension a broken gate means an unguarded session that looks the same. The
`pi-ano-automode` command (adapted from pi-automode's launcher) closes that gap for its own
process:

```sh
pi-ano-automode           # verify the gate, then start the Pi TUI
pi-ano-automode --check   # verify and exit: no TUI, no session file, no model call
```

It starts Pi through its SDK with automode as the only executable extension (no user, project or
package extensions, no MCP, codemode, tool search or llama.cpp), exactly the tools the gate reads
(`read bash edit write grep find ls`), and project settings untrusted. It checks that the gate
loaded and hooked tool calls before the TUI starts, that it reported healthy at session start,
and again after every `/new`, `/resume`, `/fork` and `/reload`; any failure exits instead of
running unguarded. A disabled gate is healthy: `--check` says so. Skills, prompts, themes and
context files still load. Plain `pi` is unaffected.

## Working with other dialogs

While an approval or a relayed question waits on you, automode answers
`local-permissions:prompt-state` with `active: true` and emits `local-permissions:human-wait:v1`
(`{ version: 1, sessionId, waitId, kind: "permission" | "question", active }`) when it starts and
stops waiting, so the Git diff, the stash, pringled and the settings hub hold off or close. If
another dialog holds a `local-permissions:ui-lease`, the approval is shown once that lease is
released; a session ending meanwhile denies the call.

## State and audit

- Config: `~/.pi/agent/pi-ano/automode.json`.
- Audit: bounded JSONL at `~/.pi/agent/pi-ano/logs/automode.jsonl`, oldest entries rotated out,
  credentials redacted. `/automode logs` lists decisions newest first (escaped);
  `/automode logs clear` empties it after a confirmation.
- Status: the `permissions` key shows `Strict`, `Ask risky` or `Allow all (session)`; the
  powerline `guard` item keeps working. Showing the badge never changes policy.
- Non-interactive runs deny unresolved calls instead of waiting for a human.

## Migration

Existing `automode.json` files keep loading. Warnings, not errors, for: `rememberScope`
(ignored, dropped on the next save), a stored `mode: "session-allow"` (starts in Ask risky), and
an allow command rule containing shell syntax (it never matched and still doesn't). Behaviour
that changed: allow command rules no longer match through `sudo`/`env` prefixes; deny rules match
more spellings; commands that might reach a deny rule after expansion now need a human under
Allow all; `read`/`ls`/`find` inside the workspace no longer ask in Ask risky.

Automode exports `migrateLegacyPermissions`, which converts a previous `permissions` config:
allow/deny rules that map to a command or path are imported, `ask` rules and non-applicable rules
are reported as dropped, `mode` becomes `strict` or `ask-risk`, and the remember scope is not
carried over (remembered permissions are session-only). `pi-ano migrate` runs it when `automode.json` does not exist yet (see
[migration](migration.md)); the old file is left untouched.

Parts of automode are adapted from [pi-automode](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-automode)
(MIT, Gagan Devagiri); see `packages/automode/UPSTREAM.md`.
