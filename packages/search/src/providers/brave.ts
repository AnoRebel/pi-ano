// Adapted from pi-web-search (MIT, Gagan Devagiri): providers/brave.ts.
import type { Provider, SearchHit } from "../types.js";
import { includeDomains, publicUrl, record, recencyCode, stripMarkup } from "./util.js";

export const BRAVE_SEARCH_URL = "https://api.search.brave.com/res/v1/web/search";
const FRESHNESS = { d: "pd", w: "pw", m: "pm", y: "py" } as const;

/** Brave's web search payload; results without a public URL are dropped. */
export function parseBrave(payload: unknown): SearchHit[] {
  const results = record(record(payload)?.web)?.results;
  if (!Array.isArray(results)) return [];
  const hits: SearchHit[] = [];
  for (const entry of results) {
    const value = record(entry);
    const url = publicUrl(value?.url);
    if (!value || !url) continue;
    const extra = Array.isArray(value.extra_snippets) ? value.extra_snippets.filter((item): item is string => typeof item === "string") : [];
    const snippet = [stripMarkup(value.description), ...extra.map(stripMarkup)].filter(Boolean).join("\n");
    hits.push({ id: `brave-${hits.length}`, title: stripMarkup(value.title) || url, url, source: "brave", ...(snippet ? { snippet } : {}), kind: "web" });
    if (hits.length >= 10) break;
  }
  return hits;
}

export function braveProvider(options: { apiKey?: string; fetcher?: typeof fetch }): Provider | undefined {
  const apiKey = options.apiKey;
  if (!apiKey) return undefined;
  const fetcher = options.fetcher ?? fetch;
  return {
    name: "brave",
    scopes: ["web"],
    recency: true,
    async search(query, { signal, recency, domains }) {
      const url = new URL(BRAVE_SEARCH_URL);
      const site = includeDomains(domains);
      url.searchParams.set("q", site.length === 1 ? `${query} site:${site[0]}` : query);
      url.searchParams.set("count", "10");
      url.searchParams.set("text_decorations", "false");
      url.searchParams.set("extra_snippets", "true");
      const code = recencyCode(recency);
      if (code) url.searchParams.set("freshness", FRESHNESS[code]);
      const response = await fetcher(url.href, {
        headers: { accept: "application/json", "x-subscription-token": apiKey },
        ...(signal ? { signal } : {}),
      });
      if (response.status === 401 || response.status === 403) throw new Error(`HTTP ${response.status}: Brave rejected the key`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseBrave(await response.json());
    },
  };
}
