---
"@anorebel/pi-ano-shared": patch
"@anorebel/pi-ano-ui": patch
"@anorebel/pi-ano-diff-review": patch
"@anorebel/pi-ano-prompt-stash": patch
---

The `/diff` and `/stash` overlays center in the main column beside the pi-ano sidebar instead of covering it. `mainColumn()` in shared reads the sidebar's published geometry for any package. The diff-review header shows `~` for the home directory.
