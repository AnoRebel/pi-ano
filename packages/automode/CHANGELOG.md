# @anorebel/pi-ano-automode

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
