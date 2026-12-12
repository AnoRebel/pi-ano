---
"@anorebel/pi-ano-diff-review": minor
"@anorebel/pi-ano-shared": minor
"@anorebel/pi-ano-ui": minor
"@anorebel/pi-ano-memory": patch
"@anorebel/pi-ano-settings": patch
---

`/diff` can use your own diff tools, both optional and off by default (Settings → Appearance → Git diff, or `pi-ano/diff.json`; changes apply at once). A **formatter** (delta, diff-so-fancy or a custom command, `{width}` = pane width) colours each file's diff in the overlay; only SGR colours from its output are shown, and any failure falls back to the built-in diff with a one-line note. A **viewer app** (lazygit, `hunk diff`, `tig status`, gitui or custom) takes over the terminal in the repository root from `/diff`, the `[Git diff]` button or `o` in the overlay, the way Pi runs its external editor; `/diff --builtin` always opens the overlay. Shared gains `splitCommand` (moved from memory, which re-exports it) and `GIT_CHANGED_EVENT`, which the UI's FILES panel listens to after a viewer app exits. The settings README notes the new Appearance group.
