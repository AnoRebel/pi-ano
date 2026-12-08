import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";
import { checkPattern, SHELL_SYNTAX, type Rule } from "./gate.js";
import type { PermissionMode } from "./status.js";

export interface GateConfig {
  version: 1;
  enabled: boolean;
  mode: PermissionMode;
  rules: Rule[];
  threshold: number;
  classifierModel?: string;
  protectedExtra: string[];
}

export const DEFAULT_GATE_CONFIG: GateConfig = {
  version: 1,
  enabled: false,
  mode: "ask-risk",
  rules: [],
  threshold: 0.65,
  protectedExtra: [],
};

const MODES: readonly PermissionMode[] = ["strict", "ask-risk", "session-allow"];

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

/**
 * Merges a stored config over the defaults and validates every field.
 * `rememberScope` is retired (remembered permissions are session-only): an old file that still
 * sets it loads, `warn` is told, and the key is dropped on the next save.
 */
export function parseGateConfig(raw: unknown, warn?: (message: string) => void): GateConfig {
  if (raw === undefined) return { ...DEFAULT_GATE_CONFIG, rules: [], protectedExtra: [] };
  const value = record(raw);
  if (Object.keys(value).length === 0) return { ...DEFAULT_GATE_CONFIG, rules: [], protectedExtra: [] };

  const mode = value.mode ?? DEFAULT_GATE_CONFIG.mode;
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) fail(`mode must be one of ${MODES.join(", ")}`);

  if ("rememberScope" in value) {
    warn?.("rememberScope is no longer supported and is ignored: remembered permissions last for the session only; add an allow rule to keep one");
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

  // allow-all is per session: a stored one must not silently start the next session wide open
  if (mode === "session-allow") warn?.('mode "session-allow" is per session and is not loaded from the file: starting in ask-risk');
  const parsed = rules.map(parseRule);
  // valid but inert: these never matched, and with the shell parser they still don't. Warn, don't fail.
  for (const rule of parsed) {
    if (rule.kind === "allow" && rule.match === "command" && SHELL_SYNTAX.test(rule.pattern)) {
      warn?.(`allow rule "${rule.pattern}" contains shell syntax and never matches: allow rules only match plain commands`);
    }
  }

  return {
    version: 1,
    enabled: value.enabled === true,
    mode: mode === "session-allow" ? "ask-risk" : (mode as PermissionMode),
    rules: parsed,
    threshold: threshold as number,
    ...(typeof value.classifierModel === "string" ? { classifierModel: value.classifierModel } : {}),
    protectedExtra: [...protectedExtra] as string[],
  };
}

export function loadGateConfig(warn?: (message: string) => void): GateConfig {
  let retired: Record<string, unknown> | undefined;
  const config = loadConfig("automode", (raw) => {
    if (raw && typeof raw === "object" && !Array.isArray(raw) && "rememberScope" in raw) retired = raw as Record<string, unknown>;
    return parseGateConfig(raw, retired ? undefined : warn);
  });
  // drop the retired key once, keeping every other field as written, so the warning doesn't repeat
  if (retired) {
    const { rememberScope: _dropped, ...rest } = retired;
    try {
      saveConfig("automode", rest);
      warn?.("Removed the retired rememberScope from automode.json (backup: automode.json.bak). Remembered approvals last for the session; add an allow rule to keep one.");
    } catch {
      warn?.("rememberScope is no longer supported and is ignored: remembered permissions last for the session only; add an allow rule to keep one");
    }
  }
  return config;
}

export function saveGateConfig(config: GateConfig): void {
  saveConfig("automode", config);
}
