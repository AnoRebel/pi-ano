---
"@anorebel/pi-ano-ui": minor
"@anorebel/pi-ano-misc": minor
---

Text selection in the input, on by default (`textSelection`, "Text selection" under Composer). Shift+arrows select by character, Ctrl/Alt+Shift by word, Shift+Home/End to the line edge, Shift+↑/↓ by line; in fullscreen a drag inside the input selects too. Backspace or Delete removes exactly the selection, typing or pasting replaces it, Ctrl+C copies it, and Pi's undo brings it back. A selection whose text changed underneath is dropped, never acted on. `composerSelection` keeps only Ctrl+A select-all, Ctrl+C prompt copy and the `[paste #N]` click. pi-ano-misc's Shift+↓ opens the jobs dock only from an empty input; with text, Shift+↓ extends the selection.
