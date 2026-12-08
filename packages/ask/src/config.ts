import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";

export type AskNotify = "bell" | "osc9" | "osc777" | "off";

export interface AskConfig {
  /** Register the legacy `ask_user_question` tool (~200 tokens on every request). */
  legacyTool: boolean;
  /** How a waiting question announces itself in the terminal. */
  notify: AskNotify;
}

export const DEFAULT_ASK_CONFIG: AskConfig = { legacyTool: false, notify: "bell" };

const NOTIFY: readonly AskNotify[] = ["bell", "osc9", "osc777", "off"];

export function parseAskConfig(raw: unknown): AskConfig {
  if (raw === undefined) return { ...DEFAULT_ASK_CONFIG };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("ask config must be an object");
  const { legacyTool, notify } = raw as Record<string, unknown>;
  if (legacyTool !== undefined && typeof legacyTool !== "boolean") throw new Error("legacyTool must be true or false");
  if (notify !== undefined && !NOTIFY.includes(notify as AskNotify)) throw new Error(`notify must be one of ${NOTIFY.join(", ")}`);
  return {
    legacyTool: (legacyTool as boolean | undefined) ?? DEFAULT_ASK_CONFIG.legacyTool,
    notify: (notify as AskNotify | undefined) ?? DEFAULT_ASK_CONFIG.notify,
  };
}

/** Reads `<agent dir>/pi-ano/ask.json`; a broken file falls back to the defaults and says why. */
export function loadAskConfig(): { config: AskConfig; error?: string } {
  try {
    return { config: loadConfig("ask", parseAskConfig) };
  } catch (error) {
    return { config: { ...DEFAULT_ASK_CONFIG }, error: error instanceof Error ? error.message : String(error) };
  }
}

export function saveAskConfig(config: AskConfig): void {
  saveConfig("ask", parseAskConfig(config));
}

/** Rings the terminal when a question starts waiting. Never throws. */
export function notifyWaiting(mode: AskNotify, message: string, write: (text: string) => void = (text) => process.stdout.write(text)): void {
  // Control characters (and `;` for OSC 777 fields) would end the sequence early.
  const clean = message.replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, 120);
  try {
    if (mode === "bell") write("\x07");
    else if (mode === "osc9") write(`\x1b]9;${clean}\x07`);
    else if (mode === "osc777") write(`\x1b]777;notify;pi ask;${clean.replaceAll(";", ":")}\x07`);
  } catch {
    // a notification is a courtesy; the form still opens
  }
}
