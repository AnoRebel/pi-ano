import type { SettingsOwner } from "@anorebel/pi-ano-settings/owners";
import { KEY_ENV, type KeyName, type SearchConfig } from "./config.js";
import { applyPanelChoice, keyStatus, PROVIDER_INFO } from "./panel.js";

/**
 * Search settings for the hub: provider toggles apply and save immediately; keys and models are set
 * in `/search`, so a key is never typed into the hub.
 */
export function createSearchOwner(
  readConfig: () => SearchConfig,
  writeConfig?: (config: SearchConfig) => void,
  env: Record<string, string | undefined> = process.env,
): SettingsOwner {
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
          help: "Tried in this order; keyed providers are skipped without credentials.",
        },
        ...Object.entries(PROVIDER_INFO).map(([name, info]) => ({
          id: `search:provider:${name}`,
          label: name,
          group: "Providers",
          scope: "Owner" as const,
          kind: writeConfig ? ("toggle" as const) : ("readonly" as const),
          value: config.providers.includes(name),
          help: `${info.scope} search${info.key ? ` · key ${keyStatus(info.key, config, env)}` : " · keyless"}`,
        })),
        ...(Object.keys(KEY_ENV) as KeyName[]).map((name) => ({
          id: `search:key:${name}`,
          label: `${name} key`,
          group: "Keys",
          scope: "Private" as const,
          kind: "handoff" as const,
          command: "/search",
          value: keyStatus(name, config, env),
          help: "Set or clear in /search. Environment variables win over the stored key.",
        })),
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
          id: "search:offtopic",
          label: "Off-topic check",
          group: "Search",
          scope: "Owner",
          kind: "readonly",
          value: config.offTopicModel ?? "off",
          help: "Fast web results this model calls off-topic fall through to the next provider.",
        },
        {
          id: "search:budget",
          label: "Inline budget",
          group: "Search",
          scope: "Owner",
          kind: "readonly",
          value: `${config.maxInlineChars} chars`,
          help: "Shared by all results; each page read gets its own share, the rest stays behind a ref.",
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
          help: "Characters kept from a fetched page. Direct fetch first, Jina Reader as fallback.",
        },
      ];
    },
    ...(writeConfig
      ? {
          set(id: string, value: string | boolean) {
            const name = /^search:provider:(.+)$/.exec(id)?.[1];
            if (!name || !(name in PROVIDER_INFO)) throw new Error(`${id} is read-only`);
            const config = readConfig();
            if (config.providers.includes(name) !== value) writeConfig(applyPanelChoice(config, `provider:${name}`));
          },
        }
      : {}),
  };
}
