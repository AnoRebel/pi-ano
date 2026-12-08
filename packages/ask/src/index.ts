import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { dialogPlacement } from "@anorebel/pi-ano-shared";
import { registerOwner, type RegisteredOwner } from "@anorebel/pi-ano-settings/owners";
import { findDuplicateAskTools } from "./guard.js";
import { createAskOwner } from "./settings.js";
import { registerAskTools } from "./tools.js";

export default function ask(pi: ExtensionAPI): void {
  // The legacy permissions extension still provides ask_user_question and its relay.
  const skipLegacy = existsSync(join(getAgentDir(), "extensions", "permissions", "index.ts"));
  registerAskTools(pi, { skipLegacy });

  let owner: RegisteredOwner | undefined;
  pi.on("session_start", (_event, ctx) => {
    try {
      owner = registerOwner(pi, ctx.sessionManager.getSessionId(), createAskOwner());
    } catch {
      owner = undefined; // The settings hub is optional; ask still works.
    }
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
        `Placement: ${dialogPlacement("ask")} · Background: per call · Timeout: per call`,
        "info",
      );
    },
  });
}

export * from "./core.js";
export * from "./form.js";
export * from "./guard.js";
export * from "./legacy.js";
export * from "./presenter.js";
export * from "./queue.js";
export * from "./settings.js";
export * from "./tool.js";
export * from "./tools.js";
export type * from "./types.js";
