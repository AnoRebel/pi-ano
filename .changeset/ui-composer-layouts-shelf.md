---
"@anorebel/pi-ano-ui": minor
---

Ports more of pi-slate's input side. Layout presets (`layout`: workbench, quiet, slate) adjust the existing mode and sidebar width: quiet drops the sidebar below 100 columns or 30 rows, slate adds pi-slate's 20% rail of 28 to 40 columns. An image shelf above the composer shows the `[image-N]` under the caret with `[open]` and `[copy]` and the picture on Kitty/iTerm2 terminals (`imageShelf`, on); pointing at a token can peek it too (`imageHover`, off); a click never leaves the caret inside a token. A framed composer (`composer`: off, comfortable, compact) and prompt selection (`composerSelection`: Ctrl+A, Ctrl+C copy, click to expand `[paste #N]`) decorate whichever editor is mounted instead of replacing it; both are off by default. All are in the Appearance tab. Display and input only: nothing sent to the model changes.
