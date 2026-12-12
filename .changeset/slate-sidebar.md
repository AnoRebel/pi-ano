---
"@anorebel/pi-ano-ui": minor
---

The sidebar drops the box around each panel. Each panel is now a header row (`▸`/`▾`, the title, and its summary on the right when it fits), with its lines indented under it and a blank row before the next panel. One thin rail runs down the inner edge, next to the transcript, the full height of the column; it is still the drag handle for resizing. The keyboard cursor is a `›` beside the rail, and the focus hint sits on a row under the panels. Clicks, the wheel, keyboard focus, the inspector, drag-to-resize and widget mode work as before. To keep the old frames, set `sidebarStyle: "boxed"` in `ui.json` or pick Appearance → Panel style → Boxed.
