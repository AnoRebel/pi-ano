import { createSearchCache, type SearchCache } from "./cache.js";
import { createRefs, type Refs } from "./refs.js";
import { validateSearchInput } from "./tool.js";
import { DEFAULT_TIMEOUT_MS, withTimeout } from "./providers/index.js";
import type { Provider, Ranker, Reader, SearchFailure, SearchHit, SearchResponse } from "./types.js";

export interface SearchOptions {
  providers: Provider[];
  cache?: SearchCache;
  refs?: Refs;
  ranker?: Ranker;
  reader?: Reader;
  maxResults?: number;
  /** Per-provider budget; a provider over budget counts as failed and the next one is tried. */
  providerTimeoutMs?: number;
}

/** Settles with the promise, or rejects when the signal aborts even if the provider ignores it. */
function race<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

const message = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function createSearch(options: SearchOptions) {
  const refs = options.refs ?? createRefs();
  const cache = options.cache ?? createSearchCache();

  return {
    async execute(raw: unknown, signal?: AbortSignal): Promise<SearchResponse> {
      const aborted = (): SearchResponse => ({ hits: [], error: "search aborted" });
      const validation = validateSearchInput(raw);
      if (!validation.ok) return { hits: [], error: validation.message };
      const input = validation.value;

      if (input.kind === "ref") {
        const hit = refs.get(input.ref);
        if (!hit) return { hits: [], error: `unknown ref ${input.ref}` };
        const body = refs.content(input.ref) ?? `${hit.title}\n${hit.snippet ?? ""}\n${hit.url}`;
        if (!input.find) return { hits: [], content: body };
        const matching = body.split("\n").filter((line) => line.toLowerCase().includes(input.find!.toLowerCase()));
        return { hits: [], content: matching.length > 0 ? matching.join("\n") : body };
      }

      if (input.kind === "urls") {
        if (!options.reader) return { hits: [], error: "no reader configured" };
        const parts: string[] = [];
        let truncated = false;
        for (const url of input.urls) {
          if (signal?.aborted) return aborted();
          try {
            const page = await options.reader.read(url, signal);
            parts.push(page.content);
            truncated = truncated || page.truncated;
          } catch (cause) {
            return { hits: [], error: `cannot read ${url}: ${message(cause)}` };
          }
        }
        return { hits: [], content: parts.join("\n\n"), truncated };
      }

      const key = JSON.stringify(input);
      const cached = cache.get(key);
      if (cached) return cached;

      const scopes = input.scope === "both" ? ["web", "code"] : [input.scope];
      const providers = options.providers.filter((provider) => provider.scopes.some((scope) => scopes.includes(scope)));
      const failures: SearchFailure[] = [];
      const found: SearchHit[] = [];

      const timeoutMs = options.providerTimeoutMs ?? DEFAULT_TIMEOUT_MS;
      for (const query of input.queries) {
        for (const provider of providers) {
          if (signal?.aborted) return aborted();
          const attempt = withTimeout(signal, timeoutMs);
          try {
            const result = await race(
              provider.search(query, {
                ...(input.recency ? { recency: input.recency } : {}),
                ...(input.domains ? { domains: input.domains } : {}),
                signal: attempt,
              }),
              attempt,
            );
            if (result.length > 0) {
              found.push(...result);
              break;
            }
            failures.push({ provider: provider.name, reason: "no results" });
          } catch (cause) {
            if (signal?.aborted) return aborted();
            const timedOut = attempt.aborted && (attempt.reason as Error | undefined)?.name === "TimeoutError";
            failures.push({ provider: provider.name, reason: timedOut ? `timed out after ${timeoutMs} ms` : message(cause) });
          }
        }
      }

      const seen = new Set<string>();
      const deduped = found
        .filter((hit) => {
          if (seen.has(hit.url)) return false;
          seen.add(hit.url);
          return true;
        })
        .slice(0, options.maxResults ?? 10);

      if (deduped.length === 0) {
        return {
          hits: [],
          ...(failures.length > 0 ? { failures } : {}),
          error: failures.length > 0
            ? `all providers failed: ${failures.map((failure) => `${failure.provider} (${failure.reason})`).join(", ")}`
            : "no results",
        };
      }

      let ranked = deduped;
      if (input.effort === "thorough" && options.ranker) {
        try {
          ranked = await options.ranker(ranked, input.queries.join(" "));
        } catch (cause) {
          failures.push({ provider: "ranker", reason: message(cause) });
        }
      }

      const hits = ranked.map((hit) => {
        const ref = refs.next(hit);
        return { ...hit, ref, id: hit.id || ref };
      });
      const response: SearchResponse = { hits, ...(failures.length > 0 ? { failures } : {}) };
      // Partial answers are not cached so a recovered provider gets another chance.
      if (failures.length === 0) cache.set(key, response);
      return response;
    },
  };
}

export type Search = ReturnType<typeof createSearch>;
