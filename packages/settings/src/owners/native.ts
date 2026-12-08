import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SettingsOwner, SettingsRowValue } from "@anorebel/pi-ano-shared";

const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** Model and provider choices backed by the live registry. */
export function createModelsOwner(pi: ExtensionAPI, ctx: ExtensionContext): SettingsOwner {
  return {
    id: "models",
    title: "Models",
    tabs: ["models"],
    rows: () => {
      const model = ctx.model;
      const available = ctx.modelRegistry.getAvailable().slice(0, 60);
      const current = model ? `${model.provider}/${model.id}` : "none";
      return [
        {
          id: "models:current",
          label: "Current model",
          group: "Model",
          scope: "Session",
          kind: "readonly",
          value: current,
          help: "Active model for this session.",
        },
        {
          id: "models:model",
          label: "Choose model",
          group: "Model",
          scope: "Session",
          kind: "choice",
          value: current,
          choices: available.map((entry) => ({ label: `${entry.provider}/${entry.id}`, value: `${entry.provider}/${entry.id}` })),
          help: "Applies immediately; provider authentication still belongs to /login.",
        },
        {
          id: "models:thinking",
          label: "Thinking level",
          group: "Model",
          scope: "Session",
          kind: "choice",
          value: pi.getThinkingLevel(),
          choices: THINKING.map((level) => ({ label: level, value: level })),
          help: "Applies immediately to the next request.",
        },
        {
          id: "models:providers",
          label: "Providers",
          group: "Access",
          scope: "Session",
          kind: "readonly",
          value: `${new Set(available.map((entry) => entry.provider)).size} available`,
          help: "Sign in or out with /login and /logout; credentials are never copied into the hub.",
        },
      ];
    },
    set(id: string, value: SettingsRowValue) {
      if (id === "models:thinking") {
        pi.setThinkingLevel(value as never);
        return;
      }
      if (id === "models:model") {
        const [provider, ...rest] = String(value).split("/");
        const model = provider ? ctx.modelRegistry.find(provider, rest.join("/")) : undefined;
        if (model) void pi.setModel(model as never);
      }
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
