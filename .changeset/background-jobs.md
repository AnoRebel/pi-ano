---
"@anorebel/pi-ano-misc": minor
"@anorebel/pi-ano-ui": minor
"@anorebel/pi-ano-shared": minor
"@anorebel/pi-ano-settings": patch
---

Background shell jobs in pi-ano-misc, replacing `pi-background-tasks`' process side: one `background` tool (`run`, `logs`, `status`, `wait`, `kill`; ~290 tokens) whose jobs run detached in their own process group, keep going after Pi quits, and wake the agent with the exit code, duration and output tail when they end. A later session in the project adopts them and delivers an orphaned wake-up once. `/jobs` and Shift+↓ open a dock (live output, stop with confirmation, stop all, rerun, copy the log path); a `bg 1 running · 2 done` segment shows in pi-ano-ui's status line (click opens the dock) or Pi's footer, a JOBS sidebar panel lists them, and the hub's Jobs tab lists them with persistence, log cap, retention, footer and shortcut settings (`jobs.json`). The Jobs tab's pi-background-tasks rows now appear only when that package answers.
