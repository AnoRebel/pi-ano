import type { SettingsOwner } from "@anorebel/pi-ano-settings/owners";
import { dialogPlacement } from "@anorebel/pi-ano-shared";
import { DEFAULT_ASK_CONFIG, type AskConfig } from "./config.js";

/** Read-only view of ask settings; the hub owns edits and no second store is created. */
export function createAskOwner(config: AskConfig = DEFAULT_ASK_CONFIG): SettingsOwner {
  return {
    id: "ask",
    title: "Ask",
    tabs: ["ask"],
    rows: () => [
      {
        id: "ask:placement",
        label: "Dialog placement",
        group: "Ask",
        scope: "Owner",
        kind: "readonly",
        value: dialogPlacement("ask"),
        help: "Where question forms open. Change it in ~/.pi/agent/pi-ano/dialogs.json.",
      },
      {
        id: "ask:legacy",
        label: "Legacy ask_user_question",
        group: "Ask",
        scope: "Owner",
        kind: "readonly",
        value: config.legacyTool ? "on" : "off",
        help: "legacyTool in ~/.pi/agent/pi-ano/ask.json; on costs ~200 tokens per request. Applies on /reload.",
      },
      {
        id: "ask:notify",
        label: "Notify when waiting",
        group: "Ask",
        scope: "Owner",
        kind: "readonly",
        value: config.notify,
        help: "notify in ~/.pi/agent/pi-ano/ask.json: bell, osc9, osc777 or off.",
      },
      {
        id: "ask:background",
        label: "Background questions",
        group: "Ask",
        scope: "Owner",
        kind: "readonly",
        value: "per call",
        help: "The model chooses per call; a queued form opens when the composer is empty, /ask-panel brings it back.",
      },
      {
        id: "ask:timeout",
        label: "Timeout and fallback",
        group: "Ask",
        scope: "Owner",
        kind: "readonly",
        value: "per call",
        help: "The model may set timeoutSeconds and a fallback; any key stops the clock; expiry is never approval.",
      },
    ],
  };
}
