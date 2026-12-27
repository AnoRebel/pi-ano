import { relative } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { diagnosticsPanel, panelFromData, type PanelContribution } from "../index.js";
import { bindPanel, hasTool } from "./bind.js";

/** pi-lens's documented push event: full per-file replace, higher `seq` wins. */
export const LENS_DIAGNOSTICS_EVENT = "pilens:diagnostics";

export interface DiagnosticsPanelSource {
  snapshot(): { items: readonly string[]; available?: boolean; reason?: string };
}

export function createLensPanel(source: DiagnosticsPanelSource, clear?: PanelContribution["clear"]): PanelContribution {
  return panelFromData("diagnostics", "DIAGNOSTICS", () => {
    const state = source.snapshot();
    return diagnosticsPanel(state.items, state.available !== false, state.reason ?? "pi-lens unavailable");
  }, clear);
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Diagnostics from pi-lens's `pilens:diagnostics` bus event; no import of pi-lens itself. */
export default function lensPanel(pi: ExtensionAPI): void {
  const files = new Map<string, string[]>();
  let seq = -1;
  let heard = false;
  let available = false;
  let cwd = "";
  const changed = bindPanel(
    pi,
    createLensPanel({
      snapshot: () => {
        const items = [...files].map(([path, severities]) => {
          const counts = ["error", "warning"].map((kind) => [kind, severities.filter((s) => s === kind).length] as const);
          const other = severities.length - counts[0]![1] - counts[1]![1];
          const parts = [...counts.filter(([, n]) => n > 0).map(([kind, n]) => plural(n, kind)), ...(other > 0 ? [plural(other, "note")] : [])];
          return `${cwd ? relative(cwd, path) : path}: ${parts.join(", ")}`;
        });
        return { items };
      },
    // pi-lens keeps a file's findings until it checks that file again, so old ones are cleared by hand; a new check brings them back.
    }, { label: () => (files.size ? "clear until next check" : undefined), run: () => { files.clear(); changed(); } }),
    (ctx) => {
      cwd = ctx.cwd;
      available = hasTool(pi, "lens_diagnostics");
    },
    // Without pi-lens the panel stays out of the sidebar instead of saying so forever.
    () => available || heard,
  );
  pi.events.on(LENS_DIAGNOSTICS_EVENT, (raw) => {
    const payload = raw as { v?: unknown; seq?: unknown; files?: unknown };
    if (payload?.v !== 1 || typeof payload.seq !== "number" || !Array.isArray(payload.files)) return;
    if (payload.seq <= seq) return;
    seq = payload.seq;
    heard = true;
    for (const file of payload.files as { path?: unknown; diagnostics?: unknown }[]) {
      if (typeof file?.path !== "string" || !Array.isArray(file.diagnostics)) continue;
      if (file.diagnostics.length === 0) files.delete(file.path);
      else files.set(file.path, file.diagnostics.map((d) => String((d as { severity?: unknown })?.severity)));
    }
    changed();
  });
}
