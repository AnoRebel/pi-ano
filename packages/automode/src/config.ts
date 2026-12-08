import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";
import { checkPattern, type Rule } from "./gate.js";
import type { PermissionMode } from "./status.js";

export interface GateConfig {
  version: 1;
  enabled: boolean;
  mode: PermissionMode;
  rememberScope: "session" | "project" | "global";
  rules: Rule[];
  threshold: number;
  classifierModel?: string;
  protectedExtra: string[];
}

export const DEFAULT_GATE_CONFIG: GateConfig = {
  version: 1,
  enabled: false,
  mode: "ask-risk",
  rememberScope: "session",
  rules: [],
  threshold: 0.65,
  protectedExtra: [],
};

const MODES: readonly PermissionMode[] = ["strict", "ask-risk", "session-allow"];
const SCOPES = ["session", "project", "global"] as const;

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const fail = (message: string): never => {
  throw new Error(`invalid automode config: ${message}`);
};

const parseRule = (value: unknown, index: number): Rule => {
  const rule = record(value);
  const kind = rule.kind === "allow" || rule.kind === "deny" ? rule.kind : fail(`rules[${index}].kind must be allow or deny`);
  const match = rule.match === "command" || rule.match === "path" ? rule.match : fail(`rules[${index}].match must be command or path`);
  if (typeof rule.pattern !== "string" || rule.pattern.trim() === "") fail(`rules[${index}].pattern is required`);
  try {
    checkPattern(rule.pattern as string);
  } catch (error) {
    fail(`rules[${index}]: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { kind, match, pattern: rule.pattern as string };
};

/** Merges a stored config over the defaults and validates every field. */
export function parseGateConfig(raw: unknown): GateConfig {
  if (raw === undefined) return { ...DEFAULT_GATE_CONFIG, rules: [], protectedExtra: [] };
  const value = record(raw);
  if (Object.keys(value).length === 0) return { ...DEFAULT_GATE_CONFIG, rules: [], protectedExtra: [] };

  const mode = value.mode ?? DEFAULT_GATE_CONFIG.mode;
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) fail(`mode must be one of ${MODES.join(", ")}`);

  const rememberScope = value.rememberScope ?? DEFAULT_GATE_CONFIG.rememberScope;
  if (typeof rememberScope !== "string" || !(SCOPES as readonly string[]).includes(rememberScope)) {
    fail(`rememberScope must be one of ${SCOPES.join(", ")}`);
  }

  const threshold = value.threshold ?? DEFAULT_GATE_CONFIG.threshold;
  if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    fail("threshold must be between 0 and 1");
  }

  const rules = Array.isArray(value.rules) ? value.rules : value.rules === undefined ? [] : fail("rules must be an array");

  const protectedExtra = Array.isArray(value.protectedExtra)
    ? value.protectedExtra
    : value.protectedExtra === undefined
      ? []
      : fail("protectedExtra must be an array of paths");
  if (protectedExtra.some((entry) => typeof entry !== "string")) fail("protectedExtra must be an array of paths");

  return {
    version: 1,
    enabled: value.enabled === true,
    // allow-all is per session: a stored one must not silently start the next session wide open
    mode: mode === "session-allow" ? "ask-risk" : (mode as PermissionMode),
    rememberScope: rememberScope as GateConfig["rememberScope"],
    rules: rules.map(parseRule),
    threshold: threshold as number,
    ...(typeof value.classifierModel === "string" ? { classifierModel: value.classifierModel } : {}),
    protectedExtra: [...protectedExtra] as string[],
  };
}

export function loadGateConfig(): GateConfig {
  return loadConfig("automode", parseGateConfig);
}

export function saveGateConfig(config: GateConfig): void {
  saveConfig("automode", config);
}
