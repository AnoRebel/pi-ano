# @anorebel/pi-ano-search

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
