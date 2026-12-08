---
"@anorebel/pi-ano": patch
"@anorebel/pi-ano-shared": patch
"@anorebel/pi-ano-automode": patch
---

`pi-ano install` and `install:local` replace pi-ano entries from the other source (npm vs a checkout, or another clone), so each package loads once. `shared` declares its `@earendil-works/pi-tui` peer and `automode` its `typebox` peer. Every package now ships its own README.
