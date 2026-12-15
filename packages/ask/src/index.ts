import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { dialogPlacement } from "@anorebel/pi-ano-shared";
import { registerOwner, type RegisteredOwner } from "@anorebel/pi-ano-settings/owners";
import { registerAnswerCommand } from "./answer.js";
import { createAskRuntime, registerAskBackground } from "./background.js";
import { loadAskConfig, notifyWaiting, saveAskConfig, type AskConfig } from "./config.js";
import { findDuplicateAskTools } from "./guard.js";
import { createPresenter } from "./presenter.js";
import { presenterForContext } from "./dialog-presenter.js";
import { createAskOwner } from "./settings.js";
import { registerAskTools } from "./tools.js";

/** The legacy local permissions extension registers `ask_user_question` itself. */
export const legacyPermissionsExtension = (): boolean => existsSync(join(getAgentDir(), "extensions", "permissions", "index.ts"));

export default function ask(pi: ExtensionAPI): void {
  const loaded = loadAskConfig();
  const { error } = loaded;
  let config = loaded.config;
  // ask_user_question is registered whenever Pi can switch tools on and off, and legacyTool only
  // decides whether it is active, so the setting applies at once. Without that API (older hosts)
  // it is registered only when on, and a change applies on /reload.
  const live = typeof pi.getActiveTools === "function" && typeof pi.setActiveTools === "function";
  const syncLegacy = (): void => {
    if (!live || legacyPermissionsExtension()) return;
    try {
      const active = pi.getActiveTools();
      const has = active.includes("ask_user_question");
      if (config.legacyTool && !has) pi.setActiveTools([...active, "ask_user_question"]);
      else if (!config.legacyTool && has) pi.setActiveTools(active.filter((name) => name !== "ask_user_question"));
    } catch { /* tool switching is best effort */ }
  };
  const write = (next: AskConfig): void => {
    saveAskConfig(next);
    const changed = next.legacyTool !== config.legacyTool;
    config = next;
    if (changed) syncLegacy();
  };
  const presenterFor = (ctx: ExtensionContext) => presenterForContext(ctx, createPresenter);
  const notify = (subject: string) => notifyWaiting(config.notify, subject);
  const runtime = createAskRuntime(pi, { presenterFor, notify });
  registerAskBackground(pi, runtime);
  // ask_user_question is opt-in (legacyTool). While the legacy permissions extension exists it
  // provides the tool, so registering it here too would be a duplicate.
  registerAskTools(pi, { runtime, notify, legacyTool: (live || config.legacyTool) && !legacyPermissionsExtension() });
  registerAnswerCommand(pi, presenterFor);

  let owner: RegisteredOwner | undefined;
  pi.on("session_start", (_event, ctx) => {
    syncLegacy();
    try {
      owner = registerOwner(pi, ctx.sessionManager.getSessionId(), createAskOwner(() => config, error ? undefined : write, error, live));
    } catch {
      owner = undefined; // The settings hub is optional; ask still works.
    }
    if (error) ctx.ui.notify(`ask: ${error}; using defaults.`, "warning");
    for (const name of findDuplicateAskTools(pi)) {
      ctx.ui.notify(`Duplicate tool ${name}; disable the old ask package so one provider is active.`, "error");
    }
  });
  pi.on("session_shutdown", () => {
    owner?.dispose();
    owner = undefined;
  });

  pi.registerCommand("ask-settings", {
    description: "Show ask settings",
    handler: async (_args, ctx) => {
      ctx.ui.notify(
        `Placement: ${dialogPlacement("ask")} · Legacy tool: ${config.legacyTool ? "on" : "off"} · Notify: ${config.notify}`,
        "info",
      );
    },
  });
}

export * from "./answer.js";
export * from "./background.js";
export * from "./config.js";
export * from "./core.js";
export * from "./delivery.js";
export * from "./form.js";
export * from "./guard.js";
export * from "./journal.js";
export * from "./legacy.js";
export * from "./paste.js";
export * from "./presenter.js";
export * from "./settings.js";
export * from "./tool.js";
export * from "./tools.js";
export type * from "./types.js";
