// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import type { Config, Limits } from "./types.ts";
import { keys, modelName, object, text, thinkingLevel } from "./validation.ts";

export const MAX_RESUMES = 3;
export const DEFAULT_CONFIG: Readonly<Config> = Object.freeze({
  maxConcurrent: 4, maxRuns: 32, timeoutMs: 1800000, maxDepth: 2,
  watchdog: Object.freeze({ idleMs: 600000, loopRepeats: 5 }),
  agents: Object.freeze({}),
});

/** Tool names a template or profile may list; `subagent` grants nested delegation. */
export const TOOL_NAMES = ["read", "grep", "find", "ls", "diff", "bash", "edit", "write", "subagent"] as const;
const LIMITS = { timeoutMs: [1000, 21600000], maxTurns: [1, 10000], maxTokens: [1000, 1e9], maxCostUsd: [0.01, 1000] } as const;

function bounded(value: unknown, label: string, [min, max]: readonly [number, number], integer = true): number {
  if (typeof value !== "number" || !Number.isFinite(value) || (integer && !Number.isSafeInteger(value)) || value < min || value > max) {
    throw new Error(`${label} must be ${integer ? "an integer" : "a number"} between ${min} and ${max}`);
  }
  return value;
}

/** Run guard limits from settings or template frontmatter. */
export function parseLimits(source: Record<string, unknown>, label: string): Limits {
  const limits: Limits = {};
  for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    if (source[key] !== undefined) limits[key] = bounded(source[key], `${label}.${key}`, LIMITS[key], key !== "maxCostUsd");
  }
  return limits;
}

export function parseTools(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > TOOL_NAMES.length) throw new Error(`${label} must be a list of tool names`);
  const tools = value.map(item => text(item, label, 16));
  for (const tool of tools) {
    if (!(TOOL_NAMES as readonly string[]).includes(tool)) throw new Error(`${label}: unknown tool '${tool}'; use ${TOOL_NAMES.join(", ")}`);
  }
  return [...new Set(tools)];
}

export function parseConfig(value: unknown): Config {
  const result: Config = { ...DEFAULT_CONFIG, watchdog: { ...DEFAULT_CONFIG.watchdog }, agents: {} };
  if (value === undefined) return result;
  const source = object(value, "minimalSubagents");
  // Accept the retired history limit without rewriting anyone's settings.
  const bounds = { maxConcurrent: [1, 4], maxRuns: [1, 256], timeoutMs: [1000, 21600000], historyLimit: [1, 200], maxDepth: [1, 4] } as const;
  keys(source, [...Object.keys(bounds), "watchdog", "agents"], "minimalSubagents");
  for (const key of Object.keys(bounds) as (keyof typeof bounds)[]) {
    if (source[key] === undefined) continue;
    const parsed = bounded(source[key], `minimalSubagents.${key}`, bounds[key]);
    if (key !== "historyLimit") result[key] = parsed;
  }
  if (source.watchdog !== undefined) {
    const watchdog = object(source.watchdog, "minimalSubagents.watchdog");
    keys(watchdog, ["maxTurns", "maxTokens", "maxCostUsd", "idleMs", "loopRepeats"], "minimalSubagents.watchdog");
    Object.assign(result.watchdog, parseLimits(watchdog, "minimalSubagents.watchdog"));
    if (watchdog.idleMs !== undefined) result.watchdog.idleMs = bounded(watchdog.idleMs, "minimalSubagents.watchdog.idleMs", [10000, 21600000]);
    if (watchdog.loopRepeats !== undefined) result.watchdog.loopRepeats = bounded(watchdog.loopRepeats, "minimalSubagents.watchdog.loopRepeats", [2, 100]);
  }
  if (source.agents !== undefined) {
    for (const [name, raw] of Object.entries(object(source.agents, "minimalSubagents.agents"))) {
      const label = `minimalSubagents.agents.${name}`;
      if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error(`${label}: agent names are lowercase letters, digits and hyphens`);
      const entry = object(raw, label);
      keys(entry, ["model", "thinking", "tools", ...Object.keys(LIMITS)], label);
      result.agents[name] = {
        ...(entry.model === undefined ? {} : { model: modelName(entry.model) }),
        ...(entry.thinking === undefined ? {} : { thinking: thinkingLevel(entry.thinking) }),
        ...(entry.tools === undefined ? {} : { tools: parseTools(entry.tools, `${label}.tools`) }),
        ...parseLimits(entry, label),
      };
    }
  }
  return result;
}
