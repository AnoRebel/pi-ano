import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SEARCH_CONFIG, parseSearchConfig } from "../src/config";
import searchExtension, { applyRanking, buildProviders, buildSearch, formatHits } from "../src/index";
import { pinnedFetch, readPage } from "../src/providers";
import { sourcegraphProvider } from "../src/providers/exa-sourcegraph";
import { createRefs } from "../src/refs";
import { createSearch } from "../src/search";
import type { Provider, SearchHit } from "../src/types";

const publicDns = async () => ["93.184.215.14"];
const hit = (id: string): SearchHit => ({ id, title: `T${id}`, url: `https://example.com/${id}`, source: "fake", kind: "web" });

// --- 1. SSRF ---------------------------------------------------------------

test("the reader refuses private, loopback and link-local hosts without any fetch", async () => {
  const urls = [
    "http://localhost/x",
    "http://app.localhost/",
    "http://127.0.0.1:8080/",
    "http://10.0.0.5/",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://printer.local/",
    "http://db.internal/",
  ];
  for (const url of urls) {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return new Response("secret");
    }) as unknown as typeof globalThis.fetch;
    await expect(readPage(url, { fetch, lookup: publicDns })).rejects.toThrow(/blocked/);
    expect(calls).toBe(0);
  }
});

test("the reader refuses a public name that resolves to any private address", async () => {
  let calls = 0;
  const fetch = (async () => {
    calls += 1;
    return new Response("x");
  }) as unknown as typeof globalThis.fetch;
  await expect(readPage("https://rebind.example/", { fetch, lookup: async () => ["93.184.215.14", "127.0.0.1"] })).rejects.toThrow(/blocked/);
  expect(calls).toBe(0);
});

test("the reader re-checks every redirect and never asks Jina about a blocked hop", async () => {
  const seen: string[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    seen.push(String(url));
    expect(init?.redirect).toBe("manual");
    return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } });
  }) as unknown as typeof globalThis.fetch;
  await expect(readPage("https://example.com/r", { fetch, lookup: publicDns })).rejects.toThrow(/blocked/);
  expect(seen).toEqual(["https://example.com/r"]);
});

test("the reader caps redirect hops", async () => {
  let n = 0;
  const fetch = (async (url: string) => {
    if (String(url).includes("r.jina.ai")) return new Response("jina", { status: 500 });
    n += 1;
    return new Response(null, { status: 302, headers: { location: `/hop${n}` } });
  }) as unknown as typeof globalThis.fetch;
  await expect(readPage("https://example.com/start", { fetch, lookup: publicDns })).rejects.toThrow(/redirect/);
  expect(n).toBeLessThanOrEqual(6);
});

test("the Jina fallback is never used for URLs that carry credentials", async () => {
  for (const url of ["https://example.com/a?api_key=s3cret", "https://example.com/a?access_token=x", "https://user:pw@example.com/a"]) {
    const seen: string[] = [];
    const fetch = (async (target: string) => {
      seen.push(String(target));
      return new Response("nope", { status: 403 });
    }) as unknown as typeof globalThis.fetch;
    await expect(readPage(url, { fetch, lookup: publicDns })).rejects.toThrow();
    expect(seen.some((entry) => entry.includes("r.jina.ai"))).toBe(false);
  }
});

// --- 1b. DNS rebinding: the connection goes to the vetted address ----------

const withServer = async (run: (port: number, hits: { host?: string }[]) => Promise<void>): Promise<void> => {
  const hits: { host?: string }[] = [];
  const server = createServer((request, response) => {
    hits.push({ ...(request.headers.host ? { host: request.headers.host } : {}) });
    if (request.url === "/redirect") {
      response.writeHead(302, { location: "/next" }).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/plain" }).end("pinned body");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    await run((server.address() as AddressInfo).port, hits);
  } finally {
    server.close();
  }
};

test("a name that passes the check and then rebinds to a private address is never connected to", async () => {
  await withServer(async (port, hits) => {
    let lookups = 0;
    // The first answer passes the pre-check; a rebinding server answers the connect-time lookup with loopback.
    const lookup = async () => (lookups++ === 0 ? ["93.184.215.14"] : ["127.0.0.1"]);
    await expect(readPage(`http://rebind.test:${port}/`, { lookup })).rejects.toThrow(/blocked/);
    expect(lookups).toBe(2);
    expect(hits).toEqual([]);
  });
});

test("the pinned fetch connects to the vetted address with the Host header preserved", async () => {
  await withServer(async (port, hits) => {
    const resolved: string[] = [];
    const fetch = pinnedFetch(async (host) => (resolved.push(host), ["127.0.0.1"]), () => false);
    const response = await fetch(`http://pinned.test:${port}/page`);
    expect(await response.text()).toBe("pinned body");
    expect(resolved).toEqual(["pinned.test"]);
    expect(hits).toEqual([{ host: `pinned.test:${port}` }]);
  });
});

test("the pinned fetch hands redirects back unfollowed so every hop is re-vetted", async () => {
  await withServer(async (port, hits) => {
    const fetch = pinnedFetch(async () => ["127.0.0.1"], () => false);
    const response = await fetch(`http://pinned.test:${port}/redirect`, { redirect: "manual" });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/next");
    expect(hits).toHaveLength(1);
  });
});

test("the pinned fetch refuses a private answer at connect time", async () => {
  const fetch = pinnedFetch(async () => ["10.0.0.7"]);
  await expect(fetch("http://pinned.test:9/")).rejects.toThrow(/blocked/);
});

// --- 2. size cap, timeout, abort ------------------------------------------

test("the reader stops reading after the byte limit", async () => {
  const chunk = new Uint8Array(1024).fill(120);
  const fetch = (async () =>
    new Response(new ReadableStream({ pull: (controller) => controller.enqueue(chunk) }), { status: 200 })) as unknown as typeof globalThis.fetch;
  const page = await readPage("https://example.com/huge", { fetch, lookup: publicDns, maxBytes: 4096, limit: 1_000_000 });
  expect(page.truncated).toBe(true);
  expect(page.content.length).toBeLessThan(10_000);
});

const hangingFetch = (async (_url: string, init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    if (init?.signal?.aborted) return reject(init.signal.reason);
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
  })) as unknown as typeof globalThis.fetch;

test("the reader times out a hanging fetch", async () => {
  const started = Date.now();
  await expect(readPage("https://example.com/slow", { fetch: hangingFetch, lookup: publicDns, timeoutMs: 20 })).rejects.toThrow();
  expect(Date.now() - started).toBeLessThan(2000);
});

test("the reader honours the caller's abort signal", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(readPage("https://example.com/a", { fetch: hangingFetch, lookup: publicDns, signal: controller.signal })).rejects.toThrow();
});

test("a provider that times out falls through to the next one", async () => {
  const slow: Provider = { name: "slow", scopes: ["web"], search: () => new Promise(() => {}) };
  const good: Provider = { name: "good", scopes: ["web"], search: async () => [hit("1")] };
  const search = createSearch({ providers: [slow, good], providerTimeoutMs: 20 });
  const response = await search.execute({ query: "bun" });
  expect(response.hits.map((entry) => entry.id)).toEqual(["1"]);
  expect(response.failures?.[0]).toMatchObject({ provider: "slow" });
  expect(response.failures?.[0]?.reason).toMatch(/timed out/);
});

test("the tool signal reaches providers and readers and stops the search", async () => {
  const signals: (AbortSignal | undefined)[] = [];
  const good: Provider = {
    name: "good",
    scopes: ["web"],
    search: async (_query, options) => {
      signals.push(options.signal);
      return [hit("1")];
    },
  };
  const search = createSearch({
    providers: [good],
    reader: {
      read: async (_url, signal) => {
        signals.push(signal);
        return { content: "page", truncated: false, source: "direct" };
      },
    },
  });
  await search.execute({ query: "bun" }, new AbortController().signal);
  await search.execute({ urls: ["https://example.com"] }, new AbortController().signal);
  expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  expect(signals).toHaveLength(2);

  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const counted: Provider = { name: "c", scopes: ["web"], search: async () => (calls++, [hit("2")]) };
  const aborted = await createSearch({ providers: [counted] }).execute({ query: "other" }, controller.signal);
  expect(calls).toBe(0);
  expect(aborted.error).toMatch(/abort/);
});

// --- 3. config-driven providers and cache TTL -------------------------------

test("every default provider name is a real provider", () => {
  expect(buildProviders(DEFAULT_SEARCH_CONFIG.providers, {}).unknown).toEqual([]);
});

test("providers follow config order, report unknown names and skip missing keys", () => {
  const built = buildProviders(["exa", "duckduckgo", "bogus", "grep.app"], {});
  expect(built.providers.map((provider) => provider.name)).toEqual(["duckduckgo", "grep.app"]);
  expect(built.unknown).toEqual(["bogus"]);
  const keyed = buildProviders(["exa", "duckduckgo"], { EXA_API_KEY: "k" });
  expect(keyed.providers.map((provider) => provider.name)).toEqual(["exa", "duckduckgo"]);
});

test("cacheTtlMs from config reaches the cache", async () => {
  let calls = 0;
  const fetch = (async () => {
    calls += 1;
    return new Response('<a class="result__a" href="https://bun.sh">Bun</a>', { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const { search } = buildSearch({ ...DEFAULT_SEARCH_CONFIG, providers: ["duckduckgo"], cacheTtlMs: 0 }, { env: {}, fetch });
  await search.execute({ query: "bun" });
  await Bun.sleep(5);
  await search.execute({ query: "bun" });
  expect(calls).toBe(2);
});

// --- 4. malformed config ----------------------------------------------------

test("non-object config JSON is rejected", () => {
  expect(() => parseSearchConfig([])).toThrow(/search config/);
  expect(() => parseSearchConfig(5)).toThrow(/search config/);
  expect(() => parseSearchConfig(null)).toThrow(/search config/);
  expect(parseSearchConfig({})).toEqual(DEFAULT_SEARCH_CONFIG);
});

const previousDir = process.env.PI_CODING_AGENT_DIR;
let tempDir: string | undefined;
afterEach(() => {
  if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousDir;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

test("a malformed search.json falls back to defaults and notifies once", () => {
  tempDir = mkdtempSync(join(tmpdir(), "pi-ano-search-"));
  mkdirSync(join(tempDir, "pi-ano"));
  writeFileSync(join(tempDir, "pi-ano", "search.json"), "{ not json");
  process.env.PI_CODING_AGENT_DIR = tempDir;

  const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
  const pi: any = {
    on(name: string, handler: any) {
      handlers.set(name, handler);
    },
    registerTool() {},
    registerCommand() {},
    events: { emit() {}, on() {} },
  };
  expect(() => searchExtension(pi)).not.toThrow();
  const notices: string[] = [];
  const ctx: any = {
    ui: { notify: (message: string) => notices.push(message) },
    modelRegistry: { find: () => undefined },
    sessionManager: { getSessionId: () => "s1" },
  };
  expect(() => handlers.get("session_start")?.({}, ctx)).not.toThrow();
  handlers.get("session_start")?.({}, ctx);
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatch(/search/);
});

// --- 5. Sourcegraph GraphQL ---------------------------------------------------

test("sourcegraph POSTs a GraphQL search query", async () => {
  let captured: { url: string; init?: RequestInit } | undefined;
  const fetcher = (async (url: string, init?: RequestInit) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify({ data: { search: { results: { results: [] } } } }), { status: 200 });
  }) as unknown as typeof fetch;
  await sourcegraphProvider({ token: "t", fetcher })!.search("repo:oven-sh/bun timeout", {});
  expect(captured?.url).toBe("https://sourcegraph.com/.api/graphql");
  expect(captured?.init?.method).toBe("POST");
  const body = JSON.parse(String(captured?.init?.body));
  expect(body.query).toContain("search(query:");
  expect(body.variables).toEqual({ query: "repo:oven-sh/bun timeout" });
});

// --- 6. ranker ------------------------------------------------------------------

test("ranking flags ordered hits and ignores duplicate or bogus indices", () => {
  const hits = [hit("a"), hit("b"), hit("c")];
  const ranked = applyRanking(hits, { order: [1, 1, 7, 0], flagged: [{ index: 1, reason: "injection" }] });
  expect(ranked.map((entry) => entry.id)).toEqual(["b", "a", "c"]);
  expect(ranked[0]?.flagged).toBe("injection");
});

// --- 7. caching partial results, bounded refs ---------------------------------

test("partial results with failures are not cached", async () => {
  const bad: Provider = {
    name: "bad",
    scopes: ["web"],
    search: async () => {
      throw new Error("quota");
    },
  };
  let calls = 0;
  const good: Provider = { name: "good", scopes: ["web"], search: async () => (calls++, [hit("1")]) };
  const search = createSearch({ providers: [bad, good] });
  await search.execute({ query: "bun" });
  const second = await search.execute({ query: "bun" });
  expect(second.fromCache).toBeFalsy();
  expect(calls).toBe(2);
});

test("refs are bounded", () => {
  const refs = createRefs(2);
  const first = refs.next(hit("1"));
  refs.putContent(first, "body");
  refs.next(hit("2"));
  refs.next(hit("3"));
  expect(refs.get(first)).toBeUndefined();
  expect(refs.content(first)).toBeUndefined();
  expect(refs.get("3")).toBeDefined();
});

// --- 8. untrusted label -------------------------------------------------------

test("output is labelled untrusted and errors are shown", () => {
  expect(formatHits({ hits: [{ ...hit("1"), ref: "1" }] }, 1000)).toMatch(/^.*untrusted/i);
  expect(formatHits({ hits: [], content: "page" }, 1000)).toMatch(/untrusted/i);
  expect(formatHits({ hits: [], error: "no results" }, 1000)).toContain("no results");
});
