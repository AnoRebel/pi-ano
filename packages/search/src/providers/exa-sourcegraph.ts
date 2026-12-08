import type { Provider, SearchHit } from "../types.js";

const strip = (value: unknown): string => (typeof value === "string" ? value.replace(/<[^>]*>/g, "").trim() : "");

/** Exa requires a key; results carry text excerpts. */
export function parseExa(payload: unknown): SearchHit[] {
  const results = (payload as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  const hits: SearchHit[] = [];
  results.slice(0, 10).forEach((entry, index) => {
    const value = entry as Record<string, unknown>;
    const url = typeof value.url === "string" ? value.url : "";
    if (!url) return;
    const title = strip(value.title) || url;
    const snippet = strip(value.text ?? value.summary);
    hits.push({
      id: `exa-${index}`,
      title,
      url,
      source: "exa",
      ...(snippet ? { snippet } : {}),
      kind: "web",
    });
  });
  return hits;
}

export function exaProvider(options: { apiKey?: string; fetcher?: typeof fetch }): Provider | undefined {
  const apiKey = options.apiKey;
  if (!apiKey) return undefined;
  const fetcher = options.fetcher ?? fetch;
  return {
    name: "exa",
    scopes: ["web"],
    async search(query, { signal }) {
      const response = await fetcher("https://api.exa.ai/search", {
        method: "POST",
        ...(signal ? { signal } : {}),
        headers: { "content-type": "application/json", "x-api-key": apiKey },
        body: JSON.stringify({ query, numResults: 10, contents: { text: { maxCharacters: 1200 } } }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseExa(await response.json());
    },
  };
}

/** Sourcegraph's public search stream; parse the final results payload. */
export function parseSourcegraph(payload: unknown): SearchHit[] {
  const results = (payload as { data?: { search?: { results?: { results?: unknown } } } } | null)?.data?.search?.results?.results;
  if (!Array.isArray(results)) return [];
  const hits: SearchHit[] = [];
  results.slice(0, 10).forEach((entry, index) => {
    const value = entry as Record<string, unknown>;
    if (value.__typename !== "FileMatch") return;
    const file = value.file as Record<string, unknown> | undefined;
    const repo = (file?.repository as Record<string, unknown> | undefined)?.name;
    const path = file?.path;
    if (typeof repo !== "string" || typeof path !== "string") return;
    const lineMatches = Array.isArray(value.lineMatches) ? value.lineMatches : [];
    const first = lineMatches[0] as Record<string, unknown> | undefined;
    const snippet = typeof first?.preview === "string" ? first.preview : undefined;
    hits.push({
      id: `sourcegraph-${index}`,
      title: `${repo}/${path}`,
      url: `https://sourcegraph.com/${repo}/-/blob/${path}`,
      repo,
      path,
      source: "sourcegraph",
      ...(snippet ? { snippet } : {}),
      kind: "code",
    });
  });
  return hits;
}

const SOURCEGRAPH_QUERY = `query ($query: String!) {
  search(query: $query) {
    results {
      results {
        __typename
        ... on FileMatch { file { path repository { name } } lineMatches { preview lineNumber } }
      }
    }
  }
}`;

export function sourcegraphProvider(options: { token?: string; fetcher?: typeof fetch }): Provider | undefined {
  const token = options.token;
  if (!token) return undefined;
  const fetcher = options.fetcher ?? fetch;
  return {
    name: "sourcegraph",
    scopes: ["code"],
    async search(query, { signal }) {
      const response = await fetcher("https://sourcegraph.com/.api/graphql", {
        method: "POST",
        headers: { authorization: `token ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ query: SOURCEGRAPH_QUERY, variables: { query } }),
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseSourcegraph(await response.json());
    },
  };
}
