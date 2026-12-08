import test from "node:test";
import assert from "node:assert/strict";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { capabilityCeiling, DELEGATION, registerDelegation, registerRpc, registerRuntimeAgents, RPC_READY, RPC_REPLY, RPC_REQUEST, RUNTIME_AGENT_EVENT, type CompatHost } from "../src/compat.ts";
import type { Profile, RunRecord, Task } from "../src/types.ts";
import { until } from "./helpers.ts";

function bus() {
  const handlers = new Map<string, ((data: unknown) => unknown)[]>();
  const emitted: { name: string; data: unknown }[] = [];
  const events = {
    on(name: string, handler: (data: unknown) => unknown) { handlers.set(name, [...handlers.get(name) ?? [], handler]); return () => {}; },
    emit(name: string, data: unknown) { emitted.push({ name, data }); for (const handler of handlers.get(name) ?? []) void handler(data); },
  };
  return { pi: { events } as unknown as ExtensionAPI, emitted, events };
}
const run = (id: string, extra: Partial<RunRecord> = {}): RunRecord => ({
  id, owner: "s", agent: "scout", mode: "inspect", task: "Map the code", cwd: "/r", workspace: "/r", model: "p/m", thinking: "off",
  state: "running", startedAt: new Date(1000).toISOString(), elapsedMs: 0, metadataPath: "/m", usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0.01 }, ...extra,
});
function fakeHost(runs: RunRecord[]) {
  const calls: unknown[][] = [];
  const reports = new Map<string, string>();
  const host: CompatHost = {
    sessionId: () => "s", cwd: () => "/r", runs: () => runs, chains: () => [],
    status: id => { const found = runs.find(item => item.id === id); if (!found) throw new Error("Unknown run ID"); return found; },
    async spawn(task: Task, quiet: boolean, cwd?: string) { calls.push(["spawn", task, quiet, cwd]); const id = `new-${runs.length}`; runs.push(run(id, { agent: task.template ?? "x", task: task.task })); return id; },
    async workflow(name) { calls.push(["workflow", name]); return { id: "chain-1", name, state: "running", step: 1, steps: 2, runs: [], startedAt: "t" }; },
    async steer(id, message, followUp) { calls.push(["steer", id, message, followUp]); },
    async stop(id, interrupt) { calls.push(["stop", id, interrupt]); },
    async resume(id, message) { calls.push(["resume", id, message]); },
    async settled(id) { const found = runs.find(item => item.id === id)!; return { ...found, state: "completed", reportPath: `/reports/${id}` }; },
    async read(file) { return reports.get(file) ?? "plain text report"; },
    parentUsage: () => undefined,
  };
  return { host, calls, reports };
}
async function rpc(b: ReturnType<typeof bus>, method: string, params?: unknown, version = 1) {
  const requestId = `req-${Math.random()}`;
  b.events.emit(RPC_REQUEST, { version, requestId, method, ...(params ? { params } : {}) });
  await until(() => b.emitted.some(item => item.name === RPC_REPLY + requestId));
  return b.emitted.find(item => item.name === RPC_REPLY + requestId)!.data as { success: boolean; data?: Record<string, unknown>; error?: { code: string; message: string } };
}

test("subagents:rpc:v1 answers ping, status, spawn, steer, stop, resume and cost like pi-subagents", async () => {
  const b = bus();
  const f = fakeHost([run("run-a"), run("run-b", { state: "completed", endedAt: new Date(2000).toISOString() })]);
  const ready = registerRpc(b.pi, () => f.host);
  ready();
  assert.equal((b.emitted.find(item => item.name === RPC_READY)!.data as { version: number }).version, 1);
  const ping = await rpc(b, "ping");
  assert.deepEqual((ping.data as { methods: string[] }).methods, ["ping", "status", "manage", "spawn", "steer", "interrupt", "stop", "resume", "cost"]);
  const status = (await rpc(b, "status")).data as { fleet: { entries: { key: string; tokens: { total: number } }[]; totalActive: number }; asyncSnapshot: { runs: { id: string; state: string }[] } };
  assert.equal(status.fleet.totalActive, 1);
  assert.deepEqual(status.fleet.entries.map(entry => [entry.key, entry.tokens.total]), [["run-a", 15]]);
  assert.deepEqual(status.asyncSnapshot.runs.map(item => item.state), ["running", "complete"], "pi-subagents state names, which the SUBAGENTS panel reads");
  const spawned = await rpc(b, "spawn", { agent: "scout", task: "Find the API", cwd: "/elsewhere" });
  assert.equal(spawned.data!.runId, "new-2");
  assert.deepEqual(f.calls.at(-1), ["spawn", { template: "scout", task: "Find the API" }, false, "/elsewhere"]);
  assert.equal((await rpc(b, "spawn", { workflow: "review", task: "auth" })).data!.runId, "chain-1");
  assert.equal((await rpc(b, "spawn", { script: "x" })).error!.code, "unsupported");
  await rpc(b, "steer", { id: "run-a", message: "focus", mode: "follow_up" });
  assert.deepEqual(f.calls.at(-1), ["steer", "run-a", "focus", true]);
  await rpc(b, "interrupt", { runId: "run-a" });
  assert.deepEqual(f.calls.at(-1), ["stop", "run-a", true]);
  await rpc(b, "resume", { id: "run-a", message: "go on" });
  assert.deepEqual(f.calls.at(-1), ["resume", "run-a", "go on"]);
  const cost = (await rpc(b, "cost")).data as { childTotal: { cost: number }; children: unknown[] };
  assert.equal(cost.children.length, 3);
  assert(cost.childTotal.cost > 0.019);
  assert.equal((await rpc(b, "manage", { action: "list" })).error!.code, "unsupported", "only schedule.* actions");
  assert.equal((await rpc(b, "manage", { action: "schedule.list" })).error!.code, "unsupported", "a host without schedules");
  const managed: unknown[] = [];
  f.host.manage = (action, id) => { managed.push([action, id]); return { ok: true }; };
  assert.deepEqual(((await rpc(b, "ping")).data as { capabilities: { managementActions: string[] } }).capabilities.managementActions.length, 7);
  assert.deepEqual((await rpc(b, "manage", { action: "schedule.pause", id: "s-1" })).data, { ok: true });
  assert.equal((await rpc(b, "manage", { action: "schedule.run" })).error!.code, "invalid_params", "all but list need an id");
  assert.deepEqual(managed, [["schedule.pause", "s-1"]]);
  assert.equal((await rpc(b, "status", undefined, 2)).error!.code, "unsupported_version");
  assert.equal((await rpc(b, "explode")).error!.code, "unsupported_method");
  assert.equal((await rpc(b, "steer", { id: "run-a" })).error!.code, "invalid_params");
  const none = bus();
  registerRpc(none.pi, () => undefined);
  assert.equal((await rpc(none, "status")).error!.code, "no_active_session");
});

test("structured delegation: text and schema-checked JSON results, duplicate nodes, invalid requests, forked context passed on", async () => {
  const b = bus();
  const f = fakeHost([]);
  registerDelegation(b.pi, () => f.host);
  const ask = async (request: Record<string, unknown>) => {
    const requestId = `d-${Math.random()}`;
    b.events.emit(DELEGATION.request, { requestId, ownerRunId: "o", nodeId: String(request.nodeId ?? requestId), agent: "scout", task: "Map", result: { kind: "text" }, ...request });
    await until(() => b.emitted.some(item => item.name === DELEGATION.response && (item.data as { requestId: string }).requestId === requestId));
    return b.emitted.find(item => item.name === DELEGATION.response && (item.data as { requestId: string }).requestId === requestId)!.data as Record<string, unknown>;
  };
  const text = await ask({});
  assert.equal(text.status, "completed");
  assert.deepEqual(text.result, { kind: "text", text: "plain text report" });
  assert(b.emitted.some(item => item.name === DELEGATION.started));
  const schema = { type: "object", properties: { files: { type: "array", items: { type: "string" } } }, required: ["files"] };
  f.reports.set("/reports/new-1", "```json\n{\"files\":[\"a.ts\"]}\n```");
  const structured = await ask({ result: { kind: "structured", schema } });
  assert.deepEqual(structured.result, { kind: "structured", value: { files: ["a.ts"] } });
  f.reports.set("/reports/new-2", "{\"files\": 3}");
  assert.equal((await ask({ result: { kind: "structured", schema } })).status, "structured_output_failed");
  assert.equal((await ask({ task: "" })).status, "invalid_request");
  await ask({ context: "fork" });
  assert.equal((f.calls.at(-1) as [string, { context?: string }])[1].context, "fork", "the forked conversation is passed to the child");
  // A second request for a node still running is refused.
  let release!: () => void;
  f.host.settled = id => new Promise(resolve => { release = () => resolve({ ...run(id), state: "completed", reportPath: `/reports/${id}` }); });
  const first = ask({ nodeId: "same" });
  await until(() => typeof release === "function");
  assert.equal((await ask({ nodeId: "same" })).status, "duplicate_node");
  release();
  assert.equal((await first).status, "completed");
});

test("runtime agents registered by other extensions join the agent list once and can be disposed", () => {
  const b = bus();
  const agents = new Map<string, Profile>();
  registerRuntimeAgents(b.pi, agents);
  const request: { version: number; name: string; definition: unknown; result?: { ok: boolean; registration?: { dispose(): void }; error?: Error } } =
    { version: 1, name: "plan-critic", definition: { description: "Critiques plans", systemPrompt: "Critique.", tools: ["read", "bash", "web_fetch"] } };
  b.events.emit(RUNTIME_AGENT_EVENT, request);
  assert.equal(request.result!.ok, true);
  assert.equal(agents.get("plan-critic")!.mode, "edit", "a shell tool makes it an edit agent");
  assert.deepEqual(agents.get("plan-critic")!.tools, ["read", "bash"], "tools this package cannot give a sub-agent are dropped");
  const again = { ...request, result: undefined };
  b.events.emit(RUNTIME_AGENT_EVENT, again);
  assert.match(again.result!.error!.message, /already registered/);
  request.result!.registration!.dispose();
  assert(!agents.has("plan-critic"));
  const bad = { version: 1, name: "Bad", definition: {} } as typeof request;
  b.events.emit(RUNTIME_AGENT_EVENT, bad);
  assert.equal(bad.result!.ok, false);
});

test("capability ceilings from pi-subagents' global registry intersect per session", () => {
  const key = Symbol.for("pi-subagents.capability-ceiling.v1");
  const global = globalThis as Record<symbol, unknown>;
  const before = global[key];
  try {
    global[key] = new Map([["s", new Map([
      [Symbol("a"), { source: "plan-mode", ceiling: { allowedAgents: ["scout", "planner"], allowedTools: ["read", "grep", "find"], denyExtensions: true } }],
      [Symbol("b"), { source: "review-gate", ceiling: { allowedAgents: ["scout"], denyExtensions: false } }],
    ])]]);
    assert.deepEqual(capabilityCeiling("s"), { allowedAgents: ["scout"], allowedTools: ["read", "grep", "find"], sources: ["plan-mode", "review-gate"] });
    assert.equal(capabilityCeiling("other"), undefined);
  } finally { global[key] = before; }
});
