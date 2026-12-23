# @anorebel/pi-ano-pringled

## 0.17.0

### Patch Changes

- @anorebel/pi-ano-settings@0.17.0
  - @anorebel/pi-ano-shared@0.17.0

## 0.16.0

### Patch Changes

- @anorebel/pi-ano-settings@0.16.0
  - @anorebel/pi-ano-shared@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies [a231eaa]
- Updated dependencies [90530a9]
  - @anorebel/pi-ano-settings@0.15.1
  - @anorebel/pi-ano-shared@0.15.1

## 0.15.0

### Patch Changes

- Updated dependencies [3904ead]
  - @anorebel/pi-ano-shared@0.15.0
  - @anorebel/pi-ano-settings@0.15.0

## 0.14.0

### Patch Changes

- @anorebel/pi-ano-settings@0.14.0
  - @anorebel/pi-ano-shared@0.14.0

## 0.13.1

### Patch Changes

- Updated dependencies [249dd06]
  - @anorebel/pi-ano-settings@0.13.1
  - @anorebel/pi-ano-shared@0.13.1

## 0.13.0

### Patch Changes

- @anorebel/pi-ano-settings@0.13.0
  - @anorebel/pi-ano-shared@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [845bed6]
  - @anorebel/pi-ano-shared@0.12.0
  - @anorebel/pi-ano-settings@0.12.0

## 0.11.1

### Patch Changes

- @anorebel/pi-ano-settings@0.11.1
  - @anorebel/pi-ano-shared@0.11.1

## 0.11.0

### Patch Changes

- @anorebel/pi-ano-settings@0.11.0
  - @anorebel/pi-ano-shared@0.11.0

## 0.10.1

### Patch Changes

- @anorebel/pi-ano-settings@0.10.1
  - @anorebel/pi-ano-shared@0.10.1

## 0.10.0

### Patch Changes

- @anorebel/pi-ano-settings@0.10.0
  - @anorebel/pi-ano-shared@0.10.0

## 0.9.0

### Minor Changes

- d232d4d: `/feedback`'s browser review is now an optional ~195 MB add-on instead of a pringled dependency, so a fresh `bunx @anorebel/pi-ano install` drops from about 220 MB to about 25 MB. pi-feedback is an optional peer of pringled. When difit is missing, `/feedback` explains the add-on and offers to install it, then continues. You can also install it with `pi-ano install --feedback`, manage it with `pi-ano feedback install|remove|status`, or use the **Browser review (/feedback)** rows on the Helpers tab of `/settings`. It is installed with npm into `~/.pi/agent/pi-ano/vendor/feedback` and is never loaded as a Pi extension. Changes apply without a reload.

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-settings@0.9.0
  - @anorebel/pi-ano-shared@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-settings@0.8.0

## 0.7.0

### Minor Changes

- e943422: Helpers: `Tab` or `→` takes the `/next` suggestion into an empty composer (typing hides it, `Esc` dismisses it), and `"headsUp": { "send": true }` in Pi's settings hands automatic heads-up notes to Pi, replacing pi-next-prompt and pi-heads-up.

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-settings@0.7.0

## 0.6.2

### Patch Changes

- @anorebel/pi-ano-settings@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [4856a70]
  - @anorebel/pi-ano-settings@0.6.1

## 0.6.0

### Patch Changes

- @anorebel/pi-ano-settings@0.6.0

## 0.5.0

### Patch Changes

- @anorebel/pi-ano-settings@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-settings@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-settings@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-settings@0.4.1

## 0.4.0

### Patch Changes

- @anorebel/pi-ano-settings@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [43ad222]
- Updated dependencies [bc3db79]
- Updated dependencies [d6b75ae]
  - @anorebel/pi-ano-settings@0.3.0

## 0.2.0

### Patch Changes

- @anorebel/pi-ano-settings@0.2.0

## 0.1.1

### Patch Changes

- 7138fa2: The hub's Helpers tab works: pringled registers it as a settings owner. Removed hub tabs and handoffs nothing provides (`/ui settings`, `/atelier`, `/permissions`, `/remote`, the empty UI and Subagents tabs) and the Atelier-era owner adapters, the hub's unused appearance and helpers drafts, row reordering, and the unused display types in shared.
- Updated dependencies [7138fa2]
  - @anorebel/pi-ano-settings@0.1.1
