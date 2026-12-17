---
"@anorebel/pi-ano-ui": minor
"@anorebel/pi-ano-panels": minor
---

The TODOS panel shows progress (`2/5`), hides completed rows first when the list is longer than the panel (`+3 more (2 completed, 1 pending)`), and clears finished tasks at run boundaries: an all-done list as the run ends, leftover completed rows at your next prompt, consistently after `/reload`, resume and compaction. New stale todo reminder (on, Settings → UI → Todos): when rpiv-todo tasks stay open with no `todo` call for 3 turns, the next model request ends with a short list of them (~40 tokens plus ~10 per task, only while stale, never saved).
