import { expect, test } from "bun:test";
import { createSearchCache } from "../src/cache";
import { createRefs } from "../src/refs";
import { createSearch } from "../src/search";
import { validateSearchInput } from "../src/tool";
import type { Provider, SearchHit } from "../src/types";
import { parseDuckDuckGo, parseGrepApp, readPage } from "../src/providers";

const hit = (id: string, source = "fake"): SearchHit => ({
  id,
  title: `Title ${id}`,
  url: `https://example.com/${id}`,
  source,
  snippet: `snippet ${id}`,
  kind: "web",
});

function fakeProvider(name: string, hits: SearchHit[] | (() => never), scope: "web" | "code" = "web"): Provider & { calls: number } {
  const provider: Provider & { calls: number } = {
    name,
    scopes: [scope],
    calls: 0,
    async search() {
      provider.calls += 1;
      if (typeof hits === "function") return hits();
      return hits;
    },
  };
  return provider;
}

  test("accepts exactly one of query, urls or ref", () => {
    expect(validateSearchInput({ query: "bun" }).ok).toBe(true);
    expect(validateSearchInput({ urls: ["https://example.com"] }).ok).toBe(true);
    expect(validateSearchInput({ ref: "1:2" }).ok).toBe(true);
    expect(validateSearchInput({ query: "bun", urls: ["https://example.com"] }).ok).toBe(false);
    expect(validateSearchInput({}).ok).toBe(false);
    expect(validateSearchInput({ query: ["a", "b", "c", "d"] }).ok).toBe(false);
    expect(validateSearchInput({ query: "x", scope: "everything" }).ok).toBe(false);
  });

  test("defaults scope to web and effort to fast", () => {
  const result = validateSearchInput({ query: "bun" });
  expect(result.ok && result.value.scope).toBe("web");
  expect(result.ok && result.value.effort).toBe("fast");
});

test("falls back to the next provider and reports the failure", async () => {
  const bad = fakeProvider("exa", () => {
    throw new Error("timeout");
  });
  const good = fakeProvider("duckduckgo", [hit("1")]);
  const search = createSearch({ providers: [bad, good] });
  const response = await search.execute({ query: "bun" });
  expect(response.hits.map((entry) => entry.id)).toEqual(["1"]);
  expect(response.failures?.[0]).toMatchObject({ provider: "exa" });
});

test("all providers failing returns a structured error", async () => {
  const bad = fakeProvider("exa", () => {
    throw new Error("timeout");
  });
  const search = createSearch({ providers: [bad] });
  const response = await search.execute({ query: "bun" });
  expect(response.hits).toEqual([]);
  expect(response.error).toContain("exa");
});

test("a repeated query is served from cache and says so", async () => {
  const provider = fakeProvider("duckduckgo", [hit("1")]);
  const search = createSearch({ providers: [provider], cache: createSearchCache() });
  expect((await search.execute({ query: "bun" })).fromCache).toBeFalsy();
  const second = await search.execute({ query: "bun" });
  expect(second.fromCache).toBe(true);
  expect(provider.calls).toBe(1);
});

test("results are addressable by ref and findable", async () => {
  const provider = fakeProvider("duckduckgo", [{ ...hit("1"), snippet: "the timeout is 2s" }]);
  const search = createSearch({ providers: [provider], refs: createRefs() });
  const response = await search.execute({ query: "bun" });
  const ref = response.hits[0]?.ref;
  expect(typeof ref).toBe("string");
  const reread = await search.execute({ ref, find: "timeout" });
  expect(reread.content).toContain("timeout");
  expect(reread.hits).toEqual([]);
});

test("ranking runs only when configured and marks flagged results", async () => {
  const provider = fakeProvider("duckduckgo", [hit("1"), hit("2")]);
  let called = 0;
  const search = createSearch({
    providers: [provider],
    ranker: async (hits) => {
      called += 1;
      return hits.map((entry, index) => ({ ...entry, ...(index === 0 ? { flagged: "prompt injection" } : {}) })).reverse();
    },
  });
  const response = await search.execute({ query: "bun", effort: "thorough" });
  expect(called).toBe(1);
  expect(response.hits.some((entry) => entry.flagged)).toBe(true);
});

test("DuckDuckGo HTML is parsed into cited hits", async () => {
  const html = `
    <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fbun.sh%2Fdocs&rut=x">Bun docs</a>
    <a class="result__snippet">Fast all-in-one JavaScript runtime</a>
    <a class="result__a" href="https://example.com/b">Example B</a>
    <a class="result__snippet">Second snippet</a>`;
  const hits = parseDuckDuckGo(html);
  expect(hits).toHaveLength(2);
  expect(hits[0]).toMatchObject({ title: "Bun docs", url: "https://bun.sh/docs", source: "duckduckgo" });
});

test("grep.app JSON is parsed into code hits", async () => {
  const payload = {
    hits: {
      hits: [
        {
          repo: { raw: "oven-sh/bun" },
          path: { raw: "src/api.ts" },
          content: { snippet: "<mark>timeout</mark>" },
        },
      ],
    },
  };
  const hits = parseGrepApp(payload);
  expect(hits[0]).toMatchObject({ repo: "oven-sh/bun", path: "src/api.ts", source: "grep.app", kind: "code" });
});

test("the reader prefers direct fetch and falls back to Jina", async () => {
  const direct = await readPage("https://example.com/a", {
    fetch: async () => new Response(`<html><body><h1>Hello</h1><p>World ${"words ".repeat(30)}</p></body></html>`, { status: 200 }),
    limit: 1000,
    lookup: async () => ["93.184.215.14"],
  });
  expect(direct.content).toContain("Hello");
  expect(direct.source).toBe("direct");

  const fallback = await readPage("https://example.com/blocked", {
    fetch: async (url) => {
      if (String(url).includes("r.jina.ai")) return new Response("Reader text", { status: 200 });
      return new Response("nope", { status: 403 });
    },
    limit: 1000,
    lookup: async () => ["93.184.215.14"],
  });
  expect(fallback.content).toContain("Reader text");
  expect(fallback.source).toBe("jina");
});

test("the reader truncates oversized pages with a marker", async () => {
  const page = await readPage("https://example.com/long", {
    fetch: async () => new Response(`<p>${"x".repeat(500)}</p>`, { status: 200 }),
    limit: 50,
    lookup: async () => ["93.184.215.14"],
  });
  expect(page.truncated).toBe(true);
  expect(page.content.length).toBeLessThanOrEqual(60);
});
