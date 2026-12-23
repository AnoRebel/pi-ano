# @anorebel/pi-ano-search

One `search` tool for the web, public code and reading known URLs. Keyless providers work out of
the box (DuckDuckGo, Parallel, grep.app, Context7, and a direct reader with a Jina Reader
fallback); Brave, Exa, GitHub and Sourcegraph are used when their keys are set. A failing or
off-topic provider falls through to the next. Results show query-aware excerpts within one
budget, are cached, carry stable references for follow-up reads, and can be re-ranked by a model
you choose.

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
| Command | `/search` | Panel to toggle providers and set keys, the ranking model and the off-topic model. |
| Settings tab | Search | Provider order (enable and reorder) and toggles, keys (typed masked, stored like `/search` does, only their source shown), ranking and off-topic models, budget, cache and reader limit; each saves at once. Read-only while `search.json` is invalid. |

```json
{ "query": "useSyncExternalStore repo:vercel/next.js", "scope": "code" }
{ "query": "middleware library:/vercel/next.js", "scope": "code" }
{ "ref": "3", "find": "timeout" }
```

Results say where they stop. When a limit applied, one `note:` line per limit follows the hits:
results capped at 10 (with the total found), duplicates merged, results outside `domains`
dropped, a thin answer (under 3 hits), a thorough search where a provider failed, every provider
judged off-topic, `recency` not applied by the provider that answered (only Brave and DuckDuckGo
filter by date) or not understood, and a page cut at `readerLimit` when fetched. An empty answer
adds that it is not proof of absence. The same lines are in the tool's `details.notes` and
`structuredContent.notes`. A plain search that hit no limit adds nothing.

## Configuration

`~/.pi/agent/pi-ano/search.json` (all keys optional):

| Key | Default | Meaning |
|---|---|---|
| `providers` | `["brave", "exa", "duckduckgo", "parallel", "grep.app", "github", "sourcegraph", "context7"]` | Order to try. Unknown names are ignored with a warning. |
| `keys` | unset | Provider keys (`brave`, `exa`, `parallel`, `github`, `sourcegraph`, `context7`); environment variables win. |
| `rankingModel` | unset | `provider/model` that orders `thorough` results and flags harmful ones. |
| `offTopicModel` | unset | `provider/model` that judges fast web results; off-topic ones fall through to the next provider. |
| `maxInlineChars` | `8000` | Inline budget shared by all results; each URL read gets its own share. |
| `cacheTtlMs` | `3600000` | Cache lifetime (60 minutes). |
| `readerLimit` | `64000` | Characters stored from a fetched page; previews continue with `{"ref": "n@offset"}`. |

Environment: `BRAVE_API_KEY` (or `BRAVE_SEARCH_API_KEY`), `EXA_API_KEY`, `PARALLEL_API_KEY`,
`GITHUB_TOKEN` (or `GH_TOKEN`), `SOURCEGRAPH_TOKEN`, `CONTEXT7_API_KEY`. Keys are never shown or
logged.

## How it connects

- Registers the Search tab with the settings hub in [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#settings-hub).
- [`@anorebel/pi-ano`](https://github.com/AnoRebel/pi-ano/tree/main/packages/pi-ano#readme)'s `migrate` imports
  an old `~/.pi/agent/web-search.json` through this package's `./migrate`.

Parts are adapted from [pi-web-search](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-web-search)
(MIT, Copyright (c) 2026 Gagan Devagiri).

Providers, ranking, token footprint and data handling: [docs/search.md](https://github.com/AnoRebel/pi-ano/blob/main/docs/search.md).

MIT License
