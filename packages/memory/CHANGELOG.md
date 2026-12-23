# @anorebel/pi-ano-memory

## 0.17.0

### Patch Changes

- Updated dependencies [3ee055d]
  - @anorebel/pi-ano-ui@0.17.0
  - @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [97f7497]
  - @anorebel/pi-ano-ui@0.16.0
  - @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies [a231eaa]
  - @anorebel/pi-ano-ui@0.15.1
  - @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-ui@0.15.0
  - @anorebel/pi-ano-shared@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [50ae6a9]
- Updated dependencies [c908439]
  - @anorebel/pi-ano-ui@0.14.0
  - @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- @anorebel/pi-ano-shared@0.13.1
  - @anorebel/pi-ano-ui@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-shared@0.13.0
  - @anorebel/pi-ano-ui@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [845bed6]
- Updated dependencies [8198580]
- Updated dependencies [64c8a6c]
  - @anorebel/pi-ano-shared@0.12.0
  - @anorebel/pi-ano-ui@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-shared@0.11.1
  - @anorebel/pi-ano-ui@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-shared@0.11.0
  - @anorebel/pi-ano-ui@0.11.0

## 0.10.1

### Patch Changes

- Updated dependencies [98605cd]
  - @anorebel/pi-ano-ui@0.10.1
  - @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- Updated dependencies [1fc2d17]
  - @anorebel/pi-ano-ui@0.10.0
  - @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-shared@0.9.0
  - @anorebel/pi-ano-ui@0.9.0

## 0.8.0

### Minor Changes

- 6bc4423: New optional package `@anorebel/pi-ano-memory`, off by default: a TypeScript port of pi-sleep-agent. It captures observations while you work, consolidates them in the background into provisional candidates (with Pi's current model, a chosen model or a CLI such as `claude -p`), and keeps permanent memory only after you promote it with `/sleep review` or `/sleep promote`. Safety follows upstream: redaction, quarantine, provenance rules, refusal as a verdict. Approved and provisional memory is injected as one cache-stable block within a character budget (default 3,000). The settings hub gains a Memory tab, and `pi-ano install` installs the package (still off); `migrate` leaves it alone.

### Patch Changes

- 2aabed0: `/diff` can use your own diff tools, both optional and off by default (Settings → Appearance → Git diff, or `pi-ano/diff.json`; changes apply at once). A **formatter** (delta, diff-so-fancy or a custom command, `{width}` = pane width) colours each file's diff in the overlay; only SGR colours from its output are shown, and any failure falls back to the built-in diff with a one-line note. A **viewer app** (lazygit, `hunk diff`, `tig status`, gitui or custom) takes over the terminal in the repository root from `/diff`, the `[Git diff]` button or `o` in the overlay, the way Pi runs its external editor; `/diff --builtin` always opens the overlay. Shared gains `splitCommand` (moved from memory, which re-exports it) and `GIT_CHANGED_EVENT`, which the UI's FILES panel listens to after a viewer app exits. The settings README notes the new Appearance group.
- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0
  - @anorebel/pi-ano-ui@0.8.0
