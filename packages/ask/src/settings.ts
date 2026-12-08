import type { SettingsOwner } from "@anorebel/pi-ano-settings/owners";
import { dialogPlacement } from "@anorebel/pi-ano-shared";

/** Read-only view of ask settings; the hub owns edits and no second store is created. */
export function createAskOwner(): SettingsOwner {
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
        help: "Where question forms open. Change it in /ui settings or ~/.pi/agent/pi-ano/dialogs.json.",
      },
      {
        id: "ask:background",
        label: "Background questions",
        group: "Ask",
        scope: "Owner",
        kind: "readonly",
        value: "per call",
        help: "The model chooses per call; a background form waits above the composer.",
      },
      {
        id: "ask:timeout",
        label: "Timeout and fallback",
        group: "Ask",
        scope: "Owner",
        kind: "readonly",
        value: "per call",
        help: "The model may set timeoutSeconds and a fallback; expiry is never approval.",
      },
    ],
  };
}
