---
"@anorebel/pi-ano": minor
"@anorebel/pi-ano-shared": minor
"@anorebel/pi-ano-ui": minor
"@anorebel/pi-ano-automode": minor
"@anorebel/pi-ano-search": minor
"@anorebel/pi-ano-misc": minor
"@anorebel/pi-ano-subagents": minor
---

Merge fifteen packages into seven. `@anorebel/pi-ano-ui` now also holds the settings hub, the
TODOS/SUBAGENTS/DIAGNOSTICS panel sources, the clipboard preview, the prompt stash and diff review;
`@anorebel/pi-ano-automode` holds ask; `@anorebel/pi-ano-misc` holds the pringled helpers and memory.
Commands, keys, settings tabs, config files and session data are unchanged, and each extension can
still be switched off on its own with a filter in `settings.json`.

`pi-ano migrate` and `pi-ano install` replace entries for the retired packages
(`@anorebel/pi-ano-settings`, `-panels`, `-clipboard`, `-prompt-stash`, `-diff-review`, `-ask`,
`-pringled`, `-memory`), and add automode before ui so the permission gate runs first. The settings
owner API is `registerOwner` in `@anorebel/pi-ano-shared` (it was `@anorebel/pi-ano-settings/owners`).
Pi-Bolt now compiles the pringled helpers too: misc no longer declares pi-feedback as a peer.
