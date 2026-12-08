# @anorebel/pi-ano-automode

## 0.1.1

### Patch Changes

- c0dfbc4: Permission dialogs take part in dialog coordination: they answer the prompt-state query, signal human waits, and wait for another dialog's UI lease. `rememberScope` is retired (grants were always session-only); old configs still load and show a warning.
- 9498c7f: `pi-ano install` and `install:local` replace pi-ano entries from the other source (npm vs a checkout, or another clone), so each package loads once. `shared` declares its `@earendil-works/pi-tui` peer and `automode` its `typebox` peer. Every package now ships its own README.
- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
- Updated dependencies [5fffcab]
  - @anorebel/pi-ano-shared@0.1.1
  - @anorebel/pi-ano-ui@0.1.1
  - @anorebel/pi-ano-settings@0.1.1
  - @anorebel/pi-ano-ask@0.1.1
