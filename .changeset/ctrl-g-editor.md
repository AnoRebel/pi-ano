---
"@anorebel/pi-ano-settings": minor
"@anorebel/pi-ano-shared": minor
"@anorebel/pi-ano-diff-review": patch
---

The settings hub's General tab can choose the program Ctrl+G (Pi's external editor) opens: Default (`$VISUAL`/`$EDITOR`, the resolved value shown, removes `externalEditor`), editors found on PATH (nvim, vim, nano, hx, micro, `emacs -nw`, kak, `code --wait`, `cursor --wait`, `zed --wait`, `subl -w`), or a custom command. Custom commands are checked (one line, no NUL); a program missing from PATH or quotes Pi will not interpret only warn. Saved with the other User defaults into `settings.json` atomically, keeping every other key; Pi and Pi-Bolt read it at startup and on `/reload`, so the hub offers Ctrl+R after Save. Shared gains `onPath` (moved from diff-review, which re-exports it).
