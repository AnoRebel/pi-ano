import type { SettingsOwner, SettingsRow } from "@anorebel/pi-ano-settings/owners";
import { dialogPlacement, saveDialogPlacement, type DialogPlacement } from "@anorebel/pi-ano-shared";
import { DEFAULT_ASK_CONFIG, type AskConfig, type AskNotify } from "./config.js";

/** Writes ask.json; the extension keeps the live copy. Absent while ask.json is invalid. */
export type AskWrite = (next: AskConfig) => void;

const PLACEMENTS = [
  { label: "Inline", value: "inline", description: "Above the composer" },
  { label: "Centered", value: "centered", description: "Over the transcript" },
  { label: "Auto", value: "auto", description: "Inline when there is room" },
];
const NOTIFY = [
  { label: "Bell", value: "bell", description: "Terminal bell" },
  { label: "OSC 9", value: "osc9", description: "Desktop notification (iTerm2, WezTerm, kitty)" },
  { label: "OSC 777", value: "osc777", description: "Desktop notification (foot, Ghostty, rxvt)" },
  { label: "Off", value: "off", description: "No signal" },
];

/** The Ask tab: placement (dialogs.json) and ask.json settings apply when chosen; per-call behaviour is the model's. */
export function createAskOwner(config: AskConfig | (() => AskConfig) = DEFAULT_ASK_CONFIG, write?: AskWrite, broken?: string, liveLegacy = false): SettingsOwner {
  const read = typeof config === "function" ? config : () => config;
  const locked = broken ? `ask.json is invalid and is not overwritten; fix it first: ${broken}` : "Read-only here.";
  return {
    id: "ask",
    title: "Ask",
    tabs: ["ask"],
    rows: () => {
      const current = read();
      let placement: string | undefined;
      try {
        placement = dialogPlacement("ask");
      } catch {
        placement = undefined;
      }
      const rows: SettingsRow[] = [
        placement
          ? { id: "ask:placement", label: "Dialog placement", group: "Ask", scope: "Owner", kind: "choice", value: placement, choices: PLACEMENTS, help: "Where question forms open; saved to dialogs.json and used by the next form." }
          : { id: "ask:placement", label: "Dialog placement", group: "Ask", scope: "Owner", kind: "readonly", value: "unreadable", help: "Where question forms open.", changeHint: "dialogs.json is invalid; fix it (in the agent dir's pi-ano folder) first." },
        write
          ? { id: "ask:legacy", label: "Legacy ask_user_question", group: "Ask", scope: "Owner", kind: "toggle", ...(liveLegacy ? {} : { reload: true }), value: current.legacyTool, help: `legacyTool in ask.json; on costs ~200 tokens per request. ${liveLegacy ? "Applies at once." : "Applies after /reload."}` }
          : { id: "ask:legacy", label: "Legacy ask_user_question", group: "Ask", scope: "Owner", kind: "readonly", value: current.legacyTool ? "on" : "off", help: "legacyTool in ask.json; on costs ~200 tokens per request.", changeHint: locked },
        write
          ? { id: "ask:notify", label: "Notify when waiting", group: "Ask", scope: "Owner", kind: "choice", value: current.notify, choices: NOTIFY, help: "How a waiting question announces itself; applies to the next question." }
          : { id: "ask:notify", label: "Notify when waiting", group: "Ask", scope: "Owner", kind: "readonly", value: current.notify, help: "notify in ask.json: bell, osc9, osc777 or off.", changeHint: locked },
        {
          id: "ask:background",
          label: "Background questions",
          group: "Per call",
          scope: "Owner",
          kind: "readonly",
          value: "per call",
          help: "The model chooses per call; a queued form opens when the composer is empty, /ask-panel brings it back.",
          changeHint: "The model decides this per question; there is no setting.",
        },
        {
          id: "ask:timeout",
          label: "Timeout and fallback",
          group: "Per call",
          scope: "Owner",
          kind: "readonly",
          value: "per call",
          help: "The model may set timeoutSeconds and a fallback; any key stops the clock; expiry is never approval.",
          changeHint: "The model sets these per question; there is no setting.",
        },
      ];
      return rows;
    },
    set(id, value) {
      if (id === "ask:placement" && PLACEMENTS.some((entry) => entry.value === value)) {
        saveDialogPlacement("ask", value as DialogPlacement);
        return undefined;
      }
      if (!write) throw new Error(locked);
      if (id === "ask:legacy" && typeof value === "boolean") {
        write({ ...read(), legacyTool: value });
        return `Legacy ask_user_question: ${value ? "On" : "Off"}${liveLegacy ? "" : " · applies after /reload"}`;
      }
      if (id === "ask:notify" && NOTIFY.some((entry) => entry.value === value)) {
        write({ ...read(), notify: value as AskNotify });
        return undefined;
      }
      throw new Error(`${id} cannot be set to that value`);
    },
  };
}
