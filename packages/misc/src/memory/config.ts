import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";

export const ENGINES = ["current", "model", "command"] as const;
export type EngineKind = (typeof ENGINES)[number];
/** settled: after each run (upstream's wake); idle: after N idle minutes; end: at session end (runs at the next start); startup: first start after N hours. */
export const TRIGGERS = ["settled", "idle", "end", "startup"] as const;
export type Trigger = (typeof TRIGGERS)[number];

export interface MemoryConfig {
  version: 1;
  /** Off by default: installed but off, the extension captures, injects and spends nothing. */
  enabled: boolean;
  scope: "project" | "global";
  includeProvisional: boolean;
  injectBudget: number;
  engine: EngineKind;
  /** provider/id for the "model" engine. */
  model?: string;
  command: string;
  commandTimeoutSec: number;
  triggers: Trigger[];
  idleMinutes: number;
  startupHours: number;
  minRecords: number;
  minIntervalHours: number;
  /** Doctor urgency that waives the interval; 0 keeps the flat policy. */
  minUrgency: number;
}

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
  version: 1,
  enabled: false,
  scope: "project",
  includeProvisional: true,
  injectBudget: 3000,
  engine: "current",
  command: "claude -p --model haiku",
  commandTimeoutSec: 180,
  triggers: ["settled"],
  idleMinutes: 10,
  startupHours: 12,
  minRecords: 3,
  minIntervalHours: 6,
  minUrgency: 2,
};

const num = (value: unknown, fallback: number, min = 0): number =>
  typeof value === "number" && Number.isFinite(value) && value >= min ? value : fallback;

export function parseMemoryConfig(raw: unknown): MemoryConfig {
  const d = DEFAULT_MEMORY_CONFIG;
  if (raw === undefined) return { ...d, triggers: [...d.triggers] };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("invalid memory config: expected a JSON object");
  const v = raw as Record<string, unknown>;
  const triggers = Array.isArray(v.triggers) ? v.triggers.filter((t): t is Trigger => (TRIGGERS as readonly unknown[]).includes(t)) : [...d.triggers];
  return {
    version: 1,
    enabled: v.enabled === true,
    scope: v.scope === "global" ? "global" : "project",
    includeProvisional: v.includeProvisional !== false,
    injectBudget: num(v.injectBudget, d.injectBudget),
    engine: (ENGINES as readonly unknown[]).includes(v.engine) ? v.engine as EngineKind : d.engine,
    ...(typeof v.model === "string" && v.model.includes("/") ? { model: v.model } : {}),
    command: typeof v.command === "string" ? v.command : d.command,
    commandTimeoutSec: num(v.commandTimeoutSec, d.commandTimeoutSec, 5),
    triggers,
    idleMinutes: num(v.idleMinutes, d.idleMinutes, 1),
    startupHours: num(v.startupHours, d.startupHours),
    minRecords: num(v.minRecords, d.minRecords, 1),
    minIntervalHours: num(v.minIntervalHours, d.minIntervalHours),
    minUrgency: num(v.minUrgency, d.minUrgency),
  };
}

export const loadMemoryConfig = (): MemoryConfig => loadConfig("memory", parseMemoryConfig);
export const saveMemoryConfig = (config: MemoryConfig): void => saveConfig("memory", config);
