---
"@anorebel/pi-ano-automode": patch
"@anorebel/pi-ano-ui": patch
---

Automode's gate checks a leading `@` in file paths both literally (Pi 1.11) and stripped (Pi 1.10), keeping the stricter decision, so a planted `@name` symlink can't route a write past it. Diff cards snapshot the path as Pi 1.11 writes it. Docs: tested on Pi-Bolt 1.7.0 (Pi 1.11).
