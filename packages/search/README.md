# @anorebel/pi-ano-search

One `search` tool for the web, public code and reading known URLs. Keyless providers work out of
the box (DuckDuckGo, grep.app, direct fetch with a Jina Reader fallback), and Exa and Sourcegraph
are used when their keys are set. A failing provider falls through to the next. Results are
cached, carry stable references for follow-up reads, and can be re-ranked by a model you choose.

![Search settings](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/search.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-search
```

It replaces `pi-web-access` and `pi-web-search`; remove those first.

As a library (providers, cache, refs, URL reader with SSRF guard): `npm install @anorebel/pi-ano-search`
or `jsr:@anorebel/pi-ano-search`, with subpath `./migrate`.

## What it adds

| Kind | Name | Use |
|---|---|---|
| Tool | `search` | Exactly one of `query`, `urls` or `ref`; optional `scope` (`web`, `code`, `both`), `recency`, `domains`, `effort` (`fast`, `thorough`), `find`. |
| Command | `/search` | Prints provider order, ranking model and cache lifetime. |
| Settings tab | Search | Provider order, ranking, inline budget, cache, reader limit (read-only). |

```json
{ "query": "useSyncExternalStore repo:vercel/next.js", "scope": "code" }
{ "ref": "3", "find": "timeout" }
```

## Configuration

`~/.pi/agent/pi-ano/search.json` (all keys optional):

| Key | Default | Meaning |
|---|---|---|
| `providers` | `["duckduckgo", "exa", "grep.app", "sourcegraph"]` | Order to try. Unknown names are ignored with a warning. |
| `rankingModel` | unset | `provider/model` that orders `thorough` results and flags harmful ones. |
| `maxInlineChars` | `8000` | Inline result budget; larger results return excerpts plus a reference. |
| `cacheTtlMs` | `3600000` | Cache lifetime (60 minutes). |
| `readerLimit` | `8000` | Characters kept from a fetched page. |

Environment: `EXA_API_KEY` enables Exa, `SOURCEGRAPH_TOKEN` enables Sourcegraph.

## How it connects

- Registers the Search tab with [`@anorebel/pi-ano-settings`](https://github.com/AnoRebel/pi-ano/tree/main/packages/settings#readme).
- [`@anorebel/pi-ano`](https://github.com/AnoRebel/pi-ano/tree/main/packages/pi-ano#readme)'s `migrate` imports
  an old `~/.pi/agent/web-search.json` through this package's `./migrate`.

Providers, ranking and data handling: [docs/search.md](https://github.com/AnoRebel/pi-ano/blob/main/docs/search.md).

MIT License
