// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { configPath, loadConfig } from "@anorebel/pi-ano-shared";
import type { AcpAgent, Config, Limits, LspConfig } from "./types.ts";
import { LANGUAGE_NAMES } from "./lsp.ts";
import { keys, modelName, object, text, thinkingLevel } from "./validation.ts";

export const MAX_RESUMES = 3;
export const DEFAULT_CONFIG: Readonly<Config> = Object.freeze({
  maxConcurrent: 4, maxRuns: 32, timeoutMs: 1800000, maxDepth: 2,
  watchdog: Object.freeze({ idleMs: 600000, loopRepeats: 5 }),
  agents: Object.freeze({}),
  acp: Object.freeze({}),
  council: Object.freeze({ members: [] as string[] }),
  forkMaxChars: 120000,
  prompts: true,
  backgroundKey: "ctrl+b",
  clearAfterMinutes: 30,
  mentions: true,
  failureOutput: true,
  runner: Object.freeze({}),
  btw: Object.freeze({}),
  goal: Object.freeze({}),
  lsp: Object.freeze({ enabled: true, timeoutMs: 5000, maxFiles: 20, maxDiagnostics: 50, servers: Object.freeze({}) }),
});

/** Tool names a template or profile may list; `subagent` grants nested delegation, `search` web access (pi-ano-search). */
export const TOOL_NAMES = ["read", "grep", "find", "ls", "diff", "bash", "edit", "write", "subagent", "search"] as const;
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

export function parseConfig(value: unknown, root = "subagents.json"): Config {
  const result: Config = { ...DEFAULT_CONFIG, watchdog: { ...DEFAULT_CONFIG.watchdog }, agents: {}, acp: {}, council: { members: [] }, runner: {}, btw: {}, goal: {}, lsp: { ...DEFAULT_CONFIG.lsp, servers: {} } };
  if (value === undefined) return result;
  const source = object(value, root);
  // Accept the retired history limit without rewriting anyone's settings.
  const bounds = { maxConcurrent: [1, 4], maxRuns: [1, 256], timeoutMs: [1000, 21600000], historyLimit: [1, 200], maxDepth: [1, 4], clearAfterMinutes: [0, 10080] } as const;
  keys(source, [...Object.keys(bounds), "watchdog", "agents", "acp", "council", "forkMaxChars", "runner", "lsp", "prompts", "backgroundKey", "mentions", "failureOutput", "btw", "goal"], root);
  if (source.btw !== undefined) {
    const btw = object(source.btw, `${root}.btw`);
    keys(btw, ["model", "thinking"], `${root}.btw`);
    if (btw.model !== undefined) result.btw.model = modelName(btw.model);
    if (btw.thinking !== undefined) result.btw.thinking = thinkingLevel(btw.thinking);
  }
  if (source.goal !== undefined) {
    const goal = object(source.goal, `${root}.goal`);
    keys(goal, ["audit", "auditModel", "auditThinking"], `${root}.goal`);
    if (goal.audit !== undefined && typeof goal.audit !== "boolean") throw new Error(`${root}.goal.audit must be true or false`);
    if (goal.audit !== undefined) result.goal.audit = goal.audit as boolean;
    if (goal.auditModel !== undefined) result.goal.auditModel = modelName(goal.auditModel);
    if (goal.auditThinking !== undefined) result.goal.auditThinking = thinkingLevel(goal.auditThinking);
  }
  if (source.failureOutput !== undefined) {
    if (typeof source.failureOutput !== "boolean") throw new Error(`${root}.failureOutput must be true or false`);
    result.failureOutput = source.failureOutput;
  }
  if (source.mentions !== undefined) {
    if (typeof source.mentions !== "boolean") throw new Error(`${root}.mentions must be true or false`);
    result.mentions = source.mentions;
  }
  if (source.backgroundKey !== undefined) {
    const key = text(source.backgroundKey, `${root}.backgroundKey`, 32).toLowerCase();
    if (key !== "off" && !/^((ctrl|alt|shift|super)\+)*[a-z0-9]+$/.test(key)) throw new Error(`${root}.backgroundKey must be a key such as "ctrl+b", or "off"`);
    result.backgroundKey = key;
  }
  if (source.lsp !== undefined) result.lsp = parseLsp(source.lsp, `${root}.lsp`);
  if (source.prompts !== undefined) {
    if (typeof source.prompts !== "boolean") throw new Error(`${root}.prompts must be true or false`);
    result.prompts = source.prompts;
  }
  if (source.forkMaxChars !== undefined) result.forkMaxChars = bounded(source.forkMaxChars, `${root}.forkMaxChars`, [1000, 2_000_000]);
  if (source.council !== undefined) {
    const council = object(source.council, `${root}.council`);
    keys(council, ["members", "synthesizer", "evaluator", "merger"], `${root}.council`);
    if (council.members !== undefined) {
      if (!Array.isArray(council.members) || council.members.length > 4) throw new Error(`${root}.council.members must list at most 4 models or agents`);
      result.council.members = council.members.map(entry => member(entry, `${root}.council.members`));
    }
    if (council.synthesizer !== undefined) result.council.synthesizer = member(council.synthesizer, `${root}.council.synthesizer`);
    for (const stage of ["evaluator", "merger"] as const) {
      if (council[stage] === undefined) continue;
      const model = member(council[stage], `${root}.council.${stage}`);
      // These stages run as inline read-only roles, so they take a model, not an agent.
      if (!model.includes("/")) throw new Error(`${root}.council.${stage} must be a provider/model id`);
      result.council[stage] = model;
    }
  }
  if (source.runner !== undefined) {
    const runner = object(source.runner, `${root}.runner`);
    keys(runner, ["command"], `${root}.runner`);
    if (runner.command !== undefined) {
      if (!Array.isArray(runner.command) || runner.command.length < 1 || runner.command.length > 8) throw new Error(`${root}.runner.command must be a list: the program, then its arguments`);
      result.runner.command = runner.command.map(part => text(part, `${root}.runner.command`, 4096));
    }
  }
  for (const key of Object.keys(bounds) as (keyof typeof bounds)[]) {
    if (source[key] === undefined) continue;
    const parsed = bounded(source[key], `${root}.${key}`, bounds[key]);
    if (key !== "historyLimit") result[key] = parsed;
  }
  if (source.watchdog !== undefined) {
    const watchdog = object(source.watchdog, `${root}.watchdog`);
    keys(watchdog, ["maxTurns", "maxTokens", "maxCostUsd", "idleMs", "loopRepeats"], `${root}.watchdog`);
    Object.assign(result.watchdog, parseLimits(watchdog, `${root}.watchdog`));
    if (watchdog.idleMs !== undefined) result.watchdog.idleMs = bounded(watchdog.idleMs, `${root}.watchdog.idleMs`, [10000, 21600000]);
    if (watchdog.loopRepeats !== undefined) result.watchdog.loopRepeats = bounded(watchdog.loopRepeats, `${root}.watchdog.loopRepeats`, [2, 100]);
  }
  if (source.agents !== undefined) {
    for (const [name, raw] of Object.entries(object(source.agents, `${root}.agents`))) {
      const label = `${root}.agents.${name}`;
      if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error(`${label}: agent names are lowercase letters, digits and hyphens`);
      const entry = object(raw, label);
      keys(entry, ["model", "thinking", "tools", "skills", "acp", ...Object.keys(LIMITS)], label);
      result.agents[name] = {
        ...(entry.model === undefined ? {} : { model: modelName(entry.model) }),
        ...(entry.thinking === undefined ? {} : { thinking: thinkingLevel(entry.thinking) }),
        ...(entry.tools === undefined ? {} : { tools: parseTools(entry.tools, `${label}.tools`) }),
        ...(entry.skills === undefined ? {} : { skills: parseSkills(entry.skills, `${label}.skills`) }),
        ...(entry.acp === undefined ? {} : { acp: acpName(entry.acp, `${label}.acp`) }),
        ...parseLimits(entry, label),
      };
    }
  }
  if (source.acp !== undefined) {
    const agents = object(source.acp, `${root}.acp`);
    if (Object.keys(agents).length > 16) throw new Error(`${root}.acp lists at most 16 agents`);
    for (const [name, raw] of Object.entries(agents)) result.acp[acpName(name, `${root}.acp`)] = parseAcpAgent(raw, `${root}.acp.${name}`);
  }
  for (const [name, profile] of Object.entries(result.agents)) {
    if (profile.acp && !acpAgent(result, profile.acp)) throw new Error(`${root}.agents.${name}.acp: '${profile.acp}' is not defined under acp`);
  }
  return result;
}

/** ACP agents usable by name without a subagents.json entry; an entry of the same name replaces one. */
export const ACP_PRESETS: Readonly<Record<string, AcpAgent>> = Object.freeze({
  claude: { command: ["claude-agent-acp"], permissions: "ask" },
  codex: { command: ["codex-acp"], permissions: "ask" },
  gemini: { command: ["gemini", "--acp"], permissions: "ask" },
  opencode: { command: ["opencode", "acp"], permissions: "ask" },
});
export const acpAgent = (config: Config, name: string): AcpAgent | undefined => config.acp[name] ?? ACP_PRESETS[name];

/** The name of an external ACP agent: lowercase letters, digits and hyphens. */
export function acpName(value: unknown, label: string): string {
  const name = text(value, label, 64);
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error(`${label}: '${name}' is not an ACP agent name (lowercase letters, digits and hyphens)`);
  return name;
}

function parseAcpAgent(value: unknown, label: string): AcpAgent {
  const source = object(value, label);
  keys(source, ["command", "env", "permissions", "options"], label);
  if (!Array.isArray(source.command) || source.command.length < 1 || source.command.length > 16) throw new Error(`${label}.command must be a list: the program, then its arguments`);
  const agent: AcpAgent = { command: source.command.map(part => text(part, `${label}.command`, 4096)), permissions: "ask" };
  if (source.env !== undefined) {
    const env = object(source.env, `${label}.env`);
    if (Object.keys(env).length > 32) throw new Error(`${label}.env sets at most 32 variables`);
    agent.env = {};
    for (const [key, entry] of Object.entries(env)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)) throw new Error(`${label}.env: '${key}' is not a variable name`);
      if (typeof entry !== "string" || entry.length > 8192 || entry.includes("\0")) throw new Error(`${label}.env.${key} must be text of at most 8192 characters`);
      agent.env[key] = entry;
    }
  }
  if (source.options !== undefined) {
    const options = object(source.options, `${label}.options`);
    if (Object.keys(options).length > 16) throw new Error(`${label}.options sets at most 16 options`);
    agent.options = {};
    for (const [key, entry] of Object.entries(options)) agent.options[text(key, `${label}.options`, 128)] = text(entry, `${label}.options.${key}`, 256);
  }
  if (source.permissions !== undefined) {
    if (source.permissions !== "ask" && source.permissions !== "deny") throw new Error(`${label}.permissions must be "ask" or "deny"`);
    agent.permissions = source.permissions;
  }
  return agent;
}

/** Profile skills: names the session knows, or absolute or `~/` paths. They replace the agent's skills and preferred skills. */
function parseSkills(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 16) throw new Error(`${label} must be a list of at most 16 skill names or paths`);
  return value.map(item => {
    const entry = text(item, label, 4096);
    if (entry.startsWith("~/")) return path.join(os.homedir(), entry.slice(2));
    if (path.isAbsolute(entry) || /^[a-z0-9][a-z0-9-]{0,63}$/.test(entry)) return entry;
    throw new Error(`${label}: '${entry}' is neither a skill name nor an absolute or ~/ path`);
  });
}

function parseLsp(value: unknown, label: string): LspConfig {
  const source = object(value, label);
  keys(source, ["enabled", "timeoutMs", "maxFiles", "maxDiagnostics", "servers"], label);
  const lsp: LspConfig = { ...DEFAULT_CONFIG.lsp, servers: {} };
  if (source.enabled !== undefined) {
    if (typeof source.enabled !== "boolean") throw new Error(`${label}.enabled must be true or false`);
    lsp.enabled = source.enabled;
  }
  if (source.timeoutMs !== undefined) lsp.timeoutMs = bounded(source.timeoutMs, `${label}.timeoutMs`, [500, 600_000]);
  if (source.maxFiles !== undefined) lsp.maxFiles = bounded(source.maxFiles, `${label}.maxFiles`, [1, 500]);
  if (source.maxDiagnostics !== undefined) lsp.maxDiagnostics = bounded(source.maxDiagnostics, `${label}.maxDiagnostics`, [0, 1000]);
  if (source.servers !== undefined) {
    const servers = object(source.servers, `${label}.servers`);
    keys(servers, [...LANGUAGE_NAMES], `${label}.servers`);
    for (const [language, command] of Object.entries(servers)) {
      if (command === false) { lsp.servers[language] = false; continue; }
      if (!Array.isArray(command) || command.length < 1 || command.length > 16) throw new Error(`${label}.servers.${language} must be false or a list: the program, then its arguments`);
      lsp.servers[language] = command.map(part => text(part, `${label}.servers.${language}`, 4096));
    }
  }
  return lsp;
}

/** A council member: an exact provider/model, or an agent (template) name. */
function member(value: unknown, label: string): string {
  const name = text(value, label, 512);
  if (name.includes("/")) return modelName(name);
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error(`${label}: '${name}' is neither provider/model nor an agent name`);
  return name;
}

/**
 * Reads `<agent dir>/pi-ano/subagents.json`. Without that file, falls back to the
 * retired `minimalSubagents` key in Pi's settings (`legacy` reads it) and reports so.
 */
export function loadSubagentsConfig(legacy: () => unknown): { config: Config; legacy: boolean } {
  if (existsSync(configPath("subagents"))) return { config: loadConfig("subagents", parseConfig), legacy: false };
  const value = legacy();
  return { config: parseConfig(value, "minimalSubagents"), legacy: value !== undefined };
}
