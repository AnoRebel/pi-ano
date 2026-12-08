// Adapted from pi-web-search (MIT, Gagan Devagiri): providers/context7.ts, library-query.ts.
import type { Provider, SearchHit } from "../types.js";
import { parseCodeQuery, publicUrl, record } from "./util.js";

const ORIGIN = "https://context7.com";
const LIBRARY_ID = /^\/\w[\w.-]*\/\w[\w.-]*(?:@[\w.+-]+)?$/u;

const libraryUrl = (id: unknown): string | undefined =>
  typeof id === "string" && LIBRARY_ID.test(id) ? new URL(id.replace(/@.*$/, ""), ORIGIN).href : undefined;

/**
 * Context7 documentation snippets ranked together. Without a pinned library the snippets of the
 * best-ranked library are kept, so one answer does not mix libraries.
 */
export function parseContext7(payload: unknown, pinned?: string): SearchHit[] {
  const body = record(payload);
  const fallback = libraryUrl(body?.libraryId) ?? libraryUrl(pinned);
  const ranked: { rank: number; library: string; hit: Omit<SearchHit, "id"> }[] = [];
  const add = (entry: Record<string, unknown> | undefined, url: unknown, title: unknown, content: unknown) => {
    const cited = publicUrl(url) ?? libraryUrl(entry?.libraryId) ?? fallback;
    if (!cited || typeof content !== "string" || !content.trim()) return;
    const library = typeof entry?.libraryId === "string" ? entry.libraryId : (pinned ?? "");
    ranked.push({
      rank: typeof entry?.rank === "number" && Number.isFinite(entry.rank) ? entry.rank : Infinity,
      library,
      hit: { title: typeof title === "string" && title ? title : library || cited, url: cited, source: "context7", snippet: content.trim(), kind: "web" },
    });
  };
  for (const raw of Array.isArray(body?.infoSnippets) ? body.infoSnippets : []) {
    const entry = record(raw);
    add(entry, entry?.pageId, entry?.breadcrumb, entry?.content);
  }
  for (const raw of Array.isArray(body?.codeSnippets) ? body.codeSnippets : []) {
    const entry = record(raw);
    const code = Array.isArray(entry?.codeList) ? entry.codeList.map(record).find((item) => typeof item?.code === "string")?.code : undefined;
    add(entry, entry?.codeId, entry?.codeTitle, code ?? entry?.codeDescription);
  }
  ranked.sort((left, right) => left.rank - right.rank);
  const library = pinned ?? ranked[0]?.library;
  return ranked
    .filter((entry) => pinned !== undefined || entry.library === library)
    .slice(0, 10)
    .map((entry, index) => ({ ...entry.hit, id: `context7-${index}` }));
}

/** Library documentation; keyless, with `CONTEXT7_API_KEY` for higher limits. `library:/owner/name` pins a library. */
export function context7Provider(options: { apiKey?: string; fetcher?: typeof fetch } = {}): Provider {
  const fetcher = options.fetcher ?? fetch;
  return {
    name: "context7",
    scopes: ["code"],
    prefers: (query) => parseCodeQuery(query).library !== undefined,
    async search(query, { signal }) {
      const { literal, library } = parseCodeQuery(query);
      const pinned = library && LIBRARY_ID.test(library) ? library : undefined;
      const url = new URL(pinned ? "/api/v2/context" : "/api/v3/search", ORIGIN);
      url.searchParams.set("query", literal.slice(0, 500));
      url.searchParams.set("type", "json");
      if (pinned) url.searchParams.set("libraryId", pinned);
      const response = await fetcher(url.href, {
        headers: { accept: "application/json", ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}) },
        ...(signal ? { signal } : {}),
      });
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseContext7(await response.json(), pinned);
    },
  };
}
