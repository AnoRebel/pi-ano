---
"@anorebel/pi-ano-pringled": minor
"@anorebel/pi-ano": minor
"@anorebel/pi-ano-shared": minor
---

`/feedback`'s browser review is now an optional ~195 MB add-on instead of a pringled dependency, so a fresh `bunx @anorebel/pi-ano install` drops from about 220 MB to about 25 MB. pi-feedback is an optional peer of pringled. When difit is missing, `/feedback` explains the add-on and offers to install it, then continues. You can also install it with `pi-ano install --feedback`, manage it with `pi-ano feedback install|remove|status`, or use the **Browser review (/feedback)** rows on the Helpers tab of `/settings`. It is installed with npm into `~/.pi/agent/pi-ano/vendor/feedback` and is never loaded as a Pi extension. Changes apply without a reload.
