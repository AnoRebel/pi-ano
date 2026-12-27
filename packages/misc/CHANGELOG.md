# @anorebel/pi-ano-misc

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

- @anorebel/pi-ano-shared@0.19.1
  - @anorebel/pi-ano-ui@0.19.1

## 0.19.0

### Patch Changes

- Updated dependencies [fda23dc]
  - @anorebel/pi-ano-shared@0.19.0
  - @anorebel/pi-ano-ui@0.19.0

## 0.18.1

### Patch Changes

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

### Minor Changes

- d390710: Clear finished jobs and sub-agents. The jobs dock gets `x`/Delete (clear one; a running job asks, is stopped, then cleared) and `X` (clear every finished job), plus `/jobs clear`. The sub-agents fleet gets the same `x`/Delete and `X`, plus `/subagents clear`; cleared runs leave the fleet, the roster and the SUBAGENTS panel, and their reports stay on disk.

### Patch Changes

- @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Minor Changes

- 97f7497: Text selection in the input, on by default (`textSelection`, "Text selection" under Composer). Shift+arrows select by character, Ctrl/Alt+Shift by word, Shift+Home/End to the line edge, Shift+↑/↓ by line; in fullscreen a drag inside the input selects too. Backspace or Delete removes exactly the selection, typing or pasting replaces it, Ctrl+C copies it, and Pi's undo brings it back. A selection whose text changed underneath is dropped, never acted on. `composerSelection` keeps only Ctrl+A select-all, Ctrl+C prompt copy and the `[paste #N]` click. pi-ano-misc's Shift+↓ opens the jobs dock only from an empty input; with text, Shift+↓ extends the selection.

### Patch Changes

- @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- a231eaa: Docs: new screenshots for `/btw`, `/goal`, live sub-agent cards and the roster, a Fusion council, and the jobs dock; refreshed screenshots with the slate sidebar and compact footer. The settings README now credits the Jobs tab to pi-ano-misc instead of pi-background-tasks.
- @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Minor Changes

- 3904ead: Background shell jobs in pi-ano-misc, replacing `pi-background-tasks`' process side: one `background` tool (`run`, `logs`, `status`, `wait`, `kill`; ~290 tokens) whose jobs run detached in their own process group, keep going after Pi quits, and wake the agent with the exit code, duration and output tail when they end. A later session in the project adopts them and delivers an orphaned wake-up once. `/jobs` and Shift+↓ open a dock (live output, stop with confirmation, stop all, rerun, copy the log path); a `bg 1 running · 2 done` segment shows in pi-ano-ui's status line (click opens the dock) or Pi's footer, a JOBS sidebar panel lists them, and the hub's Jobs tab lists them with persistence, log cap, retention, footer and shortcut settings (`jobs.json`). The Jobs tab's pi-background-tasks rows now appear only when that package answers.

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-shared@0.15.0

## 0.14.0

### Patch Changes

- @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- @anorebel/pi-ano-shared@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-shared@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [845bed6]
  - @anorebel/pi-ano-shared@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-shared@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-shared@0.11.0

## 0.10.1

### Patch Changes

- @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-shared@0.7.0

## 0.6.2

### Patch Changes

- @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-shared@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-shared@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [43ad222]
  - @anorebel/pi-ano-shared@0.3.0

## 0.2.0

### Patch Changes

- @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
  - @anorebel/pi-ano-shared@0.1.1
