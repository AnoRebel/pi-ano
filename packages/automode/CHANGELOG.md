# @anorebel/pi-ano-automode

## 0.20.0

### Minor Changes

- d457d64: A message you send no longer waits for a long command: the running `bash` command goes on as a background job (also after 2 minutes, or on Ctrl+B) and waits end, with nothing stopped. Name sessions with `/rename` and let open Pi sessions message each other with `/tell`, `/sessions` and the `sessions` tool. Clear finished jobs, sub-agents, todos and diagnostics from the sidebar and the status line; finished jobs and runs also leave by themselves after 30 minutes. A sub-agent's live card shows once. The settings hub manages pi-lens when it is installed.

### Patch Changes

- Updated dependencies [d457d64]
  - @anorebel/pi-ano-shared@0.20.0
  - @anorebel/pi-ano-ui@0.20.0

## 0.19.2

### Patch Changes

- @anorebel/pi-ano-shared@0.19.2
  - @anorebel/pi-ano-ui@0.19.2

## 0.19.1

### Patch Changes

- 374f02f: Security: automode refuses a file path where `..` follows a symbolic link and could name two different files. Pi-Bolt 1.7.2 resolves such a path like a shell does, Pi 1.11 drops it as text, so on Pi-Bolt a write outside the workspace could pass as one inside it.
- @anorebel/pi-ano-shared@0.19.1
  - @anorebel/pi-ano-ui@0.19.1

## 0.19.0

### Minor Changes

- fda23dc: Starting sub-agents is easier and works headless. A task's `mode` defaults to inspect (read-only; edit is never assumed). `acp: "claude"` (or `codex`, `gemini`, `opencode`) on a task runs it through that agent with no `subagents.json`, and the task's `model` and `thinking` are passed as the agent's session options (`session/set_config_option`); `subagents.json` `acp.<name>.options` sets fixed ones. Argument repair reads `model: "inspect"` as mode, accepts one task at the top level (also Claude Code's field names), moves a top-level `cwd` into the tasks and drops `timeoutMs` on run. Automode lets read-only sub-agent calls, sub-agent `report.md` reads and `SKILL.md` reads through without a dialog, so they also work in print mode and editors without prompts.
  
  Agents can talk to each other and to the main agent under automode: `contact_agent`, `message`, `board`, `diff` and `remember` no longer ask (or get refused in print mode), nor do `reply`, `steer`, `followUp`, read-only nested runs and councils. Whether a call is read-only is now decided from the agent it resolves to, custom ones and profiles included. Sub-agents load automode in print mode too; before, they ran there without its checks. A question the main agent already answered no longer wakes it again, and the planners of `/goal` and missions know your own agents. A council started by the agent in an editor (RPC) shows its cost question there.

### Patch Changes

- Updated dependencies [fda23dc]
  - @anorebel/pi-ano-shared@0.19.0
  - @anorebel/pi-ano-ui@0.19.0

## 0.18.1

### Patch Changes

- 8c7e026: Automode's gate checks a leading `@` in file paths both literally (Pi 1.11) and stripped (Pi 1.10), keeping the stricter decision, so a planted `@name` symlink can't route a write past it. Diff cards snapshot the path as Pi 1.11 writes it. Docs: tested on Pi-Bolt 1.7.0 (Pi 1.11).
- Updated dependencies [8c7e026]
  - @anorebel/pi-ano-ui@0.18.1
  - @anorebel/pi-ano-shared@0.18.1

## 0.18.0

### Minor Changes

- 9178f66: Merge fifteen packages into seven. `@anorebel/pi-ano-ui` now also holds the settings hub, the
  TODOS/SUBAGENTS/DIAGNOSTICS panel sources, the clipboard preview, the prompt stash and diff review;
  `@anorebel/pi-ano-automode` holds ask; `@anorebel/pi-ano-misc` holds the pringled helpers and memory.
  Commands, keys, settings tabs, config files and session data are unchanged, and each extension can
  still be switched off on its own with a filter in `settings.json`.
  
  `pi-ano migrate` and `pi-ano install` replace entries for the retired packages
  (`@anorebel/pi-ano-settings`, `-panels`, `-clipboard`, `-prompt-stash`, `-diff-review`, `-ask`,
  `-pringled`, `-memory`), and add automode before ui so the permission gate runs first. The settings
  owner API is `registerOwner` in `@anorebel/pi-ano-shared` (it was `@anorebel/pi-ano-settings/owners`).
  Pi-Bolt now compiles the pringled helpers too: misc no longer declares pi-feedback as a peer.

### Patch Changes

- Updated dependencies [9178f66]
  - @anorebel/pi-ano-shared@0.18.0
  - @anorebel/pi-ano-ui@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [3ee055d]
  - @anorebel/pi-ano-ui@0.17.0
  - @anorebel/pi-ano-ask@0.17.0
  - @anorebel/pi-ano-settings@0.17.0
  - @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [97f7497]
  - @anorebel/pi-ano-ui@0.16.0
  - @anorebel/pi-ano-ask@0.16.0
  - @anorebel/pi-ano-settings@0.16.0
  - @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies [a231eaa]
- Updated dependencies [90530a9]
  - @anorebel/pi-ano-settings@0.15.1
  - @anorebel/pi-ano-ui@0.15.1
  - @anorebel/pi-ano-ask@0.15.1
  - @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-ui@0.15.0
  - @anorebel/pi-ano-shared@0.15.0
  - @anorebel/pi-ano-settings@0.15.0
  - @anorebel/pi-ano-ask@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [50ae6a9]
- Updated dependencies [c908439]
  - @anorebel/pi-ano-ui@0.14.0
  - @anorebel/pi-ano-ask@0.14.0
  - @anorebel/pi-ano-settings@0.14.0
  - @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [249dd06]
  - @anorebel/pi-ano-settings@0.13.1
  - @anorebel/pi-ano-ask@0.13.1
  - @anorebel/pi-ano-shared@0.13.1
  - @anorebel/pi-ano-ui@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-ask@0.13.0
  - @anorebel/pi-ano-settings@0.13.0
  - @anorebel/pi-ano-shared@0.13.0
  - @anorebel/pi-ano-ui@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [845bed6]
- Updated dependencies [8198580]
- Updated dependencies [64c8a6c]
  - @anorebel/pi-ano-shared@0.12.0
  - @anorebel/pi-ano-settings@0.12.0
  - @anorebel/pi-ano-ui@0.12.0
  - @anorebel/pi-ano-ask@0.12.0

## 0.11.1

### Patch Changes

- Updated dependencies [0fcb1d1]
  - @anorebel/pi-ano-ask@0.11.1
  - @anorebel/pi-ano-settings@0.11.1
  - @anorebel/pi-ano-shared@0.11.1
  - @anorebel/pi-ano-ui@0.11.1

## 0.11.0

### Minor Changes

- 8a7c3a0: Work in editors over ACP (pi-acp): without the terminal UI, automode asks for approval and ask_user/ask_user_question ask their questions through Pi's plain choice dialogs, which pi-acp shows as the editor's prompts. Automode no longer flags its own summary of an extension tool call as non-ASCII.

### Patch Changes

- 2ec5bdb: `ask_user` and `ask_user_question` no longer open an approval dialog before asking their question, in any mode.
- Updated dependencies [8a7c3a0]
  - @anorebel/pi-ano-ask@0.11.0
  - @anorebel/pi-ano-settings@0.11.0
  - @anorebel/pi-ano-shared@0.11.0
  - @anorebel/pi-ano-ui@0.11.0

## 0.10.1

### Patch Changes

- Updated dependencies [98605cd]
  - @anorebel/pi-ano-ui@0.10.1
  - @anorebel/pi-ano-ask@0.10.1
  - @anorebel/pi-ano-settings@0.10.1
  - @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [1fc2d17]
  - @anorebel/pi-ano-ui@0.10.0
  - @anorebel/pi-ano-ask@0.10.0
  - @anorebel/pi-ano-settings@0.10.0
  - @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-settings@0.9.0
  - @anorebel/pi-ano-shared@0.9.0
  - @anorebel/pi-ano-ask@0.9.0
  - @anorebel/pi-ano-ui@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [b5931fb]
- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-ask@0.8.0
  - @anorebel/pi-ano-shared@0.8.0
  - @anorebel/pi-ano-ui@0.8.0
  - @anorebel/pi-ano-settings@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-settings@0.7.0
  - @anorebel/pi-ano-shared@0.7.0
  - @anorebel/pi-ano-ask@0.7.0
  - @anorebel/pi-ano-ui@0.7.0

## 0.6.2

### Patch Changes

- Updated dependencies [5bd4092]
  - @anorebel/pi-ano-ui@0.6.2
  - @anorebel/pi-ano-ask@0.6.2
  - @anorebel/pi-ano-settings@0.6.2
  - @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [4856a70]
  - @anorebel/pi-ano-ui@0.6.1
  - @anorebel/pi-ano-settings@0.6.1
  - @anorebel/pi-ano-ask@0.6.1
  - @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [2c144e6]
- Updated dependencies [25c5687]
- Updated dependencies [677806c]
  - @anorebel/pi-ano-ui@0.6.0
  - @anorebel/pi-ano-ask@0.6.0
  - @anorebel/pi-ano-settings@0.6.0
  - @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [52f22ea]
- Updated dependencies [00eba7e]
- Updated dependencies [7fa3c17]
- Updated dependencies [85ab7f9]
- Updated dependencies [648feb5]
  - @anorebel/pi-ano-ui@0.5.0
  - @anorebel/pi-ano-ask@0.5.0
  - @anorebel/pi-ano-settings@0.5.0
  - @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- 37e2649: An MCP call you approved in automode's dialog is no longer asked again by pi-mcp-adapter: automode answers the adapter's approval broker with "allow once" for that exact call only. Calls automode allowed without asking, MCP UI and script calls still go through the adapter's own approvals. Arguments with a `__proto__` key are now refused, so they can't hide values from the approval dialog.
- @anorebel/pi-ano-ask@0.4.3
  - @anorebel/pi-ano-settings@0.4.3
  - @anorebel/pi-ano-shared@0.4.3
  - @anorebel/pi-ano-ui@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-settings@0.4.2
  - @anorebel/pi-ano-ui@0.4.2
  - @anorebel/pi-ano-shared@0.4.2
  - @anorebel/pi-ano-ask@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-ask@0.4.1
  - @anorebel/pi-ano-settings@0.4.1
  - @anorebel/pi-ano-shared@0.4.1
  - @anorebel/pi-ano-ui@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0
  - @anorebel/pi-ano-ask@0.4.0
  - @anorebel/pi-ano-settings@0.4.0
  - @anorebel/pi-ano-ui@0.4.0

## 0.3.0

### Patch Changes

- ebfcbe8: A stored `rememberScope` is removed from `automode.json` once (the old file is kept as `automode.json.bak`), so the "no longer supported" warning no longer appears at every start.
- 43ad222: The settings hub gets an Enter behaviour for every row. Choices open a searchable picker with descriptions and the current value marked; model rows list the signed-in models grouped by provider; text, number and secret rows get an inline input with validation (secrets masked, never shown); list rows get a multi-select that enables, disables and reorders with keys or the mouse; actions run at once; read-only rows are dimmed, tagged and say where to change them. Owner tabs apply immediately with a `✓` line and Undo; changes that relax a protection ask first through the owner's new `confirm()`. The Models tab edits the session model and thinking level, and saves the default model, default thinking and Ctrl+P models through Pi's settings (probed per method for older hosts). Automode edits the gate, mode (Allow all confirmed, session only), classifier model and threshold; Ask edits placement, the legacy tool and notifications; Search edits provider order, keys, ranking and off-topic models and limits; MCP server rows prepare pi-mcp-adapter's own enable/disable command; Jobs stop actions ask first. The shared `SettingsRow` contract adds kinds (`model`, `text`, `number`, `secret`, `list`, `action`) and fields additively; `saveDialogPlacement` writes one dialog's placement. The picker and inputs are exported from `@anorebel/pi-ano-settings/editors`.
- Updated dependencies [43ad222]
- Updated dependencies [bc3db79]
- Updated dependencies [d6b75ae]
  - @anorebel/pi-ano-settings@0.3.0
  - @anorebel/pi-ano-shared@0.3.0
  - @anorebel/pi-ano-ask@0.3.0
  - @anorebel/pi-ano-ui@0.3.0

## 0.2.0

### Patch Changes

- f6386c3: Automode reads shell commands the way bash runs them (adapted from pi-automode, MIT, Gagan Devagiri). Deny rules now match every program a command starts, through `;`, `&&`, pipes, `$(…)`, backticks, quoting tricks, `$'\x72\x6d'`, `sudo`/`env`/`xargs` wrappers, `bash -c`, `eval` and `find -exec`, with the program's directory dropped (`/bin/rm` is `rm`). A command whose expansion could reach a deny rule (`$CMD -rf x`) or that the parser can't read exactly now needs a human, even under Allow all. Built-in blocks stop `rm -rf /`, `rm -rf ~`, `mkfs`, `dd` onto a disk, writes to block devices, recursive `chmod` of a system root and the fork bomb. Ask risky's read-only commands are verified: the program must resolve through Pi's PATH to a system binary of that name, with read-only options only and no hard-linked or out-of-workspace operands; reads and listings inside the workspace now run without asking. Approved arguments are frozen, so a later extension can't change a call after approval. The approval dialog shows a one-line summary, escapes bidi and invisible characters and flags non-ASCII text. The classifier gets the gate's evidence, keeps secret-looking calls local, must return a valid distribution and stops after repeated failures. New: `/automode rules`, `/automode logs`, the `pi-ano-automode` verified launcher, and protected shell startup files, `.envrc`, `authorized_keys` and `Jenkinsfile`. Allow command rules no longer match through `sudo`/`env` prefixes. Existing configs keep loading; inert allow rules and a stored `session-allow` mode get a warning.
- Updated dependencies [635ca10]
- Updated dependencies [920867a]
- Updated dependencies [fb1e68c]
  - @anorebel/pi-ano-ask@0.2.0
  - @anorebel/pi-ano-ui@0.2.0
  - @anorebel/pi-ano-settings@0.2.0
  - @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- c0dfbc4: Permission dialogs take part in dialog coordination: they answer the prompt-state query, signal human waits, and wait for another dialog's UI lease. `rememberScope` is retired (grants were always session-only); old configs still load and show a warning.
- 9498c7f: `pi-ano install` and `install:local` replace pi-ano entries from the other source (npm vs a checkout, or another clone), so each package loads once. `shared` declares its `@earendil-works/pi-tui` peer and `automode` its `typebox` peer. Every package now ships its own README.
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
- Updated dependencies [5fffcab]
  - @anorebel/pi-ano-shared@0.1.1
  - @anorebel/pi-ano-ui@0.1.1
  - @anorebel/pi-ano-settings@0.1.1
  - @anorebel/pi-ano-ask@0.1.1
