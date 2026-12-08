import { expect, test } from "bun:test";
import { DEFAULT_SEARCH_CONFIG, parseSearchConfig } from "../src/config";
import { migrateWebSearch } from "../src/migrate";
import { parseExa, parseSourcegraph } from "../src/providers/exa-sourcegraph";
import { createSearchOwner } from "../src/settings";
import searchExtension from "../src/index";

test("search config defaults and validation", () => {
  expect(parseSearchConfig(undefined)).toEqual(DEFAULT_SEARCH_CONFIG);
  const config = parseSearchConfig({ providers: ["exa", "duckduckgo"], maxInlineChars: 4000, rankingModel: "openai/gpt-5" });
  expect(config.providers).toEqual(["exa", "duckduckgo"]);
  expect(config.maxInlineChars).toBe(4000);
  expect(config.rankingModel).toBe("openai/gpt-5");
  expect(() => parseSearchConfig({ providers: "exa" })).toThrow(/search config/);
});

test("legacy web-search settings migrate with reported drops", () => {
  const result = migrateWebSearch({
    searchRouting: { providers: ["exa", "duckduckgo", "brave", "bing"] },
    maxInlineContentChars: 5000,
  });
  expect(result.config.providers).toEqual(["exa", "duckduckgo", "brave"]);
  expect(result.config.maxInlineChars).toBe(5000);
  expect(result.imported).toEqual(["exa", "duckduckgo", "brave"]);
  expect(result.dropped).toEqual(["bing"]);
});

test("exa and sourcegraph payloads become cited hits", () => {
  expect(parseExa({ results: [{ title: "Bun", url: "https://bun.sh", text: "runtime" }] })).toEqual([
    { id: "exa-0", title: "Bun", url: "https://bun.sh", source: "exa", snippet: "runtime", kind: "web" },
  ]);

  expect(
    parseSourcegraph({
      data: {
        search: {
          results: {
            results: [
              {
                __typename: "FileMatch",
                file: { repository: { name: "github.com/oven-sh/bun" }, path: "src/api.ts" },
                lineMatches: [{ preview: "const timeout = 2" }],
              },
            ],
          },
        },
      },
    }),
  ).toEqual([
    expect.objectContaining({
      repo: "github.com/oven-sh/bun",
      path: "src/api.ts",
      source: "sourcegraph",
      kind: "code",
      snippet: "const timeout = 2",
    }),
  ]);
});

test("the search owner reports providers, ranking, cache and limits", () => {
  const owner = createSearchOwner(() => ({ ...DEFAULT_SEARCH_CONFIG, rankingModel: "openai/gpt-5" }), undefined, {});
  expect(owner.tabs).toEqual(["search"]);
  const ids = owner.rows().map((row) => row.id);
  expect(ids.filter((id) => !/^search:(provider|key):/.test(id))).toEqual([
    "search:providers",
    "search:ranking",
    "search:offtopic",
    "search:budget",
    "search:cache",
    "search:reader",
  ]);
  expect(ids).toContain("search:provider:brave");
  expect(ids).toContain("search:key:parallel");
  expect(owner.rows().find((row) => row.id === "search:ranking")?.value).toBe("openai/gpt-5");
  // Without a writer every row is read-only.
  expect(owner.set).toBeUndefined();
});

test("provider rows toggle and save; key rows show only where a key comes from", () => {
  let config = { ...DEFAULT_SEARCH_CONFIG, keys: { brave: "stored-secret" } };
  const owner = createSearchOwner(() => config, (next) => (config = next), { GITHUB_TOKEN: "env-secret" });
  const rows = owner.rows();
  const text = JSON.stringify(rows);
  expect(text).not.toContain("stored-secret");
  expect(text).not.toContain("env-secret");
  expect(rows.find((row) => row.id === "search:key:brave")?.value).toBe("set (search.json)");
  expect(rows.find((row) => row.id === "search:key:github")?.value).toBe("set (GITHUB_TOKEN)");
  expect(rows.find((row) => row.id === "search:key:exa")?.value).toMatch(/^not set/);
  owner.set!("search:provider:duckduckgo", false);
  expect(config.providers).not.toContain("duckduckgo");
  owner.set!("search:provider:duckduckgo", true);
  expect(config.providers.at(-1)).toBe("duckduckgo");
  expect(() => owner.set!("search:budget", true)).toThrow();
});

test("the hub edits provider order, keys (masked, like /search), models and limits", () => {
  let config = { ...DEFAULT_SEARCH_CONFIG, keys: { brave: "old-secret" } };
  const owner = createSearchOwner(() => config, (next) => (config = next), { GITHUB_TOKEN: "env-secret" });
  const kinds = Object.fromEntries(owner.rows().map((row) => [row.id, row.kind]));
  expect(kinds).toMatchObject({ "search:providers": "list", "search:key:brave": "secret", "search:ranking": "model", "search:budget": "number" });
  expect(owner.rows().find((row) => row.id === "search:providers")?.ordered).toBe(true);

  owner.set!("search:providers", ["exa", "duckduckgo"]);
  expect(config.providers).toEqual(["exa", "duckduckgo"]);
  expect(owner.set!("search:key:brave", "  new-secret  ")).toContain("saved (hidden)");
  expect(config.keys?.brave).toBe("new-secret");
  expect(JSON.stringify(owner.rows())).not.toContain("new-secret");
  expect(owner.set!("search:key:github", "x")).toContain("environment variable still wins");
  owner.set!("search:key:brave", "");
  expect(config.keys?.brave).toBeUndefined();
  owner.set!("search:ranking", "openai/small");
  owner.set!("search:offtopic", "");
  expect(config.rankingModel).toBe("openai/small");
  expect(config.offTopicModel).toBeUndefined();
  owner.set!("search:cache", 5);
  owner.set!("search:budget", 4000);
  expect(config.cacheTtlMs).toBe(300_000);
  expect(config.maxInlineChars).toBe(4000);
  expect(() => owner.set!("search:reader", 0)).toThrow();
});

test("without a writer (invalid search.json) every row is read-only and says why", () => {
  const owner = createSearchOwner(() => DEFAULT_SEARCH_CONFIG, undefined, {});
  for (const row of owner.rows()) {
    expect(row.kind).toBe("readonly");
    expect(row.changeHint).toContain("invalid");
  }
});

test("the extension registers the search tool and a settings command", () => {
  const tools: any[] = [];
  const commands = new Map<string, any>();
  const notices: string[] = [];
  const pi: any = {
    on() {
      return () => {};
    },
    registerTool(tool: any) {
      tools.push(tool);
    },
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    events: { emit() {}, on() {} },
  };
  searchExtension(pi);
  expect(tools.map((tool) => tool.name)).toEqual(["search"]);
  expect(tools[0]?.parameters).toBeDefined();
  expect([...commands.keys()]).toEqual(["search"]);
  expect(notices).toEqual([]);
});
