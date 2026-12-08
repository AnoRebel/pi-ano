import type { SearchResponse } from "./types.js";

export interface SearchCache {
  get(key: string): SearchResponse | undefined;
  set(key: string, response: SearchResponse): void;
  clear(): void;
  size(): number;
}

export interface CacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/** Bounded TTL cache for identical queries; credentials are never stored. */
export function createSearchCache(options: CacheOptions = {}): SearchCache {
  const ttlMs = options.ttlMs ?? 60 * 60 * 1000;
  const maxEntries = options.maxEntries ?? 100;
  const now = options.now ?? Date.now;
  const entries = new Map<string, { at: number; response: SearchResponse }>();

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (now() - entry.at > ttlMs) {
        entries.delete(key);
        return undefined;
      }
      return { ...entry.response, hits: entry.response.hits.map((hit) => ({ ...hit })), fromCache: true };
    },
    set(key, response) {
      entries.delete(key);
      entries.set(key, { at: now(), response: { ...response, hits: response.hits.map((hit) => ({ ...hit })) } });
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    clear() {
      entries.clear();
    },
    size() {
      return entries.size;
    },
  };
}
