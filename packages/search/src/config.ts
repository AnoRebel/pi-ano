import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";

export interface SearchConfig {
  version: 1;
  providers: string[];
  rankingModel?: string;
  maxInlineChars: number;
  cacheTtlMs: number;
  readerLimit: number;
}

export const DEFAULT_SEARCH_CONFIG: SearchConfig = {
  version: 1,
  providers: ["duckduckgo", "exa", "grep.app", "sourcegraph"],
  maxInlineChars: 8000,
  cacheTtlMs: 60 * 60 * 1000,
  readerLimit: 8000,
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const fail = (message: string): never => {
  throw new Error(`invalid search config: ${message}`);
};

export function parseSearchConfig(raw: unknown): SearchConfig {
  if (raw === undefined) return { ...DEFAULT_SEARCH_CONFIG, providers: [...DEFAULT_SEARCH_CONFIG.providers] };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("expected a JSON object");
  const value = record(raw);
  if (Object.keys(value).length === 0) return { ...DEFAULT_SEARCH_CONFIG, providers: [...DEFAULT_SEARCH_CONFIG.providers] };

  const providers = Array.isArray(value.providers)
    ? value.providers.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    : value.providers === undefined
      ? [...DEFAULT_SEARCH_CONFIG.providers]
      : fail("providers must be an array of names");

  const maxInlineChars = typeof value.maxInlineChars === "number" && value.maxInlineChars > 0 ? value.maxInlineChars : DEFAULT_SEARCH_CONFIG.maxInlineChars;
  const cacheTtlMs = typeof value.cacheTtlMs === "number" && value.cacheTtlMs >= 0 ? value.cacheTtlMs : DEFAULT_SEARCH_CONFIG.cacheTtlMs;
  const readerLimit = typeof value.readerLimit === "number" && value.readerLimit > 0 ? value.readerLimit : DEFAULT_SEARCH_CONFIG.readerLimit;

  return {
    version: 1,
    providers,
    ...(typeof value.rankingModel === "string" && value.rankingModel ? { rankingModel: value.rankingModel } : {}),
    maxInlineChars,
    cacheTtlMs,
    readerLimit,
  };
}

export function loadSearchConfig(): SearchConfig {
  return loadConfig("search", parseSearchConfig);
}

export function saveSearchConfig(config: SearchConfig): void {
  saveConfig("search", config);
}
