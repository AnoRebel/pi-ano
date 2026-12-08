import { expect, test } from "bun:test";
import { createPanelRegistry, PANEL_REGISTER_EVENT, registerPanel } from "@anorebel/pi-ano-ui";
import todoPanel, { createTodoPanel, readTodos } from "../src/todo";
import workersPanel, { createWorkersPanel, PIANO_RUNS_EVENT, PIANO_RUNS_REQUEST, RPC_REPLY_PREFIX, RPC_REQUEST, SUBAGENT_EVENTS } from "../src/workers";
import lensPanel, { createLensPanel, LENS_DIAGNOSTICS_EVENT } from "../src/lens";

/** A Pi stand-in with an event bus that owns a panel registry, as the UI does. */
function fakePi(tools: string[] = []) {
  const handlers = new Map<string, Function[]>();
  const listeners = new Map<string, Function[]>();
  let changes = 0;
  const registry = createPanelRegistry(() => {
    changes += 1;
  });
  const events = {
    on(name: string, handler: Function) {
      listeners.set(name, [...(listeners.get(name) ?? []), handler]);
      return () => listeners.set(name, (listeners.get(name) ?? []).filter((entry) => entry !== handler));
    },
    emit(name: string, payload: unknown) {
      for (const handler of listeners.get(name) ?? []) handler(payload);
    },
  };
  events.on(PANEL_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });
  const pi: any = {
    events,
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    getAllTools: () => tools.map((name) => ({ name })),
  };
  let branch: unknown[] = [];
  const ctx: any = { cwd: "/work", sessionManager: { getSessionId: () => "s", getBranch: () => branch } };
  const fire = async (name: string, event: unknown = {}) => {
    for (const handler of handlers.get(name) ?? []) await handler(event, ctx);
  };
  return {
    pi,
    ctx,
    fire,
    registry,
    changes: () => changes,
    setBranch: (next: unknown[]) => {
      branch = next;
    },
    panel: (id: string) => registry.get("s", id),
  };
}

const todoState = (tasks: unknown[]) => ({ type: "custom", customType: "rpiv-todo-state", data: { tasks, nextId: tasks.length + 1 } });
const todoResult = (tasks: unknown[]) => ({
  type: "message",
  message: { role: "toolResult", toolName: "todo", details: { tasks, nextId: tasks.length + 1 } },
});

test("the registry keeps one panel per id per session and reports changes", () => {
  const seen: string[] = [];
  const registry = createPanelRegistry((sessionId) => seen.push(sessionId));
  const panel = { id: "todos", title: "TODOS", render: () => ["x"] };
  const first = registry.register({ version: 1, sessionId: "s", panel });
  expect(first.ok).toBe(true);
  expect(registry.register({ version: 1, sessionId: "s", panel }).ok).toBe(false);
  expect(registry.list("s")).toHaveLength(1);
  if (first.ok) {
    first.changed();
    first.dispose();
    first.changed();
  }
  expect(registry.list("s")).toEqual([]);
  expect(seen).toEqual(["s", "s", "s"]);
});

test("registration round-trips through the event bus", () => {
  const { pi, registry } = fakePi();
  const registration = registerPanel(pi, "s", { id: "tools", title: "TOOLS", render: () => [] });
  expect(registry.list("s").map((panel) => panel.id)).toEqual(["tools"]);
  registration.dispose();
  expect(registry.list("s")).toEqual([]);
});

test("todos replay rpiv-todo's latest snapshot; state entries win over tool results", () => {
  const working = { id: 1, subject: "working", status: "in_progress" };
  expect(readTodos([todoResult([working])])).toEqual([{ text: "working", status: "in_progress" }]);
  expect(
    readTodos([
      todoState([{ id: 1, subject: "from entry", status: "pending" }]),
      todoResult([{ id: 1, subject: "from result", status: "pending" }]),
    ]),
  ).toEqual([{ text: "from entry", status: "pending" }]);
  expect(readTodos([todoState([{ id: 1, subject: "gone", status: "deleted" }])])).toEqual([]);
  expect(readTodos([todoState([{ id: "bad" }])])).toEqual([]);
});

test("the todo adapter summarizes open items and states unavailability", () => {
  const panel = createTodoPanel({ snapshot: () => ({ items: [{ text: "done", status: "completed" }, { text: "working", status: "in_progress" }] }) });
  expect(panel.id).toBe("todos");
  expect(panel.summary).toBe("1 open");
  expect(panel.render(40).join("\n")).toContain("working");
  expect(createTodoPanel({ snapshot: () => ({ items: [], available: false, reason: "rpiv-todo not loaded" }) }).render(40)).toEqual(["rpiv-todo not loaded"]);
});

test("the todo extension binds to the session branch and refreshes on todo calls", async () => {
  const host = fakePi(["todo"]);
  todoPanel(host.pi);
  host.setBranch([todoState([{ id: 1, subject: "write tests", status: "pending" }])]);
  await host.fire("session_start");
  expect(host.panel("todos")?.render(40)).toEqual(["○ write tests"]);

  const before = host.changes();
  host.setBranch([todoState([{ id: 1, subject: "write tests", status: "completed" }])]);
  await host.fire("tool_execution_end", { toolName: "bash" });
  expect(host.changes()).toBe(before);
  await host.fire("tool_execution_end", { toolName: "todo" });
  expect(host.changes()).toBe(before + 1);
  expect(host.panel("todos")?.summary).toBe("0 open");

  await host.fire("session_shutdown");
  expect(host.panel("todos")).toBeUndefined();
});

test("without rpiv-todo the todo panel says so", async () => {
  const host = fakePi([]);
  todoPanel(host.pi);
  await host.fire("session_start");
  expect(host.panel("todos")?.render(40)).toEqual(["rpiv-todo not loaded"]);
});

test("the workers adapter reports active runs", () => {
  const panel = createWorkersPanel({ snapshot: () => ({ runs: [{ name: "reviewer", state: "running", elapsed: "1m12s" }, { name: "x", state: "done" }] }) });
  expect(panel.id).toBe("subagents");
  expect(panel.summary).toBe("1 active");
  expect(panel.render(60)[0]).toContain("reviewer");
  for (const line of createWorkersPanel({ snapshot: () => ({ runs: [{ name: "a".repeat(200), state: "running" }] }) }).render(20)) {
    expect(line.length).toBeLessThanOrEqual(20);
  }
});

test("the workers extension reads pi-subagents status over its RPC and re-reads on change events", async () => {
  const host = fakePi(["subagent"]);
  let requests = 0;
  let reply: unknown = {
    fleet: { version: 1, entries: [{ agent: "reviewer", startedAt: Date.now() - 5_000 }], totalActive: 1 },
    asyncSnapshot: { runs: [{ label: "scout", state: "complete" }, { label: "live", state: "running" }] },
  };
  host.pi.events.on(RPC_REQUEST, (request: any) => {
    requests += 1;
    expect(request).toMatchObject({ version: 1, method: "status" });
    queueMicrotask(() => host.pi.events.emit(`${RPC_REPLY_PREFIX}${request.requestId}`, { version: 1, requestId: request.requestId, success: true, data: reply }));
  });
  workersPanel(host.pi);
  await host.fire("session_start");
  await Bun.sleep(1);
  const lines = host.panel("subagents")?.render(60) ?? [];
  expect(host.panel("subagents")?.summary).toBe("1 active");
  expect(lines[0]).toContain("reviewer");
  expect(lines.join("\n")).toContain("scout");
  expect(lines.join("\n")).not.toContain("live");

  reply = { fleet: { version: 1, entries: [], totalActive: 0 }, asyncSnapshot: { runs: [] } };
  const changes = host.changes();
  host.pi.events.emit(SUBAGENT_EVENTS[0], { version: 1 });
  await Bun.sleep(1);
  expect(requests).toBe(2);
  expect(host.changes()).toBeGreaterThan(changes);
  expect(host.panel("subagents")?.summary).toBe("0 active");
});

test("without a subagent tool the subagents panel says so", async () => {
  const host = fakePi([]);
  workersPanel(host.pi);
  await host.fire("session_start");
  expect(host.panel("subagents")?.render(60)).toEqual(["no subagent tool loaded"]);
});

test("pi-ano-subagents pushes its runs: asked at session_start, no pi-subagents RPC afterwards", async () => {
  const host = fakePi(["subagent"]);
  let rpc = 0;
  host.pi.events.on(RPC_REQUEST, () => (rpc += 1));
  // stands in for @anorebel/pi-ano-subagents, which answers the request for its session
  host.pi.events.on(PIANO_RUNS_REQUEST, (request: any) =>
    host.pi.events.emit(PIANO_RUNS_EVENT, {
      version: 1,
      sessionId: request.sessionId,
      runs: [
        { id: "a", name: "reviewer", state: "running", startedAt: Date.now() - 3_000 },
        { id: "b", name: "worker", state: "completed", startedAt: Date.now() - 9_000, endedAt: Date.now() - 1_000 },
      ],
    }),
  );
  workersPanel(host.pi);
  await host.fire("session_start");
  expect(host.panel("subagents")?.summary).toBe("1 active");
  expect(host.panel("subagents")?.render(60).join("\n")).toContain("worker");
  host.pi.events.emit(PIANO_RUNS_EVENT, { version: 1, sessionId: "other", runs: [] });
  expect(host.panel("subagents")?.summary).toBe("1 active");
  host.pi.events.emit(PIANO_RUNS_EVENT, { version: 1, sessionId: "s", runs: [{ id: "a", name: "reviewer", state: "cancelled" }] });
  expect(host.panel("subagents")?.summary).toBe("0 active");
  host.pi.events.emit(PIANO_RUNS_EVENT, { version: 1, sessionId: "s", hint: "ctrl+alt+s fleet",
    runs: [{ id: "c", name: "Scout 1", state: "interrupted", cost: "$0.012" }] });
  const lines = host.panel("subagents")?.render(60) ?? [];
  expect(lines[0]).toContain("■ Scout 1");
  expect(lines[0]).toContain("$0.012");
  expect(lines.at(-1)).toBe("ctrl+alt+s fleet");
  await host.fire("tool_execution_end", { toolName: "subagent" });
  await Bun.sleep(1);
  expect(rpc).toBe(0);
});

test("the lens adapter reports diagnostics or why not", () => {
  expect(createLensPanel({ snapshot: () => ({ items: ["ask/queue.ts: 2 warnings"] }) }).render(60)).toEqual(["ask/queue.ts: 2 warnings"]);
  expect(createLensPanel({ snapshot: () => ({ items: [], available: false, reason: "pi-lens unavailable" }) }).render(60)).toEqual(["pi-lens unavailable"]);
  expect(createLensPanel({ snapshot: () => ({ items: [] }) }).render(60)).toEqual(["no diagnostics"]);
});

test("the lens extension follows pilens:diagnostics with per-file replace and seq ordering", async () => {
  const host = fakePi(["lens_diagnostics"]);
  lensPanel(host.pi);
  await host.fire("session_start");
  expect(host.panel("diagnostics")?.render(60)).toEqual(["no diagnostics"]);

  const diag = (severity: string) => ({ severity, message: "m", tool: "tsc" });
  host.pi.events.emit(LENS_DIAGNOSTICS_EVENT, { v: 1, seq: 2, cwd: "/work", files: [{ path: "/work/a.ts", diagnostics: [diag("error"), diag("warning")] }] });
  host.pi.events.emit(LENS_DIAGNOSTICS_EVENT, { v: 1, seq: 1, cwd: "/work", files: [{ path: "/work/a.ts", diagnostics: [] }] });
  expect(host.panel("diagnostics")?.render(60)).toEqual(["a.ts: 1 error, 1 warning"]);
  expect(host.panel("diagnostics")?.summary).toBe("1");

  host.pi.events.emit(LENS_DIAGNOSTICS_EVENT, { v: 1, seq: 3, cwd: "/work", files: [{ path: "/work/a.ts", diagnostics: [] }] });
  expect(host.panel("diagnostics")?.render(60)).toEqual(["no diagnostics"]);
});

test("without pi-lens the diagnostics panel stays out until pi-lens speaks", async () => {
  const host = fakePi([]);
  lensPanel(host.pi);
  await host.fire("session_start");
  expect(host.panel("diagnostics")).toBeUndefined();
  host.pi.events.emit(LENS_DIAGNOSTICS_EVENT, { v: 1, seq: 1, cwd: "/work", files: [{ path: "/work/b.ts", diagnostics: [{ severity: "error" }] }] });
  expect(host.panel("diagnostics")?.render(60)).toEqual(["b.ts: 1 error"]);
});
