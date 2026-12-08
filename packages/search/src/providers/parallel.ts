// Adapted from pi-web-search (MIT, Gagan Devagiri): providers/parallel.ts.
import { searchTerms } from "../previews.js";
import type { Provider, SearchHit } from "../types.js";
import { mcpCallTool } from "./mcp.js";
import { includeDomains, publicUrl, record } from "./util.js";

export const PARALLEL_MCP_URL = "https://search.parallel.ai/mcp";

/** The structured `results` of a web_search call, from structuredContent or a JSON text block. */
export function parseParallel(result: Record<string, unknown>): SearchHit[] {
  let results = record(result.structuredContent)?.results;
  if (!Array.isArray(results) && Array.isArray(result.content)) {
    for (const block of result.content) {
      const text = record(block)?.text;
      if (typeof text !== "string") continue;
      try {
        const parsed = record(JSON.parse(text));
        if (Array.isArray(parsed?.results)) {
          results = parsed.results;
          break;
        }
      } catch {
        // prose is not structured evidence
      }
    }
  }
  if (!Array.isArray(results)) throw new Error("Parallel returned no structured results");
  const hits: SearchHit[] = [];
  for (const entry of results) {
    const item = record(entry);
    const url = publicUrl(item?.url);
    if (!item || !url) continue;
    const excerpts = Array.isArray(item.excerpts) ? item.excerpts.filter((text): text is string => typeof text === "string") : [];
    const snippet = excerpts.join("\n").trim();
    hits.push({ id: `parallel-${hits.length}`, title: typeof item.title === "string" && item.title ? item.title : url, url, source: "parallel", ...(snippet ? { snippet } : {}), kind: "web" });
    if (hits.length >= 10) break;
  }
  return hits;
}

/** Parallel search over its MCP endpoint: anonymous by default, `PARALLEL_API_KEY` for keyed limits and filters. */
export function parallelProvider(options: { apiKey?: string; fetcher?: typeof fetch } = {}): Provider {
  return {
    name: "parallel",
    scopes: ["web"],
    async search(query, { signal, domains }) {
      const terms = searchTerms(query);
      // The original query is the objective; a long one also gets a shorter keyword query.
      const keywords = terms.length > 6 ? terms.slice(0, 6).join(" ") : query;
      const site = includeDomains(domains);
      const headers: Record<string, string> = options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {};
      const result = await mcpCallTool(
        PARALLEL_MCP_URL,
        "web_search",
        { objective: query, search_queries: [site.length === 1 ? `${keywords} site:${site[0]}` : keywords] },
        { ...(options.fetcher ? { fetcher: options.fetcher } : {}), headers, ...(signal ? { signal } : {}) },
      );
      return parseParallel(result);
    },
  };
}
