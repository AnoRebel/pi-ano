import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SettingsOwner, SettingsRow, SettingsRowValue } from "@anorebel/pi-ano-shared";
import { modelChoices } from "../editors.js";

const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** The SettingsManager methods the Models tab uses; each one is probed because older hosts lack some. */
export interface ModelSettings {
  getDefaultProvider?(): string | undefined;
  getDefaultModel?(): string | undefined;
  setDefaultModelAndProvider?(provider: string, modelId: string): void;
  getDefaultThinkingLevel?(): string | undefined;
  setDefaultThinkingLevel?(level: never): void;
  getEnabledModels?(): string[] | undefined;
  setEnabledModels?(patterns: string[] | undefined): void;
  reload?(): Promise<void>;
  flush?(): Promise<void>;
  drainErrors?(): unknown[];
}

const CACHE_MS = 2000;
const split = (value: SettingsRowValue): [string, string] => {
  const [provider = "", ...rest] = String(value).split("/");
  return [provider, rest.join("/")];
};

/**
 * Models tab: the session's model and thinking level, and the User defaults Pi keeps in its
 * settings (default model, default thinking, the models Ctrl+P cycles through).
 */
export function createModelsOwner(pi: ExtensionAPI, ctx: ExtensionContext, settings?: () => ModelSettings): SettingsOwner {
  let cache: { at: number; manager: ModelSettings } | undefined;
  // ponytail: rows() runs per render; a short TTL keeps settings reads to about one per hub open.
  const manager = (): ModelSettings | undefined => {
    if (!settings) return undefined;
    if (!cache || Date.now() - cache.at > CACHE_MS) cache = { at: Date.now(), manager: settings() };
    return cache.manager;
  };
  const can = (name: keyof ModelSettings): boolean => typeof manager()?.[name] === "function";
  const persist = async (apply: (target: ModelSettings) => void): Promise<void> => {
    const target = manager();
    if (!target) throw new Error("Pi settings are not available");
    await target.reload?.();
    if (target.drainErrors?.().length) throw new Error("Pi settings could not be read; fix the settings file first");
    apply(target);
    await target.flush?.();
    if (target.drainErrors?.().length) throw new Error("Pi settings could not be saved");
    cache = undefined;
  };
  const older = "This Pi version has no settings API for it; use /model or /settings.";
  const thinking = THINKING.map((level) => ({ label: level, value: level }));
  return {
    id: "models",
    title: "Models",
    tabs: ["models"],
    rows: () => {
      const model = ctx.model;
      let available: ReturnType<typeof ctx.modelRegistry.getAvailable> = [];
      try {
        available = ctx.modelRegistry.getAvailable();
      } catch {
        // no registry on this host: the pickers say so
      }
      const choices = modelChoices(available);
      const target = manager();
      const defaultProvider = target?.getDefaultProvider?.(), defaultModel = target?.getDefaultModel?.();
      const rows: SettingsRow[] = [
        {
          id: "models:model",
          label: "Model",
          group: "This session",
          scope: "Session",
          kind: "model",
          value: model ? `${model.provider}/${model.id}` : "",
          choices,
          help: "The model for this session; applies to the next request. Provider sign-in belongs to /login.",
        },
        {
          id: "models:thinking",
          label: "Thinking level",
          group: "This session",
          scope: "Session",
          kind: "choice",
          value: pi.getThinkingLevel(),
          choices: thinking,
          help: "Applies to the next request, clamped to what the model supports.",
        },
        can("setDefaultModelAndProvider")
          ? {
              id: "models:default",
              label: "Default model",
              group: "Defaults",
              scope: "User",
              kind: "model",
              value: defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : "",
              choices,
              help: "The model new sessions start with; saved to Pi's settings.",
            }
          : { id: "models:default", label: "Default model", group: "Defaults", scope: "User", kind: "readonly", value: defaultModel ?? "unknown", help: "The model new sessions start with.", changeHint: older },
        can("setDefaultThinkingLevel")
          ? {
              id: "models:defaultThinking",
              label: "Default thinking",
              group: "Defaults",
              scope: "User",
              kind: "choice",
              value: target?.getDefaultThinkingLevel?.() ?? "",
              choices: thinking,
              help: "The thinking level new sessions start with; saved to Pi's settings.",
            }
          : { id: "models:defaultThinking", label: "Default thinking", group: "Defaults", scope: "User", kind: "readonly", value: "unknown", help: "The thinking level new sessions start with.", changeHint: older },
        can("setEnabledModels")
          ? {
              id: "models:scoped",
              label: "Ctrl+P models",
              group: "Defaults",
              scope: "User",
              kind: "list",
              ordered: true,
              value: target?.getEnabledModels?.() ?? [],
              choices,
              help: "The models Ctrl+P cycles through, in order; none means every available model. Saved as enabledModels for new sessions (/scoped-models changes this one).",
            }
          : { id: "models:scoped", label: "Ctrl+P models", group: "Defaults", scope: "User", kind: "readonly", value: "unknown", help: "The models Ctrl+P cycles through.", changeHint: "Use /scoped-models." },
        {
          id: "models:providers",
          label: "Providers",
          group: "Access",
          scope: "Session",
          kind: "readonly",
          value: `${new Set(available.map((entry) => entry.provider)).size} signed in`,
          help: "Providers with credentials; only their models are listed.",
          changeHint: "Sign in or out with /login and /logout; credentials are never copied into the hub.",
        },
        { id: "command:/login", label: "Sign in", group: "Access", scope: "Private", kind: "handoff", value: "/login", command: "/login", help: "Closes the hub and prepares /login; you press Enter." },
        { id: "command:/logout", label: "Sign out", group: "Access", scope: "Private", kind: "handoff", value: "/logout", command: "/logout", help: "Closes the hub and prepares /logout; you press Enter." },
      ];
      return rows;
    },
    async set(id: string, value: SettingsRowValue) {
      if (id === "models:thinking") {
        pi.setThinkingLevel(String(value) as never);
        return;
      }
      if (id === "models:model") {
        const [provider, modelId] = split(value);
        const model = ctx.modelRegistry.find(provider, modelId);
        if (!model) throw new Error(`${String(value)} is not available`);
        if ((await pi.setModel(model as never)) === false) throw new Error(`no credentials for ${provider}; sign in with /login`);
        return;
      }
      if (id === "models:default") {
        const [provider, modelId] = split(value);
        if (!provider || !modelId) throw new Error("choose a model");
        await persist((target) => target.setDefaultModelAndProvider!(provider, modelId));
        return `Default model: ${String(value)} · new sessions start with it`;
      }
      if (id === "models:defaultThinking") {
        await persist((target) => target.setDefaultThinkingLevel!(String(value) as never));
        return `Default thinking: ${String(value)} · new sessions start with it`;
      }
      if (id === "models:scoped") {
        const list = Array.isArray(value) ? value.map(String) : [];
        await persist((target) => target.setEnabledModels!(list.length ? list : undefined));
        return `Ctrl+P models: ${list.length ? `${list.length} saved` : "all available"} · applies to new sessions`;
      }
      throw new Error(`${id} is read-only`);
    },
  };
}


/** Tool toggles backed by the live active-tool set. */
export function createToolsOwner(pi: ExtensionAPI): SettingsOwner {
  return {
    id: "tools",
    title: "Tools & safety",
    tabs: ["tools"],
    rows: () => {
      const active = new Set(pi.getActiveTools());
      const all = pi.getAllTools();
      return [
        {
          id: "tools:summary",
          label: "Active tools",
          group: "Tools",
          scope: "Session",
          kind: "readonly",
          value: `${active.size} / ${all.length}`,
          help: "Toggling a tool changes what the model can call in this session.",
          changeHint: "A count; toggle the tools below.",
        },
        ...all
          .slice()
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((tool) => ({
            id: `tools:${tool.name}`,
            label: tool.name,
            group: "Tools",
            scope: "Session" as const,
            kind: "toggle" as const,
            value: active.has(tool.name),
            help: "Enabled for this session.",
          })),
        {
          id: "tools:safety",
          label: "Permission policy",
          group: "Safety",
          scope: "Owner",
          kind: "readonly",
          value: "Automode tab",
          help: "Approval rules and the guard mode live in the Automode tab when its package is active.",
          changeHint: "Change it in the Automode tab (Tab to it), or with /automode.",
        },
      ];
    },
    set(id: string, value: SettingsRowValue) {
      if (!id.startsWith("tools:")) return;
      const name = id.slice("tools:".length);
      const active = new Set(pi.getActiveTools());
      if (value) active.add(name);
      else active.delete(name);
      pi.setActiveTools([...active]);
    },
  };
}
