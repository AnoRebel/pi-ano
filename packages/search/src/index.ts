import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { registerOwner, type RegisteredOwner } from "@anorebel/pi-ano-settings/owners";
import { createSearchCache } from "./cache.js";
import { DEFAULT_SEARCH_CONFIG, KEY_NAMES, loadSearchConfig, resolveKey, saveSearchConfig, type KeyName, type SearchConfig } from "./config.js";
import { formatHits, SearchOutputSchema, structuredResult } from "./format.js";
import { makeOffTopicCheck, makeRanker } from "./model.js";
import { openSearchPanel } from "./panel.js";
import { braveProvider } from "./providers/brave.js";
import { context7Provider } from "./providers/context7.js";
import { exaProvider, sourcegraphProvider } from "./providers/exa-sourcegraph.js";
import { githubProvider } from "./providers/github.js";
import { duckDuckGoProvider, grepAppProvider, readPage } from "./providers/index.js";
import { parallelProvider } from "./providers/parallel.js";
import { createSearch } from "./search.js";
import { createSearchOwner } from "./settings.js";
import type { OffTopicCheck, Provider, Ranker } from "./types.js";

export const searchSchema = Type.Object({
  query: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
  urls: Type.Optional(Type.Array(Type.String())),
  ref: Type.Optional(Type.String()),
  find: Type.Optional(Type.String()),
  scope: Type.Optional(Type.Union([Type.Literal("web"), Type.Literal("code"), Type.Literal("both")])),
  recency: Type.Optional(Type.String()),
  domains: Type.Optional(Type.Array(Type.String())),
  effort: Type.Optional(Type.Union([Type.Literal("fast"), Type.Literal("thorough")])),
});

/** What the model sees: the declaration plus one system-prompt line and two guideline bullets. */
export const SEARCH_TOOL_TEXT = {
  description: "Search the web or public code, or read known URLs. Provide exactly one of query, urls or ref. Results are cited and compact.",
  promptSnippet: "Web and public code search, URL reading, and offline ref reads.",
  promptGuidelines: [
    "search: code scope takes repo:, language: and library:/owner/name; use local tools for workspace files.",
    "search: follow a [more: ...] or omitted ref with {\"ref\": ...}; find filters a stored ref without the network.",
  ],
};

type Env = Record<string, string | undefined>;
type Factory = (key: string | undefined, fetcher: typeof fetch) => Provider | undefined;

const PROVIDERS: Record<string, { key?: KeyName; make: Factory }> = {
  duckduckgo: { make: (_key, fetcher) => duckDuckGoProvider(fetcher) },
  brave: { key: "brave", make: (apiKey, fetcher) => braveProvider({ ...(apiKey ? { apiKey } : {}), fetcher }) },
  exa: { key: "exa", make: (apiKey, fetcher) => exaProvider({ ...(apiKey ? { apiKey } : {}), fetcher }) },
  parallel: { key: "parallel", make: (apiKey, fetcher) => parallelProvider({ ...(apiKey ? { apiKey } : {}), fetcher }) },
  "grep.app": { make: (_key, fetcher) => grepAppProvider(fetcher) },
  github: { key: "github", make: (token, fetcher) => githubProvider({ ...(token ? { token } : {}), fetcher }) },
  sourcegraph: { key: "sourcegraph", make: (token, fetcher) => sourcegraphProvider({ ...(token ? { token } : {}), fetcher }) },
  context7: { key: "context7", make: (apiKey, fetcher) => context7Provider({ ...(apiKey ? { apiKey } : {}), fetcher }) },
};

/** Replaces any key in a provider's error so failures can be shown and logged. */
function redacting(provider: Provider, secrets: string[]): Provider {
  if (secrets.length === 0) return provider;
  const scrub = (text: string) => secrets.reduce((result, secret) => result.split(secret).join("[redacted]"), text);
  return {
    ...provider,
    search: (query, options) =>
      provider.search(query, options).catch((cause: unknown) => {
        throw new Error(scrub(cause instanceof Error ? cause.message : String(cause)));
      }),
  };
}

/** Builds providers in config order; unknown names are reported, key-gated ones without a key are skipped. */
export function buildProviders(
  names: string[],
  env: Env,
  fetcher: typeof fetch = fetch,
  config: Pick<SearchConfig, "keys"> = {},
): { providers: Provider[]; unknown: string[] } {
  const providers: Provider[] = [];
  const unknown: string[] = [];
  const secrets = KEY_NAMES.flatMap((name) => resolveKey(name, config, env).key ?? []);
  for (const name of names) {
    const entry = PROVIDERS[name];
    if (!entry) {
      unknown.push(name);
      continue;
    }
    const provider = entry.make(entry.key ? resolveKey(entry.key, config, env).key : undefined, fetcher);
    if (provider) providers.push(redacting(provider, secrets));
  }
  return { providers, unknown };
}

export function buildSearch(
  config: SearchConfig,
  deps: { env?: Env; fetch?: typeof fetch; ranker?: Ranker; offTopic?: OffTopicCheck } = {},
): { search: ReturnType<typeof createSearch>; unknown: string[] } {
  const fetcher = deps.fetch ?? fetch;
  const { providers, unknown } = buildProviders(config.providers, deps.env ?? process.env, fetcher, config);
  const search = createSearch({
    providers,
    cache: createSearchCache({ ttlMs: config.cacheTtlMs }),
    reader: { read: (url, signal) => readPage(url, { limit: config.readerLimit, ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(signal ? { signal } : {}) }) },
    ...(deps.ranker ? { ranker: deps.ranker } : {}),
    ...(deps.offTopic ? { offTopic: deps.offTopic } : {}),
    maxResults: 10,
    budget: config.maxInlineChars,
  });
  return { search, unknown };
}

const defaults = (): SearchConfig => ({ ...DEFAULT_SEARCH_CONFIG, providers: [...DEFAULT_SEARCH_CONFIG.providers] });

function safeLoad(): { config: SearchConfig; error?: string } {
  try {
    return { config: loadSearchConfig() };
  } catch (cause) {
    return { config: defaults(), error: cause instanceof Error ? cause.message : String(cause) };
  }
}

export default function searchExtension(pi: ExtensionAPI): void {
  let loaded = safeLoad();
  let config = loaded.config;
  let owner: RegisteredOwner | undefined;
  let built = buildSearch(config);
  let search = built.search;
  let context: ExtensionContext | undefined;
  const notified = new Set<string>();

  const rebuild = (): void => {
    const ranker = context && config.rankingModel ? makeRanker(context, config.rankingModel) : undefined;
    const offTopic = context && config.offTopicModel ? makeOffTopicCheck(context, config.offTopicModel) : undefined;
    built = buildSearch(config, { ...(ranker ? { ranker } : {}), ...(offTopic ? { offTopic } : {}) });
    search = built.search;
  };

  /** Saves first, so the live tool never runs with settings that did not persist. */
  const update = (next: SearchConfig): void => {
    saveSearchConfig(next);
    config = next;
    rebuild();
  };

  pi.on("session_start", (_event, ctx) => {
    context = ctx;
    loaded = safeLoad();
    config = loaded.config;
    rebuild();
    const problems = [
      ...(loaded.error ? [`${loaded.error}; using defaults`] : []),
      ...(built.unknown.length > 0 ? [`unknown search providers ignored: ${built.unknown.join(", ")}`] : []),
    ];
    for (const problem of problems) {
      if (notified.has(problem)) continue;
      notified.add(problem);
      ctx.ui.notify(`search: ${problem}`, "warning");
    }
    try {
      owner = registerOwner(pi, ctx.sessionManager.getSessionId(), createSearchOwner(() => config, loaded.error ? undefined : update));
    } catch {
      owner = undefined;
    }
  });

  pi.on("session_shutdown", () => {
    owner?.dispose();
    owner = undefined;
    context = undefined;
  });

  pi.registerTool({
    name: "search",
    label: "Search",
    ...SEARCH_TOOL_TEXT,
    parameters: searchSchema,
    outputSchema: SearchOutputSchema,
    execute: async (_toolCallId: string, params: Record<string, unknown>, signal: AbortSignal | undefined) => {
      const response = await search.execute(params, signal);
      return {
        content: [{ type: "text" as const, text: formatHits(response, config.maxInlineChars) }],
        details: response,
        structuredContent: structuredResult(response),
      };
    },
  } as never);

  pi.registerCommand("search", {
    description: "Search providers, keys and models",
    handler: async (_args, ctx) => {
      const summary = `Search: ${config.providers.join(" → ")}${built.unknown.length > 0 ? ` (unknown: ${built.unknown.join(", ")})` : ""} · ranking ${config.rankingModel ?? "off"} · off-topic ${config.offTopicModel ?? "off"} · cache ${Math.round(config.cacheTtlMs / 60000)} min`;
      if (!ctx.hasUI || ctx.mode !== "tui") {
        ctx.ui.notify(summary, "info");
        return;
      }
      if (loaded.error) {
        ctx.ui.notify(`search: fix ${loaded.error} before changing settings here`, "warning");
        return;
      }
      context = ctx;
      await openSearchPanel(ctx, () => config, update, process.env);
    },
  });
}

export * from "./cache.js";
export * from "./config.js";
export * from "./format.js";
export * from "./migrate.js";
export * from "./model.js";
export * from "./panel.js";
export * from "./previews.js";
export * from "./providers/brave.js";
export * from "./providers/context7.js";
export * from "./providers/exa-sourcegraph.js";
export * from "./providers/github.js";
export * from "./providers/index.js";
export * from "./providers/mcp.js";
export * from "./providers/parallel.js";
export * from "./providers/util.js";
export * from "./refs.js";
export * from "./search.js";
export * from "./settings.js";
export * from "./tool.js";
export type * from "./types.js";
