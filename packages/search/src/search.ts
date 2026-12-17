import { createSearchCache, type SearchCache } from "./cache.js";
import { passages } from "./previews.js";
import { createRefs, type Refs } from "./refs.js";
import { validateSearchInput } from "./tool.js";
import { DEFAULT_TIMEOUT_MS, withTimeout } from "./providers/index.js";
import { matchesDomains, recencyCode } from "./providers/util.js";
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
/** Fewer hits than this get a note that the answer is thin. */
const THIN = 3;
/** Ends every empty answer, so it is not read as proof of absence. */
const EMPTY_HINT = 'no results is not proof it does not exist: try a broader query, scope "both" or effort "thorough"';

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
        const notes: string[] = [];
        for (const entry of pages) {
          if (!entry.page) {
            failures.push({ provider: entry.url, reason: entry.reason ?? "read failed" });
            continue;
          }
          const text = entry.page.content;
          if (entry.page.truncated) notes.push(`${entry.url} was cut at fetch (${text.length} chars kept); the rest cannot be read here`);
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
        return { hits, ...(failures.length ? { failures } : {}), ...(notes.length ? { truncated: true, notes } : {}) };
      }

      const key = JSON.stringify(input);
      const cached = cache.get(key);
      if (cached) return cached;

      const scopes = input.scope === "both" ? ["web", "code"] : [input.scope];
      const eligible = options.providers.filter((provider) => provider.scopes.some((scope) => scopes.includes(scope)));
      const failures: SearchFailure[] = [];
      const found: SearchHit[] = [];
      const limit = input.effort === "thorough" ? THOROUGH_PROVIDERS : 1;
      const notes: string[] = [];
      const answeredBy = new Set<Provider>();
      let outside = 0;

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
            const raw = await race(
              provider.search(query, {
                ...(input.recency ? { recency: input.recency } : {}),
                ...(input.domains ? { domains: input.domains } : {}),
                signal: attempt,
              }),
              attempt,
            );
            const result = raw.filter((hit) => hit.kind === "code" || matchesDomains(hit.url, input.domains));
            outside += raw.length - result.length;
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
            answeredBy.add(provider);
            answered += 1;
          } catch (cause) {
            if (signal?.aborted) return aborted();
            const timedOut = attempt.aborted && (attempt.reason as Error | undefined)?.name === "TimeoutError";
            failures.push({ provider: provider.name, reason: timedOut ? `timed out after ${timeoutMs} ms` : message(cause) });
          }
        }
        // Every provider off-topic: the first answer is still better than none.
        if (answered === 0 && offTopic) {
          found.push(...offTopic);
          notes.push(`every provider's results for "${query}" were judged off-topic; showing the first anyway`);
        } else if (answered > 0 && answered < limit && providers.length >= limit) notes.push(`thorough: only ${answered} of ${limit} providers answered "${query}"; coverage is partial`);
      }

      const seen = new Set<string>();
      const unique = found.filter((hit) => {
        if (seen.has(hit.url)) return false;
        seen.add(hit.url);
        return true;
      });
      const maxResults = options.maxResults ?? 10;
      const deduped = unique.slice(0, maxResults);
      if (outside > 0) notes.push(`${outside} result${outside === 1 ? "" : "s"} outside the requested domains dropped`);
      if (found.length > unique.length) notes.push(`${found.length - unique.length} duplicate URL${found.length - unique.length === 1 ? "" : "s"} merged`);
      if (unique.length > maxResults) notes.push(`showing ${maxResults} of ${unique.length} results; narrow the query or set domains to see others`);
      else if (deduped.length > 0 && deduped.length < THIN) notes.push(`only ${deduped.length} result${deduped.length === 1 ? "" : "s"}; few results are not proof of absence, a broader query may find more`);
      if (input.recency) {
        const undated = [...answeredBy].filter((provider) => !provider.recency).map((provider) => provider.name);
        if (!recencyCode(input.recency)) notes.push(`recency "${input.recency}" not understood (use day, week, month or year); results are not date-filtered`);
        else if (undated.length) notes.push(`recency "${input.recency}" not applied by ${undated.join(", ")}; check dates`);
      }

      if (deduped.length === 0) {
        return {
          hits: [],
          ...(failures.length > 0 ? { failures } : {}),
          ...(notes.length > 0 ? { notes } : {}),
          error: failures.length > 0
            ? `all providers failed: ${failures.map((failure) => `${failure.provider} (${failure.reason})`).join(", ")}; ${EMPTY_HINT}`
            : `no results; ${EMPTY_HINT}`,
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
      const response: SearchResponse = {
        hits,
        query: input.queries.join(" "),
        ...(failures.length > 0 ? { failures } : {}),
        ...(notes.length > 0 ? { notes } : {}),
      };
      // Partial answers are not cached so a recovered provider gets another chance.
      if (failures.length === 0) cache.set(key, response);
      return response;
    },
  };
}

export type Search = ReturnType<typeof createSearch>;
