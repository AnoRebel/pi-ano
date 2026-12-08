import type { SettingsOwner, SettingsRow } from "@anorebel/pi-ano-settings/owners";
import type { GateConfig } from "./config.js";
import type { PermissionMode } from "./status.js";

/** What the hub may change; the extension applies it exactly as `/automode` and the shortcut do. */
export interface AutomodeControl {
  /** Why the gate refuses changes (its stored config is invalid), or undefined. */
  broken(): string | undefined;
  /** Allow all is session-only state, never stored. */
  allowAll(): boolean;
  apply(change: { enabled?: boolean; mode?: PermissionMode; classifierModel?: string; threshold?: number }): void | Promise<void>;
}

// The confirmation texts the shortcut and the permission dialog use.
export const ALLOW_ALL_CONFIRM = {
  title: "Allow all for this session?",
  message: "Every unresolved call runs without asking until the session ends. Deny rules and protected paths still block.",
};

const MODES = [
  { label: "Strict", value: "strict", description: "Every unresolved call asks" },
  { label: "Ask risky", value: "ask-risk", description: "Routine calls run; risky ones ask" },
  { label: "Allow all (session)", value: "session-allow", description: "Nothing asks until the session ends; not saved; asks to confirm" },
];

/**
 * The Automode tab. With a control, mode, on/off, classifier and threshold apply at once and
 * every change that relaxes the gate asks first; rules and the log hand off to `/automode`.
 * Without one (or while the config is invalid) every row is read-only.
 */
export function createAutomodeOwner(readConfig: () => GateConfig, control?: AutomodeControl): SettingsOwner {
  return {
    id: "automode",
    title: "Automode",
    tabs: ["automode"],
    rows: () => {
      const config = readConfig();
      const broken = control?.broken();
      const editable = control !== undefined && !broken;
      const locked = broken ? `The automode config is invalid and is not overwritten; fix it first: ${broken}` : "Change it with /automode or the shift+tab shortcut.";
      const mode = control?.allowAll() ? "session-allow" : config.mode;
      const rows: SettingsRow[] = [
        editable
          ? { id: "automode:enabled", label: "Gate", group: "Automode", scope: "Owner", kind: "toggle", value: config.enabled, help: "Guards tool calls with the rules, protected paths and approvals below. Turning it off asks first." }
          : { id: "automode:enabled", label: "Gate", group: "Automode", scope: "Owner", kind: "readonly", value: config.enabled ? "on" : "off", help: "Guards tool calls.", changeHint: locked },
        editable
          ? { id: "automode:mode", label: "Mode", group: "Automode", scope: "Owner", kind: "choice", value: mode, choices: MODES, help: "Strict, Ask risky or Allow all (session only, confirmed). Saved for Strict and Ask risky." }
          : { id: "automode:mode", label: "Mode", group: "Automode", scope: "Owner", kind: "readonly", value: mode, help: "Strict, Ask risky or Allow all (session).", changeHint: locked },
        editable
          ? { id: "automode:classifier", label: "Classifier model", group: "Classifier", scope: "Owner", kind: "model", optional: true, value: config.classifierModel ?? "", help: "Metadata-only review in Ask risky mode. Only safe verdicts at or above the threshold skip the dialog. Turning it on asks first." }
          : { id: "automode:classifier", label: "Classifier", group: "Classifier", scope: "Owner", kind: "readonly", value: config.classifierModel ? `${config.classifierModel} @ ${config.threshold}` : "off", help: "Metadata-only. Only safe verdicts at or above the threshold skip the dialog.", changeHint: broken ? locked : "Set classifierModel and threshold in automode.json." },
        ...(editable
          ? [{ id: "automode:threshold", label: "Threshold", group: "Classifier", scope: "Owner", kind: "number", value: config.threshold, min: 0, max: 1, help: "Confidence a safe verdict needs to skip the dialog (0–1). Lowering it asks first." } satisfies SettingsRow]
          : []),
        editable
          ? { id: "automode:rules", label: "Rules", group: "Rules", scope: "Owner", kind: "handoff", value: `${config.rules.length} rules`, command: "/automode rules", help: "Deny rules win, then protected paths, then allow rules. Opens /automode rules, which confirms every change." }
          : { id: "automode:rules", label: "Rules", group: "Rules", scope: "Owner", kind: "readonly", value: `${config.rules.length}`, help: "Deny rules win, then protected paths, then allow rules.", changeHint: broken ? locked : "Edit with /automode rules." },
        {
          id: "automode:protected",
          label: "Protected paths",
          group: "Rules",
          scope: "Owner",
          kind: "readonly",
          value: "agent · .pi · .git · CI · secrets · startup files · toolkit",
          help: "Writes here are refused regardless of rules or approval.",
          changeHint: "Built in and never relaxed here; add more with protectedExtra in automode.json.",
        },
        editable
          ? { id: "automode:audit", label: "Audit log", group: "Rules", scope: "Owner", kind: "handoff", value: "bounded JSONL", command: "/automode logs", help: "Decisions are recorded under the agent dir's pi-ano/logs/automode.jsonl. Opens /automode logs." }
          : { id: "automode:audit", label: "Audit log", group: "Rules", scope: "Owner", kind: "readonly", value: "bounded JSONL", help: "Decisions are recorded under the agent dir's pi-ano/logs/automode.jsonl.", changeHint: "View with /automode logs." },
      ];
      return rows;
    },
    ...(control
      ? {
          confirm(id: string, value: unknown) {
            const config = readConfig();
            if (id === "automode:enabled" && value === false && config.enabled) {
              return { title: "Turn automode off?", message: "Tool calls run without the automode gate until it is turned back on." };
            }
            if (id === "automode:mode" && value === "session-allow" && !control.allowAll()) return ALLOW_ALL_CONFIRM;
            if (id === "automode:classifier" && typeof value === "string" && value && value !== config.classifierModel) {
              return { title: "Use this classifier?", message: `In Ask risky mode, calls ${value} rates safe at ${config.threshold} or above run without asking. Deny rules and protected paths still block.` };
            }
            if (id === "automode:threshold" && typeof value === "number" && value < config.threshold) {
              return { title: "Lower the classifier threshold?", message: `Safe verdicts at ${value} or above will skip the dialog (was ${config.threshold}).` };
            }
            return undefined;
          },
          async set(id: string, value: unknown) {
            const broken = control.broken();
            if (broken) throw new Error(`the automode config is invalid; fix it first: ${broken}`);
            if (id === "automode:enabled" && typeof value === "boolean") await control.apply({ enabled: value });
            else if (id === "automode:mode" && typeof value === "string" && MODES.some((mode) => mode.value === value)) await control.apply({ mode: value as PermissionMode });
            else if (id === "automode:classifier" && typeof value === "string") await control.apply({ classifierModel: value });
            else if (id === "automode:threshold" && typeof value === "number" && value >= 0 && value <= 1) await control.apply({ threshold: value });
            else throw new Error(`${id} cannot be set to that value`);
            if (id === "automode:mode" && value === "session-allow") return "Allow all for this session · deny rules and protected paths still block";
            return undefined;
          },
        }
      : {}),
  };
}
