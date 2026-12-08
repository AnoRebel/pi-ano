import type { SearchEffort, SearchScope } from "./types.js";

export type NormalizedInput =
  | { kind: "query"; queries: string[]; scope: SearchScope; effort: SearchEffort; recency?: string; domains?: string[] }
  | { kind: "urls"; urls: string[] }
  | { kind: "ref"; ref: string; find?: string };

export type Validation = { ok: true; value: NormalizedInput } | { ok: false; message: string };

const SCOPES: readonly SearchScope[] = ["web", "code", "both"];
const EFFORTS: readonly SearchEffort[] = ["fast", "thorough"];

const present = (value: unknown): boolean => value !== undefined && value !== null;

/** Exactly one of query, urls or ref; 1–3 queries; http(s) URLs only. */
export function validateSearchInput(raw: unknown): Validation {
  const input = (raw ?? {}) as Record<string, unknown>;
  const modes = (["query", "urls", "ref"] as const).filter((key) => present(input[key]));
  if (modes.length !== 1) return { ok: false, message: "provide exactly one of query, urls or ref" };

  if (modes[0] === "urls") {
    const urls = input.urls;
    if (!Array.isArray(urls) || urls.length === 0 || urls.length > 20) {
      return { ok: false, message: "urls must be a non-empty array of at most 20 URLs" };
    }
    for (const url of urls) {
      if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return { ok: false, message: `not an http(s) URL: ${String(url)}` };
    }
    return { ok: true, value: { kind: "urls", urls: urls as string[] } };
  }

  if (modes[0] === "ref") {
    if (typeof input.ref !== "string" || input.ref.trim() === "") return { ok: false, message: "ref must be a non-empty string" };
    return {
      ok: true,
      value: { kind: "ref", ref: input.ref, ...(typeof input.find === "string" && input.find ? { find: input.find } : {}) },
    };
  }

  const rawQueries = input.query;
  const queries = typeof rawQueries === "string" ? [rawQueries] : Array.isArray(rawQueries) ? rawQueries : [];
  if (queries.length === 0 || queries.length > 3 || queries.some((query) => typeof query !== "string" || query.trim() === "")) {
    return { ok: false, message: "query must be a string or one to three non-empty strings" };
  }

  const scope = (input.scope ?? "web") as SearchScope;
  if (!SCOPES.includes(scope)) return { ok: false, message: `scope must be one of ${SCOPES.join(", ")}` };
  const effort = (input.effort ?? "fast") as SearchEffort;
  if (!EFFORTS.includes(effort)) return { ok: false, message: `effort must be one of ${EFFORTS.join(", ")}` };

  const domains = input.domains;
  if (domains !== undefined && (!Array.isArray(domains) || domains.some((domain) => typeof domain !== "string"))) {
    return { ok: false, message: "domains must be an array of strings" };
  }

  return {
    ok: true,
    value: {
      kind: "query",
      queries: queries as string[],
      scope,
      effort,
      ...(typeof input.recency === "string" ? { recency: input.recency } : {}),
      ...(Array.isArray(domains) ? { domains: domains as string[] } : {}),
    },
  };
}
