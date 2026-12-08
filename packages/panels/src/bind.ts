import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { registerPanel, type PanelContribution } from "@anorebel/pi-ano-ui";

/** True when another extension registered a tool with this name; false before Pi is bound. */
export function hasTool(pi: ExtensionAPI, name: string): boolean {
  try {
    return pi.getAllTools().some((tool) => tool.name === name);
  } catch {
    return false;
  }
}

/**
 * Registers `panel` with the pi-ano UI on every session_start and returns a
 * `changed()` that asks the sidebar to redraw. Without the UI this is a no-op.
 * With `when`, the panel stays unregistered until `when()` holds; `changed()` re-checks it.
 */
export function bindPanel(
  pi: ExtensionAPI,
  panel: PanelContribution,
  onStart: (ctx: ExtensionContext) => void,
  when: () => boolean = () => true,
): () => void {
  let registered: { dispose(): void; changed(): void } | undefined;
  let sessionId: string | undefined;
  const register = (): void => {
    if (registered || sessionId === undefined || !when()) return;
    try {
      registered = registerPanel(pi, sessionId, panel);
    } catch {
      registered = undefined;
    }
  };
  pi.on("session_start", (_event, ctx) => {
    registered?.dispose();
    registered = undefined;
    onStart(ctx);
    sessionId = ctx.sessionManager.getSessionId();
    register();
  });
  pi.on("session_shutdown", () => {
    registered?.dispose();
    registered = undefined;
    sessionId = undefined;
  });
  return () => {
    if (registered) registered.changed();
    else register();
  };
}
