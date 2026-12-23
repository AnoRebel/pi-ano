# @anorebel/pi-ano-ask

## 0.17.0

### Patch Changes

- Updated dependencies [3ee055d]
  - @anorebel/pi-ano-ui@0.17.0
  - @anorebel/pi-ano-settings@0.17.0
  - @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [97f7497]
  - @anorebel/pi-ano-ui@0.16.0
  - @anorebel/pi-ano-settings@0.16.0
  - @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies [a231eaa]
- Updated dependencies [90530a9]
  - @anorebel/pi-ano-settings@0.15.1
  - @anorebel/pi-ano-ui@0.15.1
  - @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-ui@0.15.0
  - @anorebel/pi-ano-shared@0.15.0
  - @anorebel/pi-ano-settings@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [50ae6a9]
- Updated dependencies [c908439]
  - @anorebel/pi-ano-ui@0.14.0
  - @anorebel/pi-ano-settings@0.14.0
  - @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [249dd06]
  - @anorebel/pi-ano-settings@0.13.1
  - @anorebel/pi-ano-shared@0.13.1
  - @anorebel/pi-ano-ui@0.13.1

## 0.13.0

### Patch Changes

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

## 0.11.1

### Patch Changes

- 0fcb1d1: The question form now reads keys through pi-tui, so Esc, Ctrl+C, arrows and Tab work in terminals using the Kitty keyboard protocol (kitty, Ghostty, WezTerm). Ctrl+C now cancels the form from any mode.
- @anorebel/pi-ano-settings@0.11.1
  - @anorebel/pi-ano-shared@0.11.1
  - @anorebel/pi-ano-ui@0.11.1

## 0.11.0

### Minor Changes

- 8a7c3a0: Work in editors over ACP (pi-acp): without the terminal UI, automode asks for approval and ask_user/ask_user_question ask their questions through Pi's plain choice dialogs, which pi-acp shows as the editor's prompts. Automode no longer flags its own summary of an extension tool call as non-ASCII.

### Patch Changes

- @anorebel/pi-ano-settings@0.11.0
  - @anorebel/pi-ano-shared@0.11.0
  - @anorebel/pi-ano-ui@0.11.0

## 0.10.1

### Patch Changes

- Updated dependencies [98605cd]
  - @anorebel/pi-ano-ui@0.10.1
  - @anorebel/pi-ano-settings@0.10.1
  - @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [1fc2d17]
  - @anorebel/pi-ano-ui@0.10.0
  - @anorebel/pi-ano-settings@0.10.0
  - @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-settings@0.9.0
  - @anorebel/pi-ano-shared@0.9.0
  - @anorebel/pi-ano-ui@0.9.0

## 0.8.0

### Minor Changes

- b5931fb: The legacy `ask_user_question` tool now switches on and off at once from the settings hub (no reload): it is always registered and the setting toggles whether it is active. On a Pi without tool switching it still applies after `/reload`.

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0
  - @anorebel/pi-ano-ui@0.8.0
  - @anorebel/pi-ano-settings@0.8.0

## 0.7.0

### Patch Changes

- 7686867: Settings hub: rows whose change only applies after a reload are marked ↻. After changing one, the footer says "↻ Reload needed · Ctrl+R" and a Reload now button appears; Ctrl+R closes the hub and reloads Pi (the same as /reload).
- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-settings@0.7.0
  - @anorebel/pi-ano-shared@0.7.0
  - @anorebel/pi-ano-ui@0.7.0

## 0.6.2

### Patch Changes

- Updated dependencies [5bd4092]
  - @anorebel/pi-ano-ui@0.6.2
  - @anorebel/pi-ano-settings@0.6.2
  - @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [4856a70]
  - @anorebel/pi-ano-ui@0.6.1
  - @anorebel/pi-ano-settings@0.6.1
  - @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [2c144e6]
- Updated dependencies [25c5687]
- Updated dependencies [677806c]
  - @anorebel/pi-ano-ui@0.6.0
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
  - @anorebel/pi-ano-settings@0.5.0
  - @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-settings@0.4.3
  - @anorebel/pi-ano-shared@0.4.3
  - @anorebel/pi-ano-ui@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-settings@0.4.2
  - @anorebel/pi-ano-ui@0.4.2
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-settings@0.4.1
  - @anorebel/pi-ano-shared@0.4.1
  - @anorebel/pi-ano-ui@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0
  - @anorebel/pi-ano-settings@0.4.0
  - @anorebel/pi-ano-ui@0.4.0

## 0.3.0

### Patch Changes

- 43ad222: The settings hub gets an Enter behaviour for every row. Choices open a searchable picker with descriptions and the current value marked; model rows list the signed-in models grouped by provider; text, number and secret rows get an inline input with validation (secrets masked, never shown); list rows get a multi-select that enables, disables and reorders with keys or the mouse; actions run at once; read-only rows are dimmed, tagged and say where to change them. Owner tabs apply immediately with a `✓` line and Undo; changes that relax a protection ask first through the owner's new `confirm()`. The Models tab edits the session model and thinking level, and saves the default model, default thinking and Ctrl+P models through Pi's settings (probed per method for older hosts). Automode edits the gate, mode (Allow all confirmed, session only), classifier model and threshold; Ask edits placement, the legacy tool and notifications; Search edits provider order, keys, ranking and off-topic models and limits; MCP server rows prepare pi-mcp-adapter's own enable/disable command; Jobs stop actions ask first. The shared `SettingsRow` contract adds kinds (`model`, `text`, `number`, `secret`, `list`, `action`) and fields additively; `saveDialogPlacement` writes one dialog's placement. The picker and inputs are exported from `@anorebel/pi-ano-settings/editors`.
- Updated dependencies [43ad222]
- Updated dependencies [bc3db79]
- Updated dependencies [d6b75ae]
  - @anorebel/pi-ano-settings@0.3.0
  - @anorebel/pi-ano-shared@0.3.0
  - @anorebel/pi-ano-ui@0.3.0

## 0.2.0

### Patch Changes

- 635ca10: Ask journals every form, draft and outcome in the session, so pending and answered questions survive `/reload`, resume and fork, and background answers reach the agent exactly once: at the next turn boundary while it works, waking it when idle, never waking it for a cancellation. New: `/answer` turns the assistant's last prose question into a form, `/ask-panel` reopens waiting questions, `Ctrl+L` answers later, `t` switches single/multi select, the paste key pastes files, images and text, a bell (or OSC 9/777) when a question waits, and any key stops a countdown. `ask_user_question` is now opt-in (`legacyTool` in `pi-ano/ask.json`); `pi-ano migrate` turns it on for users of `rpiv-ask-user-question` or the old permissions extension. Default context cost drops from ~460 to ~250 tokens per request. The unused `createQueue` export is removed.
- Updated dependencies [920867a]
- Updated dependencies [fb1e68c]
  - @anorebel/pi-ano-ui@0.2.0
  - @anorebel/pi-ano-settings@0.2.0
  - @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- 7138fa2: The hub's Helpers tab works: pringled registers it as a settings owner. Removed hub tabs and handoffs nothing provides (`/ui settings`, `/atelier`, `/permissions`, `/remote`, the empty UI and Subagents tabs) and the Atelier-era owner adapters, the hub's unused appearance and helpers drafts, row reordering, and the unused display types in shared.
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
- Updated dependencies [5fffcab]
  - @anorebel/pi-ano-shared@0.1.1
  - @anorebel/pi-ano-ui@0.1.1
  - @anorebel/pi-ano-settings@0.1.1
