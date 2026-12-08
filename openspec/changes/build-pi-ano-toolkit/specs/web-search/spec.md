# Spec Delta

## Purpose

Defines the search capability the toolkit exposes to the model: one tool for web search, code search and page reading, with cited compact results, keyless defaults, optional provider credentials and optional ranking on both Pi and Pi-Bolt.

## ADDED Requirements

### Requirement: One search tool with an explicit input mode
The toolkit SHALL expose a single `search` tool that accepts exactly one of a query, a set of URLs, or a stored result reference, plus optional scope, recency and domain filters, and SHALL reject ambiguous or empty input with an actionable message.

#### Scenario: Web query
- **WHEN** the model calls the tool with `{ "query": "…" }`
- **THEN** the tool performs a web search, returns cited results, and reports which source answered

#### Scenario: Ambiguous input
- **WHEN** the model supplies both a query and URLs, or supplies neither
- **THEN** the tool returns a validation error naming the accepted forms and performs no network request

#### Scenario: Multiple queries
- **WHEN** the model supplies two or three queries in one call
- **THEN** the tool answers each and labels results by query

### Requirement: Keyless operation
Without any API key the tool SHALL still search the web, search code and read a URL through at least one available provider per scope, and SHALL name the key that would unlock an optional provider when one is unavailable.

#### Scenario: Fresh install
- **WHEN** no search credential is configured
- **THEN** a web query, a code query and a URL read each succeed through keyless providers

#### Scenario: Optional provider disabled
- **WHEN** a key-gated provider has no credential
- **THEN** it is skipped without an error and the settings panel shows what the key would enable

### Requirement: Provider routing and fallback
Provider order SHALL be configurable per scope. When a provider returns nothing, times out, reports quota or network failure, or returns an invalid response, the tool SHALL try the next provider and SHALL report partial results rather than an empty success.

#### Scenario: Primary provider fails
- **WHEN** the first web provider times out
- **THEN** the next configured provider answers and the result names the failing provider without failing the call

#### Scenario: All providers fail
- **WHEN** every configured provider for a scope fails
- **THEN** the tool returns a structured error with each failure reason and the elapsed time

### Requirement: Cited compact results
Every result SHALL carry a title, URL, source and excerpt, SHALL be addressable by a stable result reference, and SHALL be returned within the configured inline size budget so large pages do not flood the model context.

#### Scenario: Large result set
- **WHEN** a query returns more content than the inline budget allows
- **THEN** the tool returns ranked excerpts plus references, and later calls can read a reference without another network request

#### Scenario: Citation
- **WHEN** the model cites a result
- **THEN** the citation can be resolved to the reported URL and the source that supplied it

### Requirement: Code scope
Code search SHALL search public code through at least one code provider, SHALL return repository, path and line context, and SHALL accept a repository qualifier in the query.

#### Scenario: Repository-scoped query
- **WHEN** the query includes `repo:<owner>/<name>`
- **THEN** results come from that repository when the provider supports the qualifier and say so when it does not

#### Scenario: Library documentation
- **WHEN** the query targets a library API
- **THEN** the tool may use a documentation source and labels those results as documentation

### Requirement: URL reading
The tool SHALL read known URLs in readable or raw mode, SHALL enforce a size and content-type limit, SHALL handle GitHub pages and PDFs, and SHALL fall back to a second reader when the direct fetch fails.

#### Scenario: Direct read fails
- **WHEN** a page blocks direct fetching
- **THEN** the fallback reader is tried and the result states which reader produced the content

#### Scenario: Oversized page
- **WHEN** a page exceeds the configured limit
- **THEN** the tool returns a truncated, labeled excerpt and a reference for further reading

### Requirement: Optional ranking
The tool SHALL support optional ranking by a decision model. Ranking SHALL be off by default, SHALL only run for the configured effort level, and SHALL flag results it judges harmful or prompt-injected without discarding results silently.

#### Scenario: Ranking enabled
- **WHEN** ranking is configured and a thorough search runs
- **THEN** results are ordered by relevance and any flagged result is marked with the reason

#### Scenario: Ranking unavailable
- **WHEN** the ranking model is missing or fails
- **THEN** unranked results are returned with a notice, not an error

### Requirement: Caching and reuse
Repeated identical searches SHALL be served from a bounded local cache within a configurable lifetime, SHALL NOT cache credentials, and SHALL be clearable by command.

#### Scenario: Repeat query
- **WHEN** the same query and filters are issued twice inside the cache lifetime
- **THEN** the second call is served locally and says it came from cache

#### Scenario: Clear cache
- **WHEN** the user clears the search cache
- **THEN** subsequent calls fetch from providers again

### Requirement: Untrusted content and data flow
Search results and fetched pages SHALL be treated and presented as untrusted content, and the toolkit SHALL NOT send workspace files, edits or session history to search or ranking providers.

#### Scenario: Prompt injection in a page
- **WHEN** fetched content contains instructions aimed at the agent
- **THEN** the content remains labeled untrusted data and is not executed as instructions

#### Scenario: Disclosure
- **WHEN** the user inspects settings or documentation
- **THEN** the exact fields sent to each provider and ranking model are documented

### Requirement: Configuration and migration
The toolkit SHALL provide a settings command for provider order, credentials, budget, effort, ranking model and cache, and SHALL import the existing search settings and key names on migration.

#### Scenario: Migrate settings
- **WHEN** the existing search configuration is present at migration time
- **THEN** provider order, fallback reasons, budget and fetch defaults are preserved and reported

#### Scenario: Invalid key
- **WHEN** a configured credential is rejected by its provider
- **THEN** the tool reports the rejected provider and continues with the remaining providers
