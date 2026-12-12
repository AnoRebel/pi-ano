---
"@anorebel/pi-ano-memory": minor
"@anorebel/pi-ano-shared": minor
"@anorebel/pi-ano-settings": minor
"@anorebel/pi-ano": minor
---

New optional package `@anorebel/pi-ano-memory`, off by default: a TypeScript port of pi-sleep-agent. It captures observations while you work, consolidates them in the background into provisional candidates (with Pi's current model, a chosen model or a CLI such as `claude -p`), and keeps permanent memory only after you promote it with `/sleep review` or `/sleep promote`. Safety follows upstream: redaction, quarantine, provenance rules, refusal as a verdict. Approved and provisional memory is injected as one cache-stable block within a character budget (default 3,000). The settings hub gains a Memory tab, and `pi-ano install` installs the package (still off); `migrate` leaves it alone.
