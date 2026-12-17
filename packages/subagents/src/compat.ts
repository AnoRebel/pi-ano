/**
 * Compatibility with extensions written for nicobailon's pi-subagents: its in-process RPC
 * (`subagents:rpc:v1:*`), the structured delegation events (`prompt-template:subagent:*`),
 * runtime agent registration and capability ceilings. Contracts follow pi-subagents'
 * docs/extension-api.md; features this package does not have answer with a clear error.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Check } from "typebox/value";
import { errorText, isLive, type Profile, type RunRecord, type Task, type Usage } from "./types.ts";
import type { ChainRecord } from "./workflows.ts";
import { measuredUsage } from "./usage.ts";

export const RPC_REQUEST = "subagents:rpc:v1:request";
export const RPC_READY = "subagents:rpc:v1:ready";
export const RPC_REPLY = "subagents:rpc:v1:reply:";
export const EVENTS = {
  jobsChanged: "subagent:jobs-changed", asyncStarted: "subagent:async-started", asyncComplete: "subagent:async-complete",
  childStatus: "subagent:child-status", processTerminal: "subagent:process-terminal",
} as const;
export const DELEGATION = {
  request: "prompt-template:subagent:request", started: "prompt-template:subagent:started", update: "prompt-template:subagent:update",
  response: "prompt-template:subagent:response", cancel: "prompt-template:subagent:cancel",
} as const;
export const RUNTIME_AGENT_EVENT = "pi-subagents:runtime-agent-register:v1";
const CEILING_KEY = Symbol.for("pi-subagents.capability-ceiling.v1");
const METHODS = ["ping", "status", "manage", "spawn", "steer", "interrupt", "stop", "resume", "cost"] as const;

/** What the compatibility layer needs from the owning session. */
export interface CompatHost {
  sessionId(): string | undefined;
  cwd(): string;
  runs(): RunRecord[];
  chains(): ChainRecord[];
  status(id: string): RunRecord;
  /** Prepares and launches one task; quiet runs send no wake-up to the agent. */
  spawn(task: Task, quiet: boolean, cwd?: string): Promise<string>;
  workflow(name: string, input: string | undefined, cwd?: string): Promise<ChainRecord>;
  steer(id: string, message: string, followUp: boolean): Promise<void>;
  stop(id: string, interrupt: boolean): Promise<void>;
  resume(id: string, message?: string): Promise<void>;
  settled(id: string): Promise<RunRecord>;
  read(file: string): Promise<string>;
  parentUsage(): Usage | undefined;
  /** Schedule management for RPC `manage` (this project's schedules). */
  manage?(action: ManageAction, id: string | undefined): unknown;
}
export const MANAGE_ACTIONS = ["schedule.list", "schedule.show", "schedule.history", "schedule.pause", "schedule.resume", "schedule.run", "schedule.delete"] as const;
export type ManageAction = typeof MANAGE_ACTIONS[number];

class RpcError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const string = (value: unknown, field: string): string => {
  if (typeof value !== "string" || !value.trim()) throw new RpcError("invalid_params", `${field} must be a nonempty string`);
  return value.trim();
};

/** pi-subagents' state names, used by its status DTOs and the SUBAGENTS panel's RPC reader. */
export function legacyState(state: RunRecord["state"] | ChainRecord["state"]): string {
  return ({ starting: "queued", running: "running", waiting_for_agent: "running", cancelling: "running", completed: "complete",
    failed: "failed", cancelled: "stopped", interrupted: "paused", cleanup_unknown: "failed" } as Record<string, string>)[state] ?? state;
}
const tokens = (usage?: Usage) => {
  const measured = measuredUsage(usage);
  return measured ? { input: measured.input, output: measured.output, total: measured.input + measured.output } : { input: 0, output: 0, total: 0 };
};

export function statusData(host: CompatHost) {
  const runs = host.runs();
  const active = runs.filter(run => isLive(run.state));
  const entries = active.slice(0, 32).map(run => ({
    key: run.id, agent: run.agent, model: run.model, effort: run.thinking, goal: run.task.slice(0, 200),
    startedAt: Date.parse(run.startedAt), tokens: tokens(run.usage),
  }));
  return {
    text: `${active.length} active sub-agent${active.length === 1 ? "" : "s"}; ${runs.length} in this session.`,
    details: { runs: runs.map(run => ({ id: run.id, agent: run.agent, state: run.state, ...(run.reportPath ? { reportPath: run.reportPath } : {}) })), chains: host.chains() },
    fleet: { version: 1, entries, totalActive: active.length, omitted: Math.max(0, active.length - entries.length) },
    asyncSnapshot: { version: 1, runs: runs.map(run => ({
      id: run.id, label: run.agent, state: legacyState(run.state), startedAt: Date.parse(run.startedAt),
      ...(run.endedAt ? { endedAt: Date.parse(run.endedAt) } : {}),
    })) },
  };
}

export function costData(host: CompatHost) {
  const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 };
  const children = host.runs().map(run => ({
    label: run.agent, agent: run.agent, runId: run.id,
    usage: { ...zero, ...measuredUsage(run.usage), turns: run.turns ?? 0 }, ...(run.sessionPath ? { sessionFile: run.sessionPath } : {}),
  }));
  const add = (a: typeof zero, b: typeof zero) => Object.fromEntries(Object.keys(zero).map(key => [key, a[key as keyof typeof zero] + b[key as keyof typeof zero]])) as typeof zero;
  const childTotal = children.reduce((sum, child) => add(sum, child.usage), { ...zero });
  const parent = { ...zero, ...host.parentUsage() };
  return { version: 1, parent, children, childTotal, total: add(parent, childTotal), unresolvedAsyncChildren: 0 };
}

function ping(host: CompatHost) {
  return {
    version: 1, provider: "@anorebel/pi-ano-subagents", methods: [...METHODS],
    capabilities: {
      status: true, statusProjection: { version: 1, untargeted: "in-memory-when-ready", targeted: "executor" },
      managementActions: host.manage ? [...MANAGE_ACTIONS] : [], fleetStatus: { version: 1 }, asyncSpawn: true, steer: true, nonRecoveringSteer: true,
      interrupt: true, stop: true, resume: true, cost: { version: 1 },
    },
    events: { ready: RPC_READY, request: RPC_REQUEST, replyPrefix: RPC_REPLY, ...EVENTS },
    session: { cwd: host.cwd(), sessionId: host.sessionId() },
  };
}

async function handle(host: CompatHost, method: string, params: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case "ping": return ping(host);
    case "status": {
      const id = params.id ?? params.runId;
      if (id === undefined) return statusData(host);
      const run = host.status(string(id, "id"));
      return { text: `${run.agent}: ${run.state}`, details: run, fleet: statusData(host).fleet };
    }
    case "manage": {
      const action = string(params.action, "action");
      if (!(MANAGE_ACTIONS as readonly string[]).includes(action)) throw new RpcError("unsupported", `Only schedule actions are managed over RPC: ${MANAGE_ACTIONS.join(", ")}`);
      if (!host.manage) throw new RpcError("unsupported", "Schedules are not available in this session");
      const id = action === "schedule.list" ? undefined : string(params.id, "id");
      return host.manage(action as ManageAction, id);
    }
    case "spawn": {
      if (params.script !== undefined || params.workflow === true) throw new RpcError("unsupported", "Inline workflow scripts are not supported; pass agent and task, or workflow with a saved workflow name (Markdown or a script file in a workflows folder)");
      if (params.async === false) throw new RpcError("invalid_params", "RPC spawn is async-only");
      const cwd = params.cwd === undefined ? undefined : string(params.cwd, "cwd");
      if (typeof params.workflow === "string") {
        const chain = await host.workflow(params.workflow, params.task === undefined ? undefined : string(params.task, "task"), cwd);
        return { runId: chain.id, id: chain.id, state: legacyState(chain.state) };
      }
      const agent = string(params.agent, "agent");
      const id = await host.spawn({ template: agent, task: params.task === undefined ? `Act as ${agent}.` : string(params.task, "task"),
        ...(typeof params.model === "string" ? { model: params.model } : {}) }, false, cwd);
      return { runId: id, id, state: "queued" };
    }
    case "steer": {
      const mode = params.mode ?? "steer";
      if (mode !== "steer" && mode !== "follow_up" && mode !== "auto") throw new RpcError("invalid_params", "mode must be steer, follow_up or auto");
      await host.steer(string(params.id ?? params.runId, "id"), string(params.message, "message"), mode === "follow_up");
      return { deliveryStatus: mode === "follow_up" ? "queued" : "delivered" };
    }
    case "interrupt":
    case "stop": {
      const id = string(params.id ?? params.runId, "id");
      await host.stop(id, method === "interrupt");
      return { id, state: "stopping" };
    }
    case "resume": {
      const id = string(params.id ?? params.runId, "id");
      await host.resume(id, params.message === undefined ? undefined : string(params.message, "message"));
      return { id, state: "running" };
    }
    case "cost": return costData(host);
    default: throw new RpcError("unsupported_method", `Unsupported subagent RPC method: ${method}`);
  }
}

/** Registers the RPC bridge; returns a function that announces readiness. */
export function registerRpc(pi: ExtensionAPI, host: () => CompatHost | undefined): () => void {
  if (typeof pi.events?.on !== "function") return () => {};
  pi.events.on(RPC_REQUEST, async raw => {
    const request = record(raw);
    const requestId = typeof request?.requestId === "string" && request.requestId.trim() && !/[\r\n]/.test(request.requestId) ? request.requestId : "unknown";
    const method = typeof request?.method === "string" ? request.method : undefined;
    try {
      if (request?.version !== 1) throw new RpcError("unsupported_version", `Unsupported subagent RPC version: ${String(request?.version)}`);
      if (!method || !(METHODS as readonly string[]).includes(method)) throw new RpcError("unsupported_method", `Unsupported subagent RPC method: ${String(method)}`);
      const owner = host();
      if (!owner) throw new RpcError("no_active_session", "No active session for subagent RPC");
      const data = await handle(owner, method, record(request.params) ?? {});
      pi.events.emit(RPC_REPLY + requestId, { version: 1, requestId, method, success: true, data });
    } catch (error) {
      pi.events.emit(RPC_REPLY + requestId, { version: 1, requestId, ...(method ? { method } : {}), success: false,
        error: { code: error instanceof RpcError ? error.code : "execution_failed", message: errorText(error) } });
    }
  });
  return () => { const owner = host(); if (owner) pi.events.emit(RPC_READY, ping(owner)); };
}

/**
 * Structured delegation: one foreground leaf per request, identified by (ownerRunId, nodeId).
 * Text results are the child's report; structured results are its JSON reply, checked against the schema.
 */
export function registerDelegation(pi: ExtensionAPI, host: () => CompatHost | undefined): void {
  const active = new Map<string, { requestId: string; runId?: string; cancelled?: boolean }>();
  if (typeof pi.events?.on !== "function") return;
  pi.events.on(DELEGATION.cancel, raw => {
    const cancel = record(raw);
    const entry = active.get(`${cancel?.ownerRunId}\0${cancel?.nodeId}`);
    if (!entry || entry.requestId !== cancel?.requestId) return;
    entry.cancelled = true;
    if (entry.runId) void host()?.stop(entry.runId, false).catch(() => {});
  });
  pi.events.on(DELEGATION.request, async raw => {
    const request = record(raw);
    if (!request || typeof request.requestId !== "string") return;
    const identity = { requestId: request.requestId, ownerRunId: request.ownerRunId, nodeId: request.nodeId };
    const respond = (body: Record<string, unknown>) => pi.events.emit(DELEGATION.response, { ...identity, ...body });
    if (typeof request.ownerRunId !== "string" || typeof request.nodeId !== "string" || typeof request.agent !== "string"
      || typeof request.task !== "string" || !request.task.trim() || !record(request.result)) {
      respond({ status: "invalid_request", error: "requestId, ownerRunId, nodeId, agent, task and result are required" });
      return;
    }
    const key = `${request.ownerRunId}\0${request.nodeId}`;
    if (active.has(key)) { respond({ status: "duplicate_node", error: "This node already has an active attempt" }); return; }
    const owner = host();
    if (!owner) { respond({ status: "unavailable_context", error: "No active session" }); return; }
    const result = record(request.result)!;
    const structured = result.kind === "structured" ? record(result.schema) : undefined;
    if (result.kind === "structured" && !structured) { respond({ status: "invalid_request", error: "result.schema must be an object" }); return; }
    const entry: { requestId: string; runId?: string; cancelled?: boolean } = { requestId: request.requestId };
    active.set(key, entry);
    const started = Date.now();
    try {
      const task = structured
        ? `${request.task}\n\nReply with only one JSON value matching this JSON Schema, and nothing else:\n${JSON.stringify(structured)}`
        : request.task;
      entry.runId = await owner.spawn({ template: request.agent, task, ...(request.context === "fork" ? { context: "fork" as const } : {}),
        ...(typeof request.model === "string" ? { model: request.model } : {}),
        ...(typeof request.thinking === "string" ? { thinking: request.thinking as Task["thinking"] } : {}) }, true,
      typeof request.cwd === "string" ? request.cwd : undefined);
      pi.events.emit(DELEGATION.started, identity);
      if (entry.cancelled) await owner.stop(entry.runId, false);
      const run = await owner.settled(entry.runId);
      const usage = { ...{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, ...measuredUsage(run.usage), turns: run.turns ?? 0, toolCalls: run.toolUses ?? 0, durationMs: Date.now() - started };
      const base = { runId: run.id, agent: run.agent, model: run.model, thinking: run.thinking, usage };
      if (run.state !== "completed" || !run.reportPath) {
        respond({ ...base, status: run.state === "cancelled" ? "cancelled" : run.state === "interrupted" ? "interrupted" : run.watchdog?.startsWith("Run deadline") ? "timed_out" : "failed", error: run.error ?? run.watchdog ?? run.state });
        return;
      }
      const text = await owner.read(run.reportPath);
      if (!structured) { respond({ ...base, status: "completed", result: { kind: "text", text } }); return; }
      let value: unknown;
      try { value = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); }
      catch { respond({ ...base, status: "structured_output_failed", error: "The reply was not JSON" }); return; }
      if (!Check(structured, value)) { respond({ ...base, status: "structured_output_failed", error: "The reply did not match the schema" }); return; }
      respond({ ...base, status: "completed", result: { kind: "structured", value } });
    } catch (error) {
      respond({ status: "failed", error: errorText(error), ...(entry.runId ? { runId: entry.runId } : {}) });
    } finally { active.delete(key); }
  });
}

/** Agents other extensions register at runtime (pi-subagents' runtime-agent-register:v1 event). */
export function registerRuntimeAgents(pi: ExtensionAPI, agents: Map<string, Profile>): void {
  if (typeof pi.events?.on !== "function") return;
  pi.events.on(RUNTIME_AGENT_EVENT, raw => {
    const request = record(raw) as { version?: unknown; name?: unknown; definition?: unknown; result?: unknown } | undefined;
    if (!request || request.result !== undefined) return; // The first owner to answer wins.
    try {
      if (request.version !== 1) throw new Error(`Unsupported runtime agent version: ${String(request.version)}`);
      const name = typeof request.name === "string" ? request.name : "";
      if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error("Runtime agent names are lowercase letters, digits and hyphens");
      if (agents.has(name)) throw new Error(`Runtime agent '${name}' is already registered`);
      const definition = record(request.definition);
      if (typeof definition?.description !== "string" || typeof definition.systemPrompt !== "string") throw new Error("definition needs description and systemPrompt");
      const tools = Array.isArray(definition.tools) ? definition.tools.filter((tool): tool is string => typeof tool === "string") : undefined;
      const known = ["read", "grep", "find", "ls", "diff", "bash", "edit", "write", "subagent"];
      const profile: Profile = {
        name, description: definition.description.slice(0, 512), prompt: definition.systemPrompt.slice(0, 30000), source: "runtime",
        mode: tools?.some(tool => ["bash", "edit", "write"].includes(tool)) ? "edit" : "inspect",
        ...(tools ? { tools: tools.filter(tool => known.includes(tool)) } : {}),
        ...(typeof definition.model === "string" && definition.model !== "inherit" ? { model: definition.model } : {}),
      };
      agents.set(name, profile);
      request.result = { ok: true, registration: { dispose() { if (agents.get(name) === profile) agents.delete(name); } } };
    } catch (error) {
      request.result = { ok: false, error: error instanceof Error ? error : new Error(String(error)) };
    }
  });
}

/**
 * Session capability ceilings registered by other extensions (for example a plan mode) through
 * pi-subagents' global registry: allowed agent names and tools intersect across registrations.
 */
export function capabilityCeiling(sessionId: string): { allowedAgents?: string[]; allowedTools?: string[]; sources: string[] } | undefined {
  const store = (globalThis as Record<symbol, unknown>)[CEILING_KEY];
  const session = store instanceof Map ? store.get(sessionId) : undefined;
  if (!(session instanceof Map) || !session.size) return undefined;
  const ceilings = [...session.values()].map(entry => record(record(entry)?.ceiling) ?? {});
  const intersect = (field: "allowedAgents" | "allowedTools") => {
    const lists = ceilings.map(ceiling => ceiling[field]).filter(Array.isArray) as string[][];
    return lists.length ? lists[0]!.filter(name => lists.every(list => list.includes(name))) : undefined;
  };
  const allowedAgents = intersect("allowedAgents");
  const allowedTools = intersect("allowedTools");
  return { ...(allowedAgents ? { allowedAgents } : {}), ...(allowedTools ? { allowedTools } : {}),
    sources: [...session.values()].map(entry => String(record(entry)?.source ?? "unknown")) };
}

export function presentChainLegacy(chain: ChainRecord) {
  return { runId: chain.id, agent: chain.name, status: chain.state === "completed" ? "completed" : chain.state === "running" ? "running" : chain.state === "interrupted" ? "paused" : chain.state === "cancelled" ? "stopped" : "failed" };
}
