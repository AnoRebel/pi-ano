import { loadConfig, saveConfig } from "./config.js";

export type DialogPlacement = "inline" | "centered" | "auto";
export type DialogId = "settings" | "ask" | "permissions" | "subagent";

export interface DialogConfig {
  default: DialogPlacement;
  perDialog: Partial<Record<DialogId, DialogPlacement>>;
}

const PLACEMENTS: readonly DialogPlacement[] = ["inline", "centered", "auto"];
const IDS: readonly DialogId[] = ["settings", "ask", "permissions", "subagent"];

export const DEFAULT_DIALOGS: DialogConfig = {
  default: "inline",
  perDialog: { settings: "centered" },
};

const isPlacement = (value: unknown): value is DialogPlacement =>
  typeof value === "string" && (PLACEMENTS as readonly string[]).includes(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const parsePlacement = (value: unknown, where: string): DialogPlacement => {
  if (!isPlacement(value)) throw new Error(`${where} must be one of ${PLACEMENTS.join(", ")}`);
  return value;
};

/** Reads <agent>/pi-ano/dialogs.json, falling back to the documented defaults. */
export function dialogConfig(): DialogConfig {
  return loadConfig("dialogs", (raw) => {
    if (raw === undefined) return { ...DEFAULT_DIALOGS, perDialog: { ...DEFAULT_DIALOGS.perDialog } };
    if (!isRecord(raw)) throw new Error("dialogs config must be an object");

    const fallback = raw.default === undefined ? DEFAULT_DIALOGS.default : parsePlacement(raw.default, "default");
    const perDialog: Partial<Record<DialogId, DialogPlacement>> = { ...DEFAULT_DIALOGS.perDialog };

    if (raw.perDialog !== undefined) {
      if (!isRecord(raw.perDialog)) throw new Error("perDialog must be an object");
      for (const [id, value] of Object.entries(raw.perDialog)) {
        if (!(IDS as readonly string[]).includes(id)) continue;
        perDialog[id as DialogId] = parsePlacement(value, `perDialog.${id}`);
      }
    }

    return { default: fallback, perDialog };
  });
}

export function dialogPlacement(id?: DialogId): DialogPlacement {
  const config = dialogConfig();
  return (id ? config.perDialog[id] : undefined) ?? config.default;
}

/** Writes one dialog's placement to dialogs.json, keeping every other key. A broken file is not overwritten. */
export function saveDialogPlacement(id: DialogId, placement: DialogPlacement): void {
  parsePlacement(placement, id);
  dialogConfig();
  const raw = loadConfig("dialogs", (value) => (isRecord(value) ? value : {}));
  const perDialog = isRecord(raw.perDialog) ? raw.perDialog : {};
  saveConfig("dialogs", { ...raw, perDialog: { ...perDialog, [id]: placement } });
}
