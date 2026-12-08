import { DEFAULT_SEARCH_CONFIG, type SearchConfig } from "./config.js";

export interface SearchMigration {
  config: SearchConfig;
  imported: string[];
  dropped: string[];
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const KNOWN: Record<string, string> = { exa: "exa", duckduckgo: "duckduckgo", "grep.app": "grep.app", sourcegraph: "sourcegraph", brave: "brave", parallel: "parallel", github: "github", context7: "context7" };

/** Imports provider order and limits from the previous web-search config. */
export function migrateWebSearch(raw: unknown): SearchMigration {
  const value = record(raw);
  const routing = record(value.searchRouting);
  const oldProviders = routing.providers;
  if (!Array.isArray(oldProviders)) {
    return { config: { ...DEFAULT_SEARCH_CONFIG, providers: [...DEFAULT_SEARCH_CONFIG.providers] }, imported: [], dropped: ["legacy config"] };
  }

  const imported: string[] = [];
  const dropped: string[] = [];
  const providers: string[] = [];
  for (const entry of oldProviders) {
    if (typeof entry !== "string") {
      dropped.push(String(entry));
      continue;
    }
    const mapped = KNOWN[entry.toLowerCase()];
    if (mapped) {
      providers.push(mapped);
      imported.push(entry);
    } else {
      dropped.push(entry);
    }
  }
  if (providers.length === 0) providers.push(...DEFAULT_SEARCH_CONFIG.providers);

  const maxInlineChars = typeof value.maxInlineContentChars === "number" && value.maxInlineContentChars > 0
    ? value.maxInlineContentChars
    : DEFAULT_SEARCH_CONFIG.maxInlineChars;

  return {
    config: {
      version: 1,
      providers,
      maxInlineChars,
      cacheTtlMs: DEFAULT_SEARCH_CONFIG.cacheTtlMs,
      readerLimit: DEFAULT_SEARCH_CONFIG.readerLimit,
    },
    imported,
    dropped,
  };
}
