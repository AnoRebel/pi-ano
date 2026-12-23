# @anorebel/pi-ano-diff-review

## 0.17.0

### Patch Changes

- @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-shared@0.15.0

## 0.14.0

### Patch Changes

- @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- @anorebel/pi-ano-shared@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-shared@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [845bed6]
  - @anorebel/pi-ano-shared@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-shared@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-shared@0.11.0

## 0.10.1

### Patch Changes

- @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- 142e354: The settings hub's General tab can choose the program Ctrl+G (Pi's external editor) opens: Default (`$VISUAL`/`$EDITOR`, the resolved value shown, removes `externalEditor`), editors found on PATH (nvim, vim, nano, hx, micro, `emacs -nw`, kak, `code --wait`, `cursor --wait`, `zed --wait`, `subl -w`), or a custom command. Custom commands are checked (one line, no NUL); a program missing from PATH or quotes Pi will not interpret only warn. Saved with the other User defaults into `settings.json` atomically, keeping every other key; Pi and Pi-Bolt read it at startup and on `/reload`, so the hub offers Ctrl+R after Save. Shared gains `onPath` (moved from diff-review, which re-exports it).
- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0

## 0.8.0

### Minor Changes

- 2aabed0: `/diff` can use your own diff tools, both optional and off by default (Settings → Appearance → Git diff, or `pi-ano/diff.json`; changes apply at once). A **formatter** (delta, diff-so-fancy or a custom command, `{width}` = pane width) colours each file's diff in the overlay; only SGR colours from its output are shown, and any failure falls back to the built-in diff with a one-line note. A **viewer app** (lazygit, `hunk diff`, `tig status`, gitui or custom) takes over the terminal in the repository root from `/diff`, the `[Git diff]` button or `o` in the overlay, the way Pi runs its external editor; `/diff --builtin` always opens the overlay. Shared gains `splitCommand` (moved from memory, which re-exports it) and `GIT_CHANGED_EVENT`, which the UI's FILES panel listens to after a viewer app exits. The settings README notes the new Appearance group.

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-shared@0.7.0

## 0.6.2

### Patch Changes

- @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-shared@0.4.3

## 0.4.2

### Patch Changes

- dafcee9: MCP tab lists the servers pi-mcp-adapter actually loads (live status, imports such as Claude Code, ~/.agents files, adapter overrides, Pi's `enabled: false`), and global servers are no longer labelled Project. MCP activity recognises calls through the adapter's `mcp` proxy. The `[Git diff]` button moves beside the command hints above the editor when the UI package is loaded, freeing the row below it.
- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-shared@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [43ad222]
  - @anorebel/pi-ano-shared@0.3.0

## 0.2.0

### Patch Changes

- @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- 5fffcab: The `/diff` and `/stash` overlays center in the main column beside the pi-ano sidebar instead of covering it. `mainColumn()` in shared reads the sidebar's published geometry for any package. The diff-review header shows `~` for the home directory.
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
  - @anorebel/pi-ano-shared@0.1.1
