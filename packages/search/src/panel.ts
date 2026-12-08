import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { SelectList, type SelectItem } from "@earendil-works/pi-tui";
import { mainColumn } from "@anorebel/pi-ano-shared";
import { KEY_ENV, resolveKey, type KeyName, type SearchConfig } from "./config.js";

/** Every provider the tool knows, with its scope and key. */
export const PROVIDER_INFO: Record<string, { scope: "web" | "code"; key?: KeyName; keyless: boolean }> = {
  brave: { scope: "web", key: "brave", keyless: false },
  exa: { scope: "web", key: "exa", keyless: false },
  duckduckgo: { scope: "web", keyless: true },
  parallel: { scope: "web", key: "parallel", keyless: true },
  "grep.app": { scope: "code", keyless: true },
  github: { scope: "code", key: "github", keyless: false },
  sourcegraph: { scope: "code", key: "sourcegraph", keyless: false },
  context7: { scope: "code", key: "context7", keyless: true },
};

type Env = Record<string, string | undefined>;

/** Where a key comes from, never the key itself. */
export function keyStatus(name: KeyName, config: SearchConfig, env: Env): string {
  const { from } = resolveKey(name, config, env);
  return from ? `set (${from})` : `not set (${KEY_ENV[name].join(" or ")})`;
}

export function panelItems(config: SearchConfig, env: Env): SelectItem[] {
  const providers = Object.entries(PROVIDER_INFO).map(([name, info]): SelectItem => {
    const enabled = config.providers.includes(name);
    const key = info.key ? keyStatus(info.key, config, env) : "keyless";
    const idle = enabled && !info.keyless && info.key && !resolveKey(info.key, config, env).key ? " · skipped until a key is set" : "";
    return { value: `provider:${name}`, label: `${enabled ? "[x]" : "[ ]"} ${name}`, description: `${info.scope} · ${info.keyless && info.key ? `keyless, key ${key}` : key}${idle}` };
  });
  const keys = (Object.keys(KEY_ENV) as KeyName[]).map((name): SelectItem => ({ value: `key:${name}`, label: `${name} key`, description: keyStatus(name, config, env) }));
  return [
    ...providers,
    ...keys,
    { value: "model:rankingModel", label: "ranking model", description: config.rankingModel ?? "off" },
    { value: "model:offTopicModel", label: "off-topic model", description: config.offTopicModel ?? "off" },
  ];
}

/** Applies one panel choice; `text` is the typed value for keys and models (empty clears). */
export function applyPanelChoice(config: SearchConfig, choice: string, text?: string): SearchConfig {
  const [kind, name = ""] = choice.split(/:(.*)/s);
  if (kind === "provider") {
    const providers = config.providers.includes(name) ? config.providers.filter((entry) => entry !== name) : [...config.providers, name];
    return { ...config, providers };
  }
  if (text === undefined) return config;
  const value = text.trim();
  if (kind === "key" && name in KEY_ENV) {
    const keys = { ...config.keys };
    if (value) keys[name as KeyName] = value;
    else delete keys[name as KeyName];
    const { keys: _old, ...rest } = config;
    return Object.keys(keys).length ? { ...rest, keys } : rest;
  }
  if (kind === "model" && (name === "rankingModel" || name === "offTopicModel")) {
    const { [name]: _old, ...rest } = config;
    return value ? { ...rest, [name]: value } : rest;
  }
  return config;
}

/**
 * `/search` panel: an overlay list of providers, keys and models, centered beside the pi-ano
 * sidebar. Keys are typed into Pi's input dialog and only their source is ever shown.
 */
export async function openSearchPanel(ctx: ExtensionContext, read: () => SearchConfig, write: (config: SearchConfig) => void, env: Env): Promise<void> {
  let selected = 0;
  for (;;) {
    const items = panelItems(read(), env);
    const choice = await ctx.ui.custom<string | undefined>(
      (tui, theme, _keys, done) => {
        const list = new SelectList(items, Math.max(3, Math.min(items.length, tui.terminal.rows - 6)), {
          selectedPrefix: (text) => theme.fg("accent", text),
          selectedText: (text) => theme.fg("accent", text),
          description: (text) => theme.fg("muted", text),
          scrollInfo: (text) => theme.fg("dim", text),
          noMatch: (text) => text,
        });
        list.setSelectedIndex(selected);
        list.onSelect = (item) => {
          selected = items.indexOf(item);
          done(item.value);
        };
        list.onCancel = () => done(undefined);
        return {
          render: (width: number) => [theme.bold("Search providers and keys"), ...list.render(width), theme.fg("dim", "enter toggles or sets · esc closes")],
          invalidate: () => list.invalidate(),
          handleInput: (data: string) => {
            list.handleInput(data);
            tui.requestRender();
          },
        };
      },
      {
        overlay: true,
        overlayOptions: () => {
          const main = mainColumn(process.stdout.columns ?? 80);
          return { width: Math.max(20, Math.min(90, main.columns - 2)), maxHeight: "90%", ...(main.offsetX ? { offsetX: main.offsetX } : {}) };
        },
      },
    );
    if (choice === undefined) return;
    let text: string | undefined;
    if (choice.startsWith("key:")) {
      const name = choice.slice(4) as KeyName;
      text = await ctx.ui.input(`${name} key (empty clears; ${KEY_ENV[name].join(" or ")} wins when set)`, "");
    } else if (choice.startsWith("model:")) {
      text = await ctx.ui.input("provider/model (empty turns it off)", "");
    }
    try {
      write(applyPanelChoice(read(), choice, text));
    } catch (cause) {
      ctx.ui.notify(`search: ${cause instanceof Error ? cause.message : String(cause)}`, "error");
      return;
    }
  }
}
