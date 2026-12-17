import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import type { Provider, ReadResult, SearchHit } from "../types.js";
import { decodeEntities, includeDomains, parseCodeQuery, recencyCode } from "./util.js";

/** Characters kept from a fetched page; the inline preview is budgeted separately. */
export const DEFAULT_READ_LIMIT = 64_000;

const stripTags = (value: string): string =>
  value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const visible = (html: string): string => html.replace(/<[^>]*>/g, "").replace(/\s+/g, "");

/**
 * Readable text from HTML: drops scripts, styles and page chrome, prefers <main>/<article>, and keeps
 * paragraph, heading and list breaks so excerpts can split on them.
 * Adapted from pi-web-search (MIT, Gagan Devagiri): read/document.ts, without its DOM dependencies.
 */
export function htmlToText(html: string): string {
  let body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|head|canvas)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const main = /<main\b[^>]*>([\s\S]*)<\/main\s*>/i.exec(body)?.[1] ?? /<article\b[^>]*>([\s\S]*)<\/article\s*>/i.exec(body)?.[1];
  if (main && visible(main).length >= 200) body = main;
  else body = body.replace(/<(nav|header|footer|aside|form|dialog)\b[\s\S]*?<\/\1\s*>/gi, " ");
  body = body
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<h([1-6])\b[^>]*>/gi, (_match, level: string) => `\n\n${"#".repeat(Number(level))} `)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|section|article|main|li|tr|h[1-6]|pre|blockquote|dd|dt|table|ul|ol|figure)\s*>/gi, "\n\n")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(body)
    .replace(/[ \t\f\v\r ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeDuckDuckGoHref(href: string): string {
  const absolute = href.startsWith("//") ? `https:${href}` : href;
  try {
    const url = new URL(absolute);
    return url.searchParams.get("uddg") ?? absolute;
  } catch {
    return absolute;
  }
}

/** Parses the HTML endpoint. Structure drift shows up as zero results, never fake hits. */
export function parseDuckDuckGo(html: string): SearchHit[] {
  const links = [...html.matchAll(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/gi)];
  return links.slice(0, 10).map((match, index) => {
    const href = decodeDuckDuckGoHref(match[1] ?? "");
    const title = stripTags(match[2] ?? "");
    const snippet = stripTags(snippets[index]?.[1] ?? "");
    return {
      id: `ddg-${index}`,
      title: title || href,
      url: href,
      source: "duckduckgo",
      ...(snippet ? { snippet } : {}),
      kind: "web",
    };
  });
}

interface GrepAppHit {
  repo?: { raw?: string };
  path?: { raw?: string };
  content?: { snippet?: string };
}

/** Parses the public grep.app payload; missing fields are skipped. */
export function parseGrepApp(payload: unknown): SearchHit[] {
  const hits = (payload as { hits?: { hits?: GrepAppHit[] } } | null)?.hits?.hits;
  if (!Array.isArray(hits)) return [];
  const result: SearchHit[] = [];
  hits.slice(0, 10).forEach((entry, index) => {
    const repo = entry.repo?.raw;
    const path = entry.path?.raw;
    if (!repo || !path) return;
    const snippet = stripTags(entry.content?.snippet ?? "");
    result.push({
      id: `grep-${index}`,
      title: `${repo}/${path}`,
      url: `https://github.com/${repo}/blob/HEAD/${path}`,
      repo,
      path,
      ...(snippet ? { snippet } : {}),
      source: "grep.app",
      kind: "code",
    });
  });
  return result;
}

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export type Lookup = (hostname: string) => Promise<string[]>;

const dnsLookup: Lookup = async (hostname) => (await lookup(hostname, { all: true })).map((entry) => entry.address);

/** Thrown for URLs the reader must never touch; it also suppresses the Jina fallback. */
export class BlockedUrlError extends Error {}

/** Per-attempt signal: the caller's signal plus a timeout. */
export const withTimeout = (signal: AbortSignal | undefined, ms: number): AbortSignal =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

/** Loopback, private, link-local, CGNAT, unique-local, multicast and unspecified addresses. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase();
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (isIP(ip) !== 6) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
  if (mapped) return isPrivateAddress(mapped);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hex) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  return ip === "::" || ip === "::1" || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || ip.startsWith("ff");
}

/** Fails fast before any request; the connect-time lookup in pinnedFetch re-vets what is actually dialled. */
async function assertPublicUrl(url: URL, resolve: Lookup): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedUrlError(`blocked non-http URL: ${url.protocol}`);
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host)) throw new BlockedUrlError(`blocked private host: ${host}`);
  const addresses = isIP(host) ? [host] : await resolve(host);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new BlockedUrlError(`blocked private host: ${host}`);
}

const NO_BODY = new Set([101, 204, 205, 304]);

function toResponse(message: IncomingMessage): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    for (const item of [value ?? []].flat()) headers.append(name, item);
  }
  const status = message.statusCode ?? 502;
  const body = NO_BODY.has(status) ? null : (Readable.toWeb(message) as ReadableStream<Uint8Array>);
  if (!body) message.resume();
  return new Response(body, { status, statusText: message.statusMessage ?? "", headers });
}

/**
 * A fetch whose DNS answer is vetted inside the socket's own lookup, so the connection goes to the
 * address that passed the check (no second resolution for a rebinding server to answer). TLS still
 * verifies the certificate and sends SNI for the URL's hostname. Redirects are never followed; the
 * caller re-vets each hop. GET only, no decompression (it asks for identity encoding).
 */
export function pinnedFetch(resolve: Lookup, blocked: (address: string) => boolean = isPrivateAddress): typeof fetch {
  const vetted: LookupFunction = (hostname, options, callback) => {
    resolve(hostname)
      .then((addresses) => {
        if (addresses.length === 0 || addresses.some(blocked)) throw new BlockedUrlError(`blocked private host: ${hostname}`);
        const entries = addresses.map((address) => ({ address, family: isIP(address) }));
        if (options.all) callback(null, entries);
        else callback(null, entries[0]!.address, entries[0]!.family);
      })
      .catch((error: unknown) => callback(error as NodeJS.ErrnoException, ""));
  };
  return ((input: string | URL | Request, init: RequestInit = {}) =>
    new Promise<Response>((done, fail) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const headers = Object.fromEntries(new Headers(init.headers ?? {}));
      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      const request = send(
        url,
        { method: "GET", headers: { "accept-encoding": "identity", ...headers }, lookup: vetted, ...(init.signal ? { signal: init.signal } : {}) },
        (message) => done(toResponse(message)),
      );
      request.on("error", fail);
      request.end();
    })) as typeof fetch;
}

const SECRET_PARAM = /key|token|secret|pass|auth|sig|session|cred/i;
const carriesCredentials = (url: URL): boolean =>
  Boolean(url.username || url.password) || [...url.searchParams.keys()].some((name) => SECRET_PARAM.test(name));

/** Reads at most maxBytes of the body, then cancels the stream. */
async function readCapped(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; capped: boolean }> {
  if (!response.body) return { bytes: new Uint8Array(), capped: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let capped = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= maxBytes) {
      capped = true;
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return { bytes: Buffer.concat(chunks).subarray(0, maxBytes), capped };
}

function decode(bytes: Uint8Array, contentType: string, capped: boolean): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(bytes, { stream: capped });
}

/** A document the reader will not extract; the Jina fallback is skipped too. */
export class UnsupportedDocumentError extends Error {}

const MIN_HTML_CHARS = 120;
const TEXT_MIME = /^(?:text\/|application\/(?:[\w.+-]*\+)?(?:json|xml|yaml|x-yaml|javascript|x-sh|toml))/;

/**
 * Text from a fetched document by content type: HTML is extracted, text formats pass through, PDFs
 * return a notice, and other binary formats are refused.
 * Adapted from pi-web-search (MIT, Gagan Devagiri): read/document.ts.
 */
export function documentText(bytes: Uint8Array, contentType: string, url: URL, capped: boolean): string {
  const mime = contentType.split(";")[0]!.trim().toLowerCase();
  if (mime === "application/pdf" || new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") {
    return `PDF not extracted: ${url.href}. Download it and read it locally.`;
  }
  const text = decode(bytes, contentType, capped);
  const html = mime === "text/html" || mime === "application/xhtml+xml" || /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(text);
  if (html) {
    const extracted = htmlToText(text);
    if (!capped && extracted.replace(/\s/g, "").length < MIN_HTML_CHARS) throw new Error("page has too little readable text; it may need JavaScript");
    return extracted;
  }
  if ((mime && !TEXT_MIME.test(mime)) || text.includes("\0")) throw new UnsupportedDocumentError(`cannot extract ${mime || "binary"} content`);
  return text.trim();
}

/** GitHub file pages are read as raw files. Adapted from pi-web-search (MIT, Gagan Devagiri): read/github.ts. */
export function rawGitHubUrl(url: URL): URL | undefined {
  if (url.hostname !== "github.com") return undefined;
  const match = /^\/([\w-]{1,39})\/([\w.-]{1,100})\/blob\/(.+)$/.exec(url.pathname);
  if (!match || match[3]!.split("/").some((part) => !part || part === "." || part === "..")) return undefined;
  return new URL(`https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}`);
}

/** Jina's JSON reply, accepted only for the page that was asked for; plain-text replies pass through. */
function jinaText(body: string, requested: URL): string {
  let data: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(body) as { data?: unknown };
    data = parsed?.data !== null && typeof parsed?.data === "object" ? (parsed.data as Record<string, unknown>) : undefined;
  } catch {
    return body.trim();
  }
  if (!data || typeof data.content !== "string" || !data.content.trim()) throw new Error("reader returned no page content");
  if (typeof data.url === "string") {
    const returned = new URL(data.url);
    const asked = new URL(requested);
    returned.hash = "";
    asked.hash = "";
    if (returned.href !== asked.href) throw new Error("reader returned a different page; content withheld");
  }
  return data.content.trim();
}

export interface ReadPageOptions {
  fetch?: typeof fetch;
  limit?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  lookup?: Lookup;
}

/**
 * Direct fetch first, then Jina Reader; oversized pages are truncated with a marker.
 * Private hosts are refused on every redirect hop, and the Jina fallback never sees private hosts,
 * credentials, PDFs or binary files.
 */
export async function readPage(url: string, options: ReadPageOptions = {}): Promise<ReadResult> {
  const resolve = options.lookup ?? dnsLookup;
  const fetcher = options.fetch ?? pinnedFetch(resolve);
  const limit = options.limit ?? DEFAULT_READ_LIMIT;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  const clamp = (text: string, capped: boolean): { content: string; truncated: boolean } =>
    text.length > limit ? { content: `${text.slice(0, limit)}…`, truncated: true } : { content: capped ? `${text}…` : text, truncated: capped };

  options.signal?.throwIfAborted();
  const original = new URL(url);
  let target = rawGitHubUrl(original) ?? original;
  await assertPublicUrl(original, resolve);
  await assertPublicUrl(target, resolve);

  try {
    const signal = withTimeout(options.signal, timeoutMs);
    let response: Response | undefined;
    for (let hop = 0; ; hop += 1) {
      response = await fetcher(target.href, { redirect: "manual", signal });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (!location) break;
      if (hop >= MAX_REDIRECTS) throw new Error(`too many redirects (>${MAX_REDIRECTS})`);
      target = new URL(location, target);
      await assertPublicUrl(target, resolve);
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { bytes, capped } = await readCapped(response, maxBytes);
    return { ...clamp(documentText(bytes, response.headers.get("content-type") ?? "", target, capped), capped), source: "direct" };
  } catch (directError) {
    if (directError instanceof BlockedUrlError || directError instanceof UnsupportedDocumentError || options.signal?.aborted) throw directError;
    if (carriesCredentials(original)) throw new Error(`direct read failed (${String(directError)}); Jina fallback skipped for a URL with credentials`);
    const response = await fetcher(`https://r.jina.ai/${original.href}`, {
      headers: { accept: "application/json", "x-retain-images": "none" },
      signal: withTimeout(options.signal, timeoutMs),
    });
    if (!response.ok) throw new Error(`direct read failed (${String(directError)}); reader failed with HTTP ${response.status}`);
    const { bytes, capped } = await readCapped(response, maxBytes);
    return { ...clamp(jinaText(new TextDecoder().decode(bytes), original), capped), source: "jina" };
  }
}

/** Keyless web search through the HTML endpoint. */
export function duckDuckGoProvider(fetcher: typeof fetch = fetch): Provider {
  return {
    name: "duckduckgo",
    scopes: ["web"],
    recency: true,
    async search(query, { signal, recency, domains }) {
      const url = new URL("https://html.duckduckgo.com/html/");
      const site = includeDomains(domains);
      url.searchParams.set("q", site.length === 1 ? `${query} site:${site[0]}` : query);
      const code = recencyCode(recency);
      if (code) url.searchParams.set("df", code);
      const response = await fetcher(url.href, {
        headers: { "user-agent": "pi-ano-search" },
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseDuckDuckGo(await response.text());
    },
  };
}

/**
 * Keyless code search through grep.app. Its query is a literal code pattern, so `repo:` and
 * `language:` qualifiers become filters instead of searched text.
 */
export function grepAppProvider(fetcher: typeof fetch = fetch): Provider {
  return {
    name: "grep.app",
    scopes: ["code"],
    async search(query, { signal }) {
      const { literal, repo, language } = parseCodeQuery(query);
      const url = new URL("https://grep.app/api/search");
      url.searchParams.set("q", literal);
      if (repo) url.searchParams.set("f.repo.pattern", repo);
      if (language) url.searchParams.set("f.lang", language);
      const response = await fetcher(url.href, signal ? { signal } : {});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const hits = parseGrepApp(await response.json());
      return repo ? hits.filter((hit) => hit.repo?.toLowerCase().includes(repo.toLowerCase())) : hits;
    },
  };
}
