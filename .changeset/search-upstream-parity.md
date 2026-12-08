---
"@anorebel/pi-ano-search": patch
---

Search: add Brave, Parallel (over MCP, keyless), GitHub code search and Context7 providers; keys
from the environment or `keys` in search.json, never shown or logged. Query-aware 400-character
excerpts and one packed budget replace the 8,000-character cut, and each URL in a multi-URL read
gets its own share with an exact `ref@offset` continuation, so later pages no longer vanish. The
reader handles content types (PDF notice, binary refusal, charsets, main-content HTML), reads
GitHub file pages raw, and verifies Jina replies. Optional off-topic model, `outputSchema` with
`structuredContent`, prompt snippet and guidelines, and a `/search` panel for providers and keys.
grep.app now turns `repo:`/`language:` into filters. Fix: the extension's URL reader passed the
global `fetch` and so bypassed its DNS-pinned connection; it now uses it.
