import type { SettingsOwner } from "@anorebel/pi-ano-settings/owners";
import type { GateConfig } from "./config.js";

/** Read-only view of the gate; `/automode` owns edits and the hub keeps no second store. */
export function createAutomodeOwner(readConfig: () => GateConfig): SettingsOwner {
  return {
    id: "automode",
    title: "Automode",
    tabs: ["automode"],
    rows: () => {
      const config = readConfig();
      return [
        {
          id: "automode:mode",
          label: "Mode",
          group: "Automode",
          scope: "Owner",
          kind: "readonly",
          value: config.mode,
          help: "Strict, Ask risky or Allow all (session). Change it with /automode.",
        },
        {
          id: "automode:classifier",
          label: "Classifier",
          group: "Automode",
          scope: "Owner",
          kind: "readonly",
          value: config.classifierModel ? `${config.classifierModel} @ ${config.threshold}` : "off",
          help: "Metadata-only. Only safe verdicts at or above the threshold skip the dialog.",
        },
        {
          id: "automode:rules",
          label: "Rules",
          group: "Automode",
          scope: "Owner",
          kind: "readonly",
          value: `${config.rules.length}`,
          help: "Deny rules win, then protected paths, then allow rules. Edit with /automode rules.",
        },
        {
          id: "automode:protected",
          label: "Protected paths",
          group: "Automode",
          scope: "Owner",
          kind: "readonly",
          value: "agent · .pi · .git · CI · secrets · startup files · toolkit",
          help: "Writes here are refused regardless of rules or approval.",
        },
        {
          id: "automode:audit",
          label: "Audit log",
          group: "Automode",
          scope: "Owner",
          kind: "readonly",
          value: "bounded JSONL",
          help: "Decisions are recorded under ~/.pi/agent/pi-ano/logs/automode.jsonl. View with /automode logs.",
        },
      ];
    },
  };
}
