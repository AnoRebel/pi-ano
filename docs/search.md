# Search

One `search` tool covers web, public code and reading known URLs.

```json
{ "query": "AbortSignal.timeout" }
{ "query": "useSyncExternalStore repo:vercel/next.js", "scope": "code" }
{ "query": "middleware library:/vercel/next.js", "scope": "code" }
{ "urls": ["https://example.com/docs", "https://github.com/oven-sh/bun/blob/main/README.md"] }
{ "ref": "3", "find": "timeout" }
{ "ref": "3@2358" }
```

Provide exactly one of `query`, `urls` or `ref`. Optional `scope` (`web`, `code`, `both`),
`recency` (`day`, `week`, `month`, `year`), `domains` (hostnames, `-` prefix excludes),
`effort` (`fast`, `thorough`) and `find` for a stored result.

## Providers

| Provider | Scope | Key | Notes |
|---|---|---|---|
| Brave | web | `BRAVE_API_KEY` or `BRAVE_SEARCH_API_KEY` | Recency and a single `domains` entry are applied on the server. |
| Exa | web | `EXA_API_KEY` | Returns long excerpts; previews pick the passage that matches the query. |
| DuckDuckGo HTML | web | none | Recency and a single domain are passed as `df` and `site:`. |
| Parallel | web | none, or `PARALLEL_API_KEY` | Called over its MCP endpoint (`search.parallel.ai/mcp`); one session per search. |
| grep.app | code | none | `repo:` and `language:` become filters, not searched text. |
| GitHub code search | code | `GITHUB_TOKEN` or `GH_TOKEN` | Only repositories GitHub reports as public are returned. |
| Sourcegraph | code | `SOURCEGRAPH_TOKEN` | GraphQL search. |
| Context7 | code | none, or `CONTEXT7_API_KEY` | Library docs. A `library:/owner/name` query goes to Context7 first. |
| URL reader | urls | none | Direct fetch, Jina Reader fallback (see Data handling). |

Default order: `brave, exa, duckduckgo, parallel` for web and `grep.app, github, sourcegraph,
context7` for code. Keyed providers are skipped until their key is set, so out of the box web
search is DuckDuckGo then Parallel, and code search is grep.app then Context7.

A fast search stops at the first provider with results. A thorough search combines the first two
providers that answer. A failing provider is reported and the next one is tried; when all fail the
tool returns a structured error listing each reason. With `domains`, hits outside the requested
hosts are dropped whatever the provider returned.

### Keys

Keys are read from the environment first, then from `keys` in
`~/.pi/agent/pi-ano/search.json` (written with mode 0600):

```json
{ "keys": { "brave": "…", "github": "…" } }
```

Accepted names: `brave`, `exa`, `parallel`, `github`, `sourcegraph`, `context7`. Keys are sent
only to their own provider, in a header, never in a URL. They are never shown: `/search` and the
settings tab report where a key comes from (`set (BRAVE_API_KEY)`, `set (search.json)` or
`not set`), and any provider error that contains a key has it replaced with `[redacted]`.

## Settings

`/search` opens a panel (an overlay centred beside the pi-ano sidebar) that toggles providers and
sets or clears keys, the ranking model and the off-topic model. Keys are typed into Pi's input
dialog. Outside the terminal UI, `/search` prints the current order and models.

The Search tab of `/settings-hub` edits the same settings and saves each change at once: the
provider order (enable, disable and reorder), keys (typed masked and written to `search.json` as
`/search` does; only their source is shown), the ranking and off-topic models (picked from the
signed-in models), the inline budget, cache minutes and reader limit. While `search.json` is
invalid every row is read-only.

## Results

Every hit carries a title, URL, source, excerpt and a reference. Identical queries are served
from a bounded local cache (default 60 minutes).

Output is bounded by `maxInlineChars` (default 8,000 characters), counting every label. Search
hits show the passage of at most 400 characters that best matches the query (BM25 over the
hit's own passages); the full excerpt stays behind the hit's ref. Whole records are packed in
order; records that do not fit are listed by ref instead of being cut.

Each URL in a `urls` call gets its own share of the budget, so the third page of a three-page read
is no longer cut away by the first. A preview ends on a paragraph, sentence or word, followed by
the exact call that continues it, for example `[more: {"ref":"3@2358"}]`. Ref reads and `find` use
the stored page and make no network request. A failing URL is reported without hiding the pages
that were read.

The tool also returns `structuredContent` that matches its declared `outputSchema`: hits with
their previews, continuation refs, failures and errors. Codemode scripts receive it instead of
the text; it never contains full pages.

## Ranking and off-topic check

Both are optional and off by default, and both name a `provider/model` from Pi's model registry.

`rankingModel` orders `thorough` results and flags harmful or prompt-injected ones; flagged
results are marked, never dropped silently.

`offTopicModel` judges fast web results before the search settles on them. The model sees the
query and up to ten hits (title, URL, 400-character excerpt) with pi-web-search's off-topic
question and answers with a probability; at 0.85 or above the next web provider is tried. The
last provider is never judged, an unavailable model keeps the results, and when every provider is
judged off-topic the first answer is kept. Unlike pi-web-search, which pins one calibrated model,
the threshold here is applied to whichever model you configure.

## Context cost

Measured like pi-web-search's benchmark: the Pi SDK's search declaration plus the system-prompt
delta, `ceil(characters / 4)`, not provider tokenizer billing.

| | pi-ano before | pi-ano now | pi-web-search 0.5.0 |
|---|---:|---:|---:|
| Declaration | 169 | 169 | 317 |
| Prompt delta | 0 | 72 | 66 |
| Declaration + prompt | 169 | 241 | 383 |

The prompt delta is the one-line `promptSnippet` (custom tools without one are left out of Pi's
tool list) and two `promptGuidelines` bullets. `test/upstream.test.ts` fails if the declaration
passes 180 tokens or declaration plus prompt passes 250.

On the fixture in `packages/search/test/fixtures.ts` (ten hits with 1,200-character excerpts),
a search result fell from 2,015 tokens with 7 of 10 hits visible to 1,088 tokens with all 10.
pi-web-search reports a median of 1,014 tokens on its own inputs. A three-page URL read now shows
all three pages in 1,819 tokens; before, the joined text was cut at 8,000 characters and only the
first page was visible.

Limit notes (one `note:` line each, after the hits, only when the limit applied) cost 8 to 25
tokens per line: 8 for merged duplicates, about 20 for the 10-result cap, 25 for a page cut at
fetch or an unknown `recency`. An empty answer's error grows by 25 tokens for the "not proof of
absence" hint. A fast search that returns 3 to 10 unique hits with no failures, filters or
`recency` adds 0 tokens: the fixture result above is byte-identical. `test/notes.test.ts`
checks every note and the empty case.

## Data handling

Each provider receives only the query the tool sends to it. The tool never sends workspace
files, edits or session history. Fetched pages and search results are untrusted content.

The URL reader refuses non-HTTP URLs and hosts that are, or resolve to, loopback, private,
link-local, CGNAT or unique-local addresses, on the first request and on every redirect hop. The
check runs inside the connection's own DNS lookup, so the socket dials the address that was
vetted; a DNS-rebinding server cannot pass the check and then answer a second lookup with a
private address. TLS still verifies the certificate and sends SNI for the URL's hostname.

The reader decodes the page's declared charset and works by content type: HTML is reduced to its
`<main>` or `<article>` text with headings, lists and paragraph breaks kept; text formats (plain,
Markdown, JSON, XML, YAML, JavaScript) pass through; PDFs return a notice to download the file;
other binary formats are refused. GitHub file pages (`/blob/`) are read from
`raw.githubusercontent.com`. Up to `readerLimit` characters (default 64,000) are stored per page.

An HTML page with almost no readable text (usually one that needs JavaScript) or a failed direct
read falls back to Jina Reader. Blocked URLs, URLs carrying credentials, PDFs and binary files
never go to Jina, and a Jina reply for a different URL than the one requested is withheld.

## Credits

Brave, GitHub, Context7 and Parallel providers, the MCP client, query-aware excerpts, the
off-topic question and parts of the document reader are adapted from
[pi-web-search](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-web-search)
(MIT, Copyright (c) 2026 Gagan Devagiri). Not ported: Exa's keyless MCP mode, the evidence
store's cursor paging (refs with `@offset` cover it), Readability/Turndown extraction in a
worker, GitHub repository/issue/PR readers, the `gh` CLI token lookup, Pi `auth.json` key storage,
quota cooldowns and the bundled calibrated classifier pin.
