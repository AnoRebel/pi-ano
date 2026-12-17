import { expect, test } from "bun:test";
import { Value } from "typebox/value";
import { formatHits, SearchOutputSchema, structuredResult } from "../src/format";
import { createSearch } from "../src/search";
import type { Provider, SearchHit } from "../src/types";
import { webFixture } from "./fixtures";

const hits = (prefix: string, count: number, host = "example.com"): SearchHit[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, title: `T ${prefix}${index}`, url: `https://${host}/${prefix}${index}`, source: prefix, snippet: "s", kind: "web" as const }));

const provider = (name: string, result: SearchHit[] | Error, extra: Partial<Provider> = {}): Provider => ({
  name,
  scopes: ["web"],
  search: async () => {
    if (result instanceof Error) throw result;
    return result;
  },
  ...extra,
});

const run = async (providers: Provider[], input: Record<string, unknown>) => {
  const response = await createSearch({ providers }).execute(input);
  return { response, text: formatHits(response, 8000) };
};

test("the common case adds no notes and no tokens", async () => {
  const { response, text } = await run([provider("exa", webFixture())], { query: "AbortSignal" });
  expect(response.notes).toBeUndefined();
  expect(text).not.toContain("note:");
  expect(structuredResult(response).notes).toBeUndefined();
});

test("a cap past maxResults says how many exist", async () => {
  const { response, text } = await run([provider("a", hits("a", 10)), provider("b", hits("b", 10))], { query: "x", effort: "thorough" });
  expect(response.hits).toHaveLength(10);
  expect(text).toContain("note: showing 10 of 20 results; narrow the query or set domains to see others");
});

test("merged duplicates are counted", async () => {
  const { text } = await run([provider("a", hits("x", 5)), provider("b", hits("x", 5))], { query: "x", effort: "thorough" });
  expect(text).toContain("note: 5 duplicate URLs merged");
});

test("results outside the requested domains are counted", async () => {
  const { text } = await run([provider("a", [...hits("in", 4, "bun.sh"), ...hits("out", 2, "other.dev")])], { query: "x", domains: ["bun.sh"] });
  expect(text).toContain("note: 2 results outside the requested domains dropped");
});

test("a thin answer is not proof of absence", async () => {
  const { text } = await run([provider("a", hits("a", 2))], { query: "x" });
  expect(text).toContain("note: only 2 results; few results are not proof of absence");
});

test("an empty answer says so and suggests a broader search", async () => {
  const { text } = await run([provider("a", [])], { query: "x" });
  expect(text).toContain("not proof it does not exist");
  expect(text).toContain('scope "both"');
});

test("a thorough search with a failed provider reports partial coverage", async () => {
  const { response, text } = await run([provider("a", new Error("HTTP 500")), provider("b", hits("b", 5))], { query: "x", effort: "thorough" });
  expect(response.failures?.[0]).toMatchObject({ provider: "a", reason: "HTTP 500" });
  expect(text).toContain('note: thorough: only 1 of 2 providers answered "x"; coverage is partial');
});

test("recency names providers that did not apply it, and an unknown value", async () => {
  const dated = await run([provider("brave", hits("a", 5), { recency: true })], { query: "x", recency: "week" });
  expect(dated.response.notes).toBeUndefined();
  const undated = await run([provider("exa", hits("a", 5))], { query: "x", recency: "week" });
  expect(undated.text).toContain('note: recency "week" not applied by exa; check dates');
  const unknown = await run([provider("brave", hits("a", 5), { recency: true })], { query: "x", recency: "2024" });
  expect(unknown.text).toContain('note: recency "2024" not understood');
});

test("every result judged off-topic is flagged", async () => {
  const search = createSearch({ providers: [provider("a", hits("a", 5)), provider("b", new Error("HTTP 500"))], offTopic: async () => true });
  const text = formatHits(await search.execute({ query: "x" }), 8000);
  expect(text).toContain(`note: every provider's results for "x" were judged off-topic`);
});

test("a page cut at fetch is named, in text, details and structured content", async () => {
  const search = createSearch({
    providers: [],
    reader: { read: async (url) => ({ content: url.includes("big") ? "a".repeat(100) : "small", truncated: url.includes("big"), source: "direct" }) },
  });
  const response = await search.execute({ urls: ["https://big.example/", "https://small.example/"] });
  expect(response.notes).toEqual(["https://big.example/ was cut at fetch (100 chars kept); the rest cannot be read here"]);
  expect(formatHits(response, 8000)).toContain("note: https://big.example/ was cut at fetch");
  const structured = structuredResult(response);
  expect(structured.notes).toEqual(response.notes);
  expect(Value.Check(SearchOutputSchema, structured)).toBe(true);
  const clean = await search.execute({ urls: ["https://small.example/"] });
  expect(clean.notes).toBeUndefined();
});

test("notes cost a handful of tokens each", async () => {
  const { response, text } = await run([provider("a", hits("a", 10)), provider("b", hits("b", 10))], { query: "x", effort: "thorough" });
  const bare = formatHits({ ...response, notes: [] }, 8000);
  // One cap note: ceil(chars / 4) of the added line.
  expect(Math.ceil((text.length - bare.length) / 4)).toBeLessThanOrEqual(25);
});
