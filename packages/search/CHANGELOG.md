# @anorebel/pi-ano-search

## 0.20.0

### Patch Changes

- Updated dependencies [d457d64]
  - @anorebel/pi-ano-shared@0.20.0

## 0.19.2

### Patch Changes

- @anorebel/pi-ano-shared@0.19.2

## 0.19.1

### Patch Changes

- @anorebel/pi-ano-shared@0.19.1

## 0.19.0

### Patch Changes

- Updated dependencies [fda23dc]
  - @anorebel/pi-ano-shared@0.19.0

## 0.18.1

### Patch Changes

- @anorebel/pi-ano-shared@0.18.1

## 0.18.0

### Minor Changes

- 9178f66: Merge fifteen packages into seven. `@anorebel/pi-ano-ui` now also holds the settings hub, the
  TODOS/SUBAGENTS/DIAGNOSTICS panel sources, the clipboard preview, the prompt stash and diff review;
  `@anorebel/pi-ano-automode` holds ask; `@anorebel/pi-ano-misc` holds the pringled helpers and memory.
  Commands, keys, settings tabs, config files and session data are unchanged, and each extension can
  still be switched off on its own with a filter in `settings.json`.
  
  `pi-ano migrate` and `pi-ano install` replace entries for the retired packages
  (`@anorebel/pi-ano-settings`, `-panels`, `-clipboard`, `-prompt-stash`, `-diff-review`, `-ask`,
  `-pringled`, `-memory`), and add automode before ui so the permission gate runs first. The settings
  owner API is `registerOwner` in `@anorebel/pi-ano-shared` (it was `@anorebel/pi-ano-settings/owners`).
  Pi-Bolt now compiles the pringled helpers too: misc no longer declares pi-feedback as a peer.

### Patch Changes

- Updated dependencies [9178f66]
  - @anorebel/pi-ano-shared@0.18.0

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

### Minor Changes

- 30fda0b: Search results now say where they stop. When a limit applied, a short `note:` line follows the hits: results capped (with the total found), duplicates merged, results outside `domains` dropped, a thin answer, a thorough search with a failed provider, every provider judged off-topic, `recency` not applied or not understood, or a page cut when fetched. An empty answer says it is not proof of absence. Notes are also in `details.notes` and `structuredContent.notes`; a search with no limits adds nothing. Providers can declare `recency: true` when they filter by date.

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

### Patch Changes

- Updated dependencies [142e354]
- Updated dependencies [d232d4d]
  - @anorebel/pi-ano-settings@0.9.0
  - @anorebel/pi-ano-shared@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [2aabed0]
- Updated dependencies [6bc4423]
  - @anorebel/pi-ano-shared@0.8.0
  - @anorebel/pi-ano-settings@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [7686867]
- Updated dependencies [9897100]
  - @anorebel/pi-ano-settings@0.7.0
  - @anorebel/pi-ano-shared@0.7.0

## 0.6.2

### Patch Changes

- @anorebel/pi-ano-settings@0.6.2
  - @anorebel/pi-ano-shared@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [4856a70]
  - @anorebel/pi-ano-settings@0.6.1
  - @anorebel/pi-ano-shared@0.6.1

## 0.6.0

### Patch Changes

- @anorebel/pi-ano-settings@0.6.0
  - @anorebel/pi-ano-shared@0.6.0

## 0.5.0

### Patch Changes

- @anorebel/pi-ano-settings@0.5.0
  - @anorebel/pi-ano-shared@0.5.0

## 0.4.3

### Patch Changes

- @anorebel/pi-ano-settings@0.4.3
  - @anorebel/pi-ano-shared@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [dafcee9]
  - @anorebel/pi-ano-settings@0.4.2
  - @anorebel/pi-ano-shared@0.4.2

## 0.4.1

### Patch Changes

- @anorebel/pi-ano-settings@0.4.1
  - @anorebel/pi-ano-shared@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [9ba00cb]
  - @anorebel/pi-ano-shared@0.4.0
  - @anorebel/pi-ano-settings@0.4.0

## 0.3.0

### Patch Changes

- 43ad222: The settings hub gets an Enter behaviour for every row. Choices open a searchable picker with descriptions and the current value marked; model rows list the signed-in models grouped by provider; text, number and secret rows get an inline input with validation (secrets masked, never shown); list rows get a multi-select that enables, disables and reorders with keys or the mouse; actions run at once; read-only rows are dimmed, tagged and say where to change them. Owner tabs apply immediately with a `✓` line and Undo; changes that relax a protection ask first through the owner's new `confirm()`. The Models tab edits the session model and thinking level, and saves the default model, default thinking and Ctrl+P models through Pi's settings (probed per method for older hosts). Automode edits the gate, mode (Allow all confirmed, session only), classifier model and threshold; Ask edits placement, the legacy tool and notifications; Search edits provider order, keys, ranking and off-topic models and limits; MCP server rows prepare pi-mcp-adapter's own enable/disable command; Jobs stop actions ask first. The shared `SettingsRow` contract adds kinds (`model`, `text`, `number`, `secret`, `list`, `action`) and fields additively; `saveDialogPlacement` writes one dialog's placement. The picker and inputs are exported from `@anorebel/pi-ano-settings/editors`.
- Updated dependencies [43ad222]
- Updated dependencies [bc3db79]
- Updated dependencies [d6b75ae]
  - @anorebel/pi-ano-settings@0.3.0
  - @anorebel/pi-ano-shared@0.3.0

## 0.2.0

### Patch Changes

- 48ee1f0: Search: add Brave, Parallel (over MCP, keyless), GitHub code search and Context7 providers; keys
  from the environment or `keys` in search.json, never shown or logged. Query-aware 400-character
  excerpts and one packed budget replace the 8,000-character cut, and each URL in a multi-URL read
  gets its own share with an exact `ref@offset` continuation, so later pages no longer vanish. The
  reader handles content types (PDF notice, binary refusal, charsets, main-content HTML), reads
  GitHub file pages raw, and verifies Jina replies. Optional off-topic model, `outputSchema` with
  `structuredContent`, prompt snippet and guidelines, and a `/search` panel for providers and keys.
  grep.app now turns `repo:`/`language:` into filters. Fix: the extension's URL reader passed the
  global `fetch` and so bypassed its DNS-pinned connection; it now uses it.
- @anorebel/pi-ano-settings@0.2.0
  - @anorebel/pi-ano-shared@0.2.0

## 0.1.1

### Patch Changes

- Updated dependencies [9498c7f]
- Updated dependencies [5fffcab]
- Updated dependencies [7138fa2]
  - @anorebel/pi-ano-shared@0.1.1
  - @anorebel/pi-ano-settings@0.1.1
