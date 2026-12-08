# @anorebel/pi-ano-ask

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
