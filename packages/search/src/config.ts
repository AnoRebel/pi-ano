import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";

/** Providers that take a key, and the environment variables checked first, in order. */
export const KEY_ENV = {
  brave: ["BRAVE_API_KEY", "BRAVE_SEARCH_API_KEY"],
  exa: ["EXA_API_KEY"],
  parallel: ["PARALLEL_API_KEY"],
  github: ["GITHUB_TOKEN", "GH_TOKEN"],
  sourcegraph: ["SOURCEGRAPH_TOKEN"],
  context7: ["CONTEXT7_API_KEY"],
} as const satisfies Record<string, readonly string[]>;

export type KeyName = keyof typeof KEY_ENV;
export const KEY_NAMES = Object.keys(KEY_ENV) as KeyName[];

export interface SearchConfig {
  version: 1;
  providers: string[];
  rankingModel?: string;
  /** `provider/model` that judges whether fast web results address the query. */
  offTopicModel?: string;
  /** Provider keys stored in this file (written with mode 0600); environment variables win. */
  keys?: Partial<Record<KeyName, string>>;
  maxInlineChars: number;
  cacheTtlMs: number;
  readerLimit: number;
}

export const DEFAULT_SEARCH_CONFIG: SearchConfig = {
  version: 1,
  providers: ["brave", "exa", "duckduckgo", "parallel", "grep.app", "github", "sourcegraph", "context7"],
  maxInlineChars: 8000,
  cacheTtlMs: 60 * 60 * 1000,
  readerLimit: 64_000,
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const fail = (message: string): never => {
  throw new Error(`invalid search config: ${message}`);
};

const defaults = (): SearchConfig => ({ ...DEFAULT_SEARCH_CONFIG, providers: [...DEFAULT_SEARCH_CONFIG.providers] });

export function parseSearchConfig(raw: unknown): SearchConfig {
  if (raw === undefined) return defaults();
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("expected a JSON object");
  const value = record(raw);
  if (Object.keys(value).length === 0) return defaults();

  const providers = Array.isArray(value.providers)
    ? value.providers.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    : value.providers === undefined
      ? [...DEFAULT_SEARCH_CONFIG.providers]
      : fail("providers must be an array of names");

  const maxInlineChars = typeof value.maxInlineChars === "number" && value.maxInlineChars > 0 ? value.maxInlineChars : DEFAULT_SEARCH_CONFIG.maxInlineChars;
  const cacheTtlMs = typeof value.cacheTtlMs === "number" && value.cacheTtlMs >= 0 ? value.cacheTtlMs : DEFAULT_SEARCH_CONFIG.cacheTtlMs;
  const readerLimit = typeof value.readerLimit === "number" && value.readerLimit > 0 ? value.readerLimit : DEFAULT_SEARCH_CONFIG.readerLimit;

  const rawKeys = record(value.keys);
  const keys: Partial<Record<KeyName, string>> = {};
  for (const name of KEY_NAMES) {
    const key = rawKeys[name];
    if (typeof key === "string" && key.trim()) keys[name] = key.trim();
  }

  return {
    version: 1,
    providers,
    ...(typeof value.rankingModel === "string" && value.rankingModel ? { rankingModel: value.rankingModel } : {}),
    ...(typeof value.offTopicModel === "string" && value.offTopicModel ? { offTopicModel: value.offTopicModel } : {}),
    ...(Object.keys(keys).length ? { keys } : {}),
    maxInlineChars,
    cacheTtlMs,
    readerLimit,
  };
}

type Env = Record<string, string | undefined>;

/** A provider's key and where it came from: the environment first, then the config file. */
export function resolveKey(name: KeyName, config: Pick<SearchConfig, "keys">, env: Env): { key?: string; from?: string } {
  for (const variable of KEY_ENV[name]) {
    const key = env[variable]?.trim();
    if (key) return { key, from: variable };
  }
  const stored = config.keys?.[name];
  return stored ? { key: stored, from: "search.json" } : {};
}

export function loadSearchConfig(): SearchConfig {
  return loadConfig("search", parseSearchConfig);
}

export function saveSearchConfig(config: SearchConfig): void {
  saveConfig("search", config);
}
