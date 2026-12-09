---
"@anorebel/pi-ano": patch
---

`pi-ano install`/`migrate` write clean package paths: a checkout path with a trailing slash no longer produces `//packages/...` entries (which Pi tracked as separate packages, duplicating changelog entries). Existing double-slash entries are replaced on the next run.
