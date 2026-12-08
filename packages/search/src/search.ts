import { createSearchCache, type SearchCache } from "./cache.js";
import { passages } from "./previews.js";
import { createRefs, type Refs } from "./refs.js";
import { validateSearchInput } from "./tool.js";
import { DEFAULT_TIMEOUT_MS, withTimeout } from "./providers/index.js";
import { matchesDomains } from "./providers/util.js";
import type { OffTopicCheck, Provider, Ranker, Reader, SearchFailure, SearchHit, SearchResponse } from "./types.js";

export interface SearchOptions {
  providers: Provider[];
  cache?: SearchCache;
  refs?: Refs;
  ranker?: Ranker;
  /** Judges fast web results; off-topic results fall through to the next provider. */
  offTopic?: OffTopicCheck;
  reader?: Reader;
  maxResults?: number;
  /** Per-provider budget; a provider over budget counts as failed and the next one is tried. */
  providerTimeoutMs?: number;
  /** Inline character budget; page reads and ref reads are cut to it with an exact continuation. */
  budget?: number;
}

/** Characters each page preview leaves for its title, URL and continuation line. */
const PAGE_OVERHEAD = 200;
/** Thorough searches combine at most this many providers per query. */
const THOROUGH_PROVIDERS = 2;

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

/** The part of `text` from `offset` that fits `budget`, cut on a paragraph, sentence or word, and where the rest starts. */
export function window(text: string, offset: number, budget: number): { part: string; next?: number } {
  const rest = text.slice(offset);
  const part = passages(rest, Math.max(1, budget))[0] ?? "";
  const end = offset + rest.indexOf(part) + part.length;
  return end < text.trimEnd().length ? { part, next: end } : { part };
}

export function createSearch(options: SearchOptions) {
  const refs = options.refs ?? createRefs();
  const cache = options.cache ?? createSearchCache();
  const budget = options.budget ?? 8000;

  return {
    async execute(raw: unknown, signal?: AbortSignal): Promise<SearchResponse> {
      const aborted = (): SearchResponse => ({ hits: [], error: "search aborted" });
      const validation = validateSearchInput(raw);
      if (!validation.ok) return { hits: [], error: validation.message };
      const input = validation.value;

      if (input.kind === "ref") {
        const [id = "", at] = input.ref.split("@");
        const hit = refs.get(id);
        if (!hit) return { hits: [], error: `unknown ref ${id}` };
        const body = refs.content(id) ?? `${hit.title}\n${hit.snippet ?? ""}\n${hit.url}`;
        if (input.find) {
          const needle = input.find.toLowerCase();
          const matching = body.split("\n").filter((line) => line.toLowerCase().includes(needle));
          if (matching.length === 0) return { hits: [], content: `no line contains "${input.find}" in stored ref ${id}` };
          const { part, next } = window(matching.join("\n"), 0, budget);
          return { hits: [], content: part, ...(next === undefined ? {} : { truncated: true }) };
        }
        const offset = Math.min(Math.max(0, Number.parseInt(at ?? "0", 10) || 0), body.length);
        const { part, next } = window(body, offset, budget);
        return { hits: [], content: part, ...(next === undefined ? {} : { more: `${id}@${next}` }) };
      }

      if (input.kind === "urls") {
        if (!options.reader) return { hits: [], error: "no reader configured" };
        // Every page gets its own share of the budget, so later URLs are never cut away.
        const share = Math.max(400, Math.floor(budget / input.urls.length) - PAGE_OVERHEAD);
        const pages = await Promise.all(
          input.urls.map(async (url) => {
            try {
              return { url, page: await options.reader!.read(url, signal) };
            } catch (cause) {
              return { url, reason: message(cause) };
            }
          }),
        );
        if (signal?.aborted) return aborted();
        const hits: SearchHit[] = [];
        const failures: SearchFailure[] = [];
        for (const entry of pages) {
          if (!entry.page) {
            failures.push({ provider: entry.url, reason: entry.reason ?? "read failed" });
            continue;
          }
          const text = entry.page.content;
          const ref = refs.next({ id: entry.url, title: entry.url, url: entry.url, source: entry.page.source, kind: "doc" });
          refs.putContent(ref, text);
          const { part, next } = window(text, 0, share);
          hits.push({
            id: ref,
            ref,
            title: entry.url,
            url: entry.url,
            source: entry.page.source,
            kind: "doc",
            snippet: part,
            ...(next === undefined ? {} : { more: `${ref}@${next}` }),
          });
        }
        if (hits.length === 0) return { hits: [], failures, error: `cannot read ${failures.map((failure) => `${failure.provider}: ${failure.reason}`).join("; ")}` };
        return { hits, ...(failures.length ? { failures } : {}), truncated: pages.some((entry) => entry.page?.truncated) };
      }

      const key = JSON.stringify(input);
      const cached = cache.get(key);
      if (cached) return cached;

      const scopes = input.scope === "both" ? ["web", "code"] : [input.scope];
      const eligible = options.providers.filter((provider) => provider.scopes.some((scope) => scopes.includes(scope)));
      const failures: SearchFailure[] = [];
      const found: SearchHit[] = [];
      const limit = input.effort === "thorough" ? THOROUGH_PROVIDERS : 1;

      const timeoutMs = options.providerTimeoutMs ?? DEFAULT_TIMEOUT_MS;
      for (const query of input.queries) {
        const providers = [...eligible.filter((provider) => provider.prefers?.(query)), ...eligible.filter((provider) => !provider.prefers?.(query))];
        let answered = 0;
        let offTopic: SearchHit[] | undefined;
        for (const [index, provider] of providers.entries()) {
          if (answered >= limit) break;
          if (signal?.aborted) return aborted();
          const attempt = withTimeout(signal, timeoutMs);
          try {
            const result = (
              await race(
                provider.search(query, {
                  ...(input.recency ? { recency: input.recency } : {}),
                  ...(input.domains ? { domains: input.domains } : {}),
                  signal: attempt,
                }),
                attempt,
              )
            ).filter((hit) => hit.kind === "code" || matchesDomains(hit.url, input.domains));
            if (result.length === 0) {
              failures.push({ provider: provider.name, reason: "no results" });
              continue;
            }
            const more = providers.slice(index + 1).some((next) => next.scopes.includes("web"));
            if (options.offTopic && limit === 1 && input.scope === "web" && more) {
              try {
                if (await options.offTopic(query, result, attempt)) {
                  failures.push({ provider: provider.name, reason: "off-topic" });
                  offTopic ??= result;
                  continue;
                }
              } catch (cause) {
                if (signal?.aborted) return aborted();
                failures.push({ provider: "off-topic check", reason: message(cause) });
              }
            }
            found.push(...result);
            answered += 1;
          } catch (cause) {
            if (signal?.aborted) return aborted();
            const timedOut = attempt.aborted && (attempt.reason as Error | undefined)?.name === "TimeoutError";
            failures.push({ provider: provider.name, reason: timedOut ? `timed out after ${timeoutMs} ms` : message(cause) });
          }
        }
        // Every provider off-topic: the first answer is still better than none.
        if (answered === 0 && offTopic) found.push(...offTopic);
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
      const response: SearchResponse = { hits, query: input.queries.join(" "), ...(failures.length > 0 ? { failures } : {}) };
      // Partial answers are not cached so a recovered provider gets another chance.
      if (failures.length === 0) cache.set(key, response);
      return response;
    },
  };
}

export type Search = ReturnType<typeof createSearch>;
