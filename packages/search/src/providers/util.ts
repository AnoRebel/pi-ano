// Adapted from pi-web-search (MIT, Gagan Devagiri): providers/filters.ts, result-url.ts, code-query.ts.

export const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/** An http(s) URL without credentials, or undefined. */
export function publicUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };

/** Decodes named and numeric HTML entities. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (entity, value: string) => {
    if (!value.startsWith("#")) return ENTITIES[value.toLowerCase()] ?? entity;
    const code = value[1]?.toLowerCase() === "x" ? parseInt(value.slice(2), 16) : Number(value.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity;
  });
}

export const stripMarkup = (value: unknown): string =>
  typeof value === "string" ? decodeEntities(value.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim() : "";

/** `day`, `week`, `month`, `year` (or their first letter) as one letter; anything else is ignored. */
export function recencyCode(recency: string | undefined): "d" | "w" | "m" | "y" | undefined {
  const first = recency?.trim().toLowerCase()[0];
  return first === "d" || first === "w" || first === "m" || first === "y" ? first : undefined;
}

const host = (domain: string): string => domain.trim().toLowerCase().replace(/^-/, "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");

export const includeDomains = (domains: string[] | undefined): string[] => (domains ?? []).filter((domain) => !domain.trim().startsWith("-")).map(host).filter(Boolean);
const excludeDomains = (domains: string[] | undefined): string[] => (domains ?? []).filter((domain) => domain.trim().startsWith("-")).map(host).filter(Boolean);

/** Hostname and subdomains of the included domains, minus excluded ones (prefixed with `-`). */
export function matchesDomains(url: string, domains: string[] | undefined): boolean {
  if (!domains?.length) return true;
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  const under = (domain: string) => hostname === domain || hostname.endsWith(`.${domain}`);
  const includes = includeDomains(domains);
  if (excludeDomains(domains).some(under)) return false;
  return includes.length === 0 || includes.some(under);
}

export interface CodeQuery {
  /** The literal pattern with qualifiers removed. */
  literal: string;
  repo?: string;
  language?: string;
  library?: string;
}

/** Splits `repo:`, `language:` and `library:` qualifiers out of a code query; quoted text is left alone. */
export function parseCodeQuery(query: string): CodeQuery {
  const parsed: Omit<CodeQuery, "literal"> = {};
  const kept: string[] = [];
  for (const token of query.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []) {
    const match = /^(repo|language|lang|library):(.+)$/i.exec(token);
    const key = match?.[1]?.toLowerCase();
    const value = match?.[2]?.replace(/^(["'])(.*)\1$/, "$2");
    if (!key || !value) kept.push(token);
    else if (key === "repo") parsed.repo ??= value;
    else if (key === "library") parsed.library ??= value;
    else parsed.language ??= value;
  }
  return { ...parsed, literal: kept.join(" ") || query.trim() };
}
