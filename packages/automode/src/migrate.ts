import { DEFAULT_GATE_CONFIG, type GateConfig } from "./config.js";
import type { Rule } from "./gate.js";

export interface MigrationResult {
  config: GateConfig;
  imported: string[];
  dropped: string[];
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * Converts the previous permissions config. Only allow/deny rules that map to a
 * command or path survive; ask rules are redundant (unresolved calls ask anyway).
 */
export function migrateLegacyPermissions(raw: unknown): MigrationResult {
  const value = record(raw);
  const rules = value.rules;
  if (value.version !== 1 || !Array.isArray(rules)) {
    return { config: { ...DEFAULT_GATE_CONFIG, rules: [], protectedExtra: [] }, imported: [], dropped: ["legacy config"] };
  }

  const imported: string[] = [];
  const dropped: string[] = [];
  const converted: Rule[] = [];

  for (const entry of rules) {
    const rule = record(entry);
    const id = typeof rule.id === "string" ? rule.id : `rule-${imported.length + dropped.length}`;
    const action = rule.action;
    if (action !== "allow" && action !== "deny") {
      dropped.push(id);
      continue;
    }
    if (rule.tool === "bash" && typeof rule.exact === "string" && rule.exact.trim() !== "") {
      converted.push({ kind: action, match: "command", pattern: rule.exact });
      imported.push(id);
      continue;
    }
    if (typeof rule.path === "string" && rule.path.trim() !== "") {
      converted.push({ kind: action, match: "path", pattern: rule.path });
      imported.push(id);
      continue;
    }
    dropped.push(id);
  }

  return {
    config: {
      ...DEFAULT_GATE_CONFIG,
      enabled: true,
      mode: value.mode === "strict" ? "strict" : "ask-risk",
      rememberScope: value.rememberScope === "project" || value.rememberScope === "global" ? value.rememberScope : "session",
      rules: converted,
      protectedExtra: [],
    },
    imported,
    dropped,
  };
}
