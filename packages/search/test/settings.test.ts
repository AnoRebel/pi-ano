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
    searchRouting: { providers: ["exa", "duckduckgo", "brave"] },
    maxInlineContentChars: 5000,
  });
  expect(result.config.providers).toEqual(["exa", "duckduckgo"]);
  expect(result.config.maxInlineChars).toBe(5000);
  expect(result.imported).toEqual(["exa", "duckduckgo"]);
  expect(result.dropped).toEqual(["brave"]);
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
  const owner = createSearchOwner(() => ({ ...DEFAULT_SEARCH_CONFIG, rankingModel: "openai/gpt-5" }));
  expect(owner.tabs).toEqual(["search"]);
  expect(owner.rows().map((row) => row.id)).toEqual([
    "search:providers",
    "search:ranking",
    "search:budget",
    "search:cache",
    "search:reader",
  ]);
  expect(owner.rows()[1]?.value).toBe("openai/gpt-5");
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
