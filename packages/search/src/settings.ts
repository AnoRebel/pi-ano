import type { SettingsOwner } from "@anorebel/pi-ano-settings/owners";
import type { SearchConfig } from "./config.js";

/** Read-only view of search settings; `/search` owns edits and the hub keeps no second store. */
export function createSearchOwner(readConfig: () => SearchConfig): SettingsOwner {
  return {
    id: "search",
    title: "Search",
    tabs: ["search"],
    rows: () => {
      const config = readConfig();
      return [
        {
          id: "search:providers",
          label: "Provider order",
          group: "Search",
          scope: "Owner",
          kind: "readonly",
          value: config.providers.join(" → "),
          help: "Keyless providers first; optional ones are skipped without credentials.",
        },
        {
          id: "search:ranking",
          label: "Ranking",
          group: "Search",
          scope: "Owner",
          kind: "readonly",
          value: config.rankingModel ?? "off",
          help: "Runs only for thorough searches; nothing is hidden silently.",
        },
        {
          id: "search:budget",
          label: "Inline budget",
          group: "Search",
          scope: "Owner",
          kind: "readonly",
          value: `${config.maxInlineChars} chars`,
          help: "Larger results are returned as excerpts with a reference.",
        },
        {
          id: "search:cache",
          label: "Cache",
          group: "Search",
          scope: "Owner",
          kind: "readonly",
          value: `${Math.round(config.cacheTtlMs / 60000)} min`,
          help: "Identical queries are served locally inside this window.",
        },
        {
          id: "search:reader",
          label: "Reader limit",
          group: "Search",
          scope: "Owner",
          kind: "readonly",
          value: `${config.readerLimit} chars`,
          help: "Direct fetch first, Jina Reader as fallback.",
        },
      ];
    },
  };
}
