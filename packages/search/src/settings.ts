import type { SettingsOwner, SettingsRow } from "@anorebel/pi-ano-settings/owners";
import { KEY_ENV, type KeyName, type SearchConfig } from "./config.js";
import { applyPanelChoice, keyStatus, PROVIDER_INFO } from "./panel.js";

const NUMBERS = {
  "search:budget": { key: "maxInlineChars", scale: 1 },
  "search:cache": { key: "cacheTtlMs", scale: 60_000 },
  "search:reader": { key: "readerLimit", scale: 1 },
} as const;

/**
 * Search settings for the hub; every change saves search.json and rebuilds the tool at once.
 * Keys are typed masked and written the way `/search` writes them; only their source is ever shown.
 * Without `writeConfig` (search.json is invalid) every row is read-only.
 */
export function createSearchOwner(
  readConfig: () => SearchConfig,
  writeConfig?: (config: SearchConfig) => void,
  env: Record<string, string | undefined> = process.env,
): SettingsOwner {
  const locked = "search.json is invalid and is not overwritten; fix it first, then reopen the hub.";
  return {
    id: "search",
    title: "Search",
    tabs: ["search"],
    rows: () => {
      const config = readConfig();
      const editable = writeConfig !== undefined;
      const providerChoices = [
        ...Object.entries(PROVIDER_INFO).map(([name, info]) => ({
          label: name,
          value: name,
          description: `${info.scope}${info.key ? ` · key ${keyStatus(info.key, config, env)}` : " · keyless"}`,
        })),
        ...config.providers.filter((name) => !(name in PROVIDER_INFO)).map((name) => ({ label: name, value: name, description: "unknown provider, ignored" })),
      ];
      const model = (id: string, label: string, value: string | undefined, help: string): SettingsRow =>
        editable
          ? { id, label, group: "Models", scope: "Owner", kind: "model", optional: true, value: value ?? "", help }
          : { id, label, group: "Models", scope: "Owner", kind: "readonly", value: value ?? "off", help, changeHint: locked };
      const number = (id: keyof typeof NUMBERS, label: string, value: number, unit: string, help: string, min: number): SettingsRow =>
        editable
          ? { id, label, group: "Limits", scope: "Owner", kind: "number", value, min, integer: true, help: `${help} In ${unit}.` }
          : { id, label, group: "Limits", scope: "Owner", kind: "readonly", value: `${value} ${unit}`, help, changeHint: locked };
      return [
        editable
          ? { id: "search:providers", label: "Provider order", group: "Search", scope: "Owner", kind: "list", ordered: true, value: config.providers, choices: providerChoices,
              help: "Which providers run and in what order. Keyed providers are skipped without credentials." }
          : { id: "search:providers", label: "Provider order", group: "Search", scope: "Owner", kind: "readonly", value: config.providers.join(" → "), help: "Tried in this order.", changeHint: locked },
        ...Object.entries(PROVIDER_INFO).map(([name, info]): SettingsRow => ({
          id: `search:provider:${name}`,
          label: name,
          group: "Providers",
          scope: "Owner",
          kind: editable ? "toggle" : "readonly",
          value: config.providers.includes(name),
          help: `${info.scope} search${info.key ? ` · key ${keyStatus(info.key, config, env)}` : " · keyless"}`,
          ...(editable ? {} : { changeHint: locked }),
        })),
        ...(Object.keys(KEY_ENV) as KeyName[]).map((name): SettingsRow => ({
          id: `search:key:${name}`,
          label: `${name} key`,
          group: "Keys",
          scope: "Private",
          kind: editable ? "secret" : "readonly",
          value: keyStatus(name, config, env),
          placeholder: "paste the key · empty clears the stored key",
          help: `Stored in search.json (mode 0600). ${KEY_ENV[name].join(" or ")} wins when set.`,
          ...(editable ? {} : { changeHint: locked }),
        })),
        model("search:ranking", "Ranking model", config.rankingModel, "Ranks thorough searches; nothing is hidden silently."),
        model("search:offtopic", "Off-topic model", config.offTopicModel, "Fast web results this model calls off-topic fall through to the next provider."),
        number("search:budget", "Inline budget", config.maxInlineChars, "chars", "Shared by all results; each page read gets its own share, the rest stays behind a ref.", 1),
        number("search:cache", "Cache", Math.round(config.cacheTtlMs / 60_000), "min", "Identical queries are served locally inside this window; 0 turns it off.", 0),
        number("search:reader", "Reader limit", config.readerLimit, "chars", "Characters kept from a fetched page. Direct fetch first, Jina Reader as fallback.", 1),
      ];
    },
    ...(writeConfig
      ? {
          set(id: string, value: unknown) {
            const config = readConfig();
            if (id === "search:providers" && Array.isArray(value)) {
              writeConfig({ ...config, providers: value.map(String) });
              return undefined;
            }
            const provider = /^search:provider:(.+)$/.exec(id)?.[1];
            if (provider && provider in PROVIDER_INFO && typeof value === "boolean") {
              if (config.providers.includes(provider) !== value) writeConfig(applyPanelChoice(config, `provider:${provider}`));
              return undefined;
            }
            const key = /^search:key:(.+)$/.exec(id)?.[1];
            if (key && key in KEY_ENV && typeof value === "string") {
              writeConfig(applyPanelChoice(config, `key:${key}`, value));
              return `${key} key ${value.trim() ? "saved (hidden)" : "cleared"}${KEY_ENV[key as KeyName].some((name) => env[name]?.trim()) ? " · the environment variable still wins" : ""}`;
            }
            if ((id === "search:ranking" || id === "search:offtopic") && typeof value === "string") {
              writeConfig(applyPanelChoice(config, `model:${id === "search:ranking" ? "rankingModel" : "offTopicModel"}`, value));
              return undefined;
            }
            if (id in NUMBERS && typeof value === "number" && Number.isFinite(value) && value >= 0) {
              const { key: field, scale } = NUMBERS[id as keyof typeof NUMBERS];
              if (field !== "cacheTtlMs" && value < 1) throw new Error("must be at least 1");
              writeConfig({ ...config, [field]: Math.round(value * scale) });
              return undefined;
            }
            throw new Error(`${id} cannot be set to that value`);
          },
        }
      : {}),
  };
}
