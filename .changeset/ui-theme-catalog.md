---
"@anorebel/pi-ano-ui": minor
---

Themes: the UI package now ships 63 Pi themes (Catppuccin in every flavor and accent, Tokyo Night, Black Metal; adapted from pi-slate) and a live theme browser, `/ui theme`, also reachable from Settings → Appearance. A kept theme sets Pi's theme and the sidebar palette together. The new `appearance` setting (`/ui appearance auto|light|dark`) follows the terminal's light/dark appearance by default: it saves a light/dark pair in Pi's own `theme` setting, so Pi switches with the terminal, and pi-ano switches the theme during the session too. Works on Pi 1.8 and Pi-Bolt 1.4.
