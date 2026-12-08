---
"@anorebel/pi-ano-automode": patch
---

Permission dialogs take part in dialog coordination: they answer the prompt-state query, signal human waits, and wait for another dialog's UI lease. `rememberScope` is retired (grants were always session-only); old configs still load and show a warning.
