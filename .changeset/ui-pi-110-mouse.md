---
"@anorebel/pi-ano-ui": patch
"@anorebel/pi-ano-settings": patch
---

Fixes for Pi 1.10 and local installs. A click or drag on transcript text no longer lands on the sidebar row beside it, so text selection works again, and the mouse wheel no longer lays out the whole transcript on every step: the sidebar split now uses the host's own container mouse handler, so Pi hit-tests by column. The working row names a tool call while the model streams it ("Calling codemode") instead of staying on "Working". Sidebar focus moves to `ctrl+alt+f` (plannotator uses `ctrl+alt+p`). `/settings-hub` recognises the host's editor even when pi-ano resolves its own pi-tui copy. Development and tests now run against Pi 1.10.
