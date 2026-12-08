# Search

One `search` tool covers web, public code and reading known URLs.

```json
{ "query": "AbortSignal.timeout" }
{ "query": "useSyncExternalStore repo:vercel/next.js", "scope": "code" }
{ "urls": ["https://example.com/docs"] }
{ "ref": "3", "find": "timeout" }
```

Provide exactly one of `query`, `urls` or `ref`. Optional `scope` (`web`, `code`, `both`),
`recency`, `domains`, `effort` (`fast`, `thorough`) and `find` for a stored result.

## Providers

| Scope | Keyless | Optional |
|---|---|---|
| Web | DuckDuckGo HTML | Exa (`EXA_API_KEY`) |
| Code | grep.app | Sourcegraph (`SOURCEGRAPH_TOKEN`) |
| URLs | Direct fetch, Jina Reader fallback | — |

Provider order is configurable in `~/.pi/agent/pi-ano/search.json`. A failing provider is
reported and the next one is tried; when all fail the tool returns a structured error listing
each reason instead of an empty success.

## Results

Every hit carries a title, URL, source, excerpt and a reference. Identical queries are served
from a bounded local cache (default 60 minutes). Results larger than the inline budget are
returned as excerpts plus a reference, so a follow-up `ref` call costs no network request.

## Ranking

Optional and off by default. When `rankingModel` is set, a `thorough` search asks that model to
order the hits and flag harmful or prompt-injected ones; flagged results are marked, never
dropped silently. The model receives the query and result titles, URLs and excerpts only.

## Data handling

Each provider receives only the query the tool sends to it. The tool never sends workspace
files, edits or session history. Fetched pages and search results are untrusted content.

The URL reader refuses non-HTTP URLs and hosts that are, or resolve to, loopback, private,
link-local, CGNAT or unique-local addresses, on the first request and on every redirect hop. The
check runs inside the connection's own DNS lookup, so the socket dials the address that was
vetted; a DNS-rebinding server cannot pass the check and then answer a second lookup with a
private address. TLS still verifies the certificate and sends SNI for the URL's hostname.
Blocked URLs and URLs carrying credentials never go to the Jina fallback.
