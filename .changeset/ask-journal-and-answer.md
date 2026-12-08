---
"@anorebel/pi-ano-ask": patch
"@anorebel/pi-ano": patch
---

Ask journals every form, draft and outcome in the session, so pending and answered questions survive `/reload`, resume and fork, and background answers reach the agent exactly once: at the next turn boundary while it works, waking it when idle, never waking it for a cancellation. New: `/answer` turns the assistant's last prose question into a form, `/ask-panel` reopens waiting questions, `Ctrl+L` answers later, `t` switches single/multi select, the paste key pastes files, images and text, a bell (or OSC 9/777) when a question waits, and any key stops a countdown. `ask_user_question` is now opt-in (`legacyTool` in `pi-ano/ask.json`); `pi-ano migrate` turns it on for users of `rpiv-ask-user-question` or the old permissions extension. Default context cost drops from ~460 to ~250 tokens per request. The unused `createQueue` export is removed.
