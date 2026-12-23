import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOwnerRegistry, OWNER_REGISTER_EVENT } from "@anorebel/pi-ano-shared";
import { sdk } from "../../../../tests/preload.ts";
import memoryExtension from "../../src/memory/index";
import { MemoryStore } from "../../src/memory/store";

let dir: string, project: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-memory-ext-"));
  process.env.PI_CODING_AGENT_DIR = join(dir, "agent");
  project = join(dir, "proj");
  mkdirSync(join(project, ".git"), { recursive: true });
});
afterEach(() => { delete process.env.PI_CODING_AGENT_DIR; delete process.env.PI_ANO_MEMORY_CHILD; });

const REPLY = '{"proposals":[{"kind":"procedure","tags":["test"],"text":"Run bun test from the repository root; package folders miss the preload."}]}';

function fixture() {
  const handlers = new Map<string, Function[]>(), commands = new Map<string, any>(), tools: string[] = [];
  const events = sdk.createEventBus();
  const registry = createOwnerRegistry();
  events.on(OWNER_REGISTER_EVENT, (request: any) => { request.result = registry.register(request); });
  const notices: string[] = [], calls: unknown[] = [];
  const pi: any = {
    events, on: (name: string, f: Function) => handlers.set(name, [...handlers.get(name) ?? [], f]),
    registerCommand: (name: string, value: any) => commands.set(name, value), registerTool: (t: any) => tools.push(t.name),
  };
  const ctx: any = {
    mode: "tui", hasUI: true, cwd: project, model: { id: "fake" },
    sessionManager: { getSessionId: () => "s1" },
    modelRegistry: { streamSimple: (_m: unknown, context: unknown) => { calls.push(context); return { result: async () => ({ stopReason: "stop", content: [{ type: "text", text: REPLY }] }) }; }, find: () => undefined },
    ui: { notify: (text: string) => notices.push(text) },
  };
  memoryExtension(pi);
  const emit = async (name: string, event: any = {}) => { let last; for (const f of handlers.get(name) ?? []) last = await f(event, ctx); return last; };
  const owner = () => registry.list("s1").find((o) => o.id === "memory")!;
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5)); };
  return { pi, ctx, emit, handlers, commands, tools, owner, notices, calls, settle, store: new MemoryStore() };
}

test("installed but off: nothing is captured, injected or consolidated", async () => {
  const f = fixture();
  await f.emit("session_start");
  await f.emit("input", { text: "please always use pnpm here", source: "interactive" });
  await f.emit("tool_execution_start", { toolCallId: "1", toolName: "read", args: { path: "a.ts" } });
  await f.emit("tool_execution_end", { toolCallId: "1", toolName: "read", isError: false });
  expect(await f.emit("before_agent_start", { messageType: "user", prompt: "hi", systemPrompt: "SYS" })).toBeUndefined();
  await f.emit("agent_settled", { aborted: false });
  await f.settle();
  expect(f.store.readBuffer()).toEqual([]);
  expect(f.calls).toEqual([]);
  expect(f.tools).toEqual([]);
  expect(f.commands.has("sleep")).toBe(true);
  expect(f.owner().rows().find((r) => r.id === "memory:enabled")!.value).toBe(false);
});

test("on: captures, consolidates after a run, injects a block that stays stable until memory changes", async () => {
  const f = fixture();
  await f.emit("session_start");
  await f.owner().set!("memory:enabled", true);
  await f.emit("input", { text: "please use bun for every script here", source: "interactive" });
  await f.emit("input", { text: "/sleep status", source: "interactive" });
  await f.emit("input", { text: "delegate brief from elsewhere", source: "extension" });
  await f.emit("tool_execution_start", { toolCallId: "1", toolName: "edit", args: { path: "src/a.ts" } });
  await f.emit("tool_execution_end", { toolCallId: "1", toolName: "edit", isError: false });
  await f.emit("tool_execution_start", { toolCallId: "2", toolName: "bash", args: { command: "make" } });
  await f.emit("tool_execution_end", { toolCallId: "2", toolName: "bash", isError: true });
  const texts = f.store.readBuffer().map((r) => `${r.source}:${r.text}`);
  expect(texts).toEqual(["user:please use bun for every script here", "agent:session touched src/a.ts via edit (ok)", "agent:session ran bash (failed)"]);

  await f.emit("agent_settled", { aborted: false });
  await f.settle();
  expect(f.calls).toHaveLength(1);
  expect(f.notices.at(-1)).toContain("1 new provisional");
  const [candidate] = f.store.read().candidates;
  expect(candidate!.project).toBe(project);

  const first = await f.emit("before_agent_start", { messageType: "user", prompt: "how do I run tests", systemPrompt: "SYS" });
  expect(first.systemPrompt.startsWith("SYS\n\n<memory")).toBe(true);
  expect(first.systemPrompt).toContain("Run bun test from the repository root");
  const second = await f.emit("before_agent_start", { messageType: "user", prompt: "something unrelated", systemPrompt: "SYS" });
  expect(second.systemPrompt).toBe(first.systemPrompt);
  expect(f.store.read().candidates[0]!.injected).toBe(1);

  await f.commands.get("sleep").handler(`promote ${candidate!.id}`, f.ctx);
  const third = await f.emit("before_agent_start", { messageType: "user", prompt: "x", systemPrompt: "SYS" });
  expect(third.systemPrompt).toContain("[approved");
  await f.owner().set!("memory:budget", 0);
  expect(await f.emit("before_agent_start", { messageType: "user", prompt: "x", systemPrompt: "SYS" })).toBeUndefined();
});

test("session end queues a pass for the next start; shutdown aborts a running pass", async () => {
  const f = fixture();
  await f.emit("session_start");
  await f.owner().set!("memory:triggers", ["end"]);
  await f.owner().set!("memory:enabled", true);
  for (const text of ["first durable note here", "second durable note here", "third durable note here"]) await f.emit("input", { text, source: "interactive" });
  await f.emit("agent_settled", { aborted: false });
  await f.settle();
  expect(f.calls).toHaveLength(0);
  await f.emit("session_shutdown", { reason: "quit" });
  expect(f.store.read().state.pending).toBe(true);
  await f.emit("session_start");
  await f.settle();
  expect(f.calls).toHaveLength(1);
  expect(f.store.read().state.pending).toBeUndefined();

  let release!: () => void;
  f.ctx.modelRegistry.streamSimple = () => ({ result: () => new Promise((resolve) => { release = () => resolve({ stopReason: "stop", content: [{ type: "text", text: REPLY }] }); }) });
  await f.emit("input", { text: "a fourth note arrives later on", source: "interactive" });
  await f.commands.get("sleep").handler("now", f.ctx);
  expect(f.notices.at(-1)).toContain("sleeping in the background");
  const before = f.notices.length;
  await f.settle();
  await f.emit("session_shutdown", { reason: "quit" });
  release();
  await f.settle();
  expect(f.notices.length).toBe(before);
});

test("a consolidation child of our own command engine loads nothing", () => {
  process.env.PI_ANO_MEMORY_CHILD = "1";
  const f = fixture();
  expect(f.handlers.size).toBe(0);
  expect(f.commands.size).toBe(0);
});

test("/sleep verbs answer in text; an invalid config makes the hub read-only and stays off", async () => {
  const f = fixture();
  await f.emit("session_start");
  await f.commands.get("sleep").handler("capture --kind warning the arm runner drops the cache every night", f.ctx);
  expect(f.store.readBuffer()[0]!.kind).toBe("warning");
  await f.commands.get("sleep").handler("status", f.ctx);
  expect(f.notices.at(-1)).toContain("memory off");
  await f.commands.get("sleep").handler("bogus", f.ctx);
  expect(f.notices.at(-1)).toContain("unknown /sleep subcommand");
  f.ctx.mode = "print"; f.ctx.hasUI = false;
  const out: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  (process.stdout as any).write = (s: string) => { out.push(s); return true; };
  try { await f.commands.get("sleep").handler("review", f.ctx); } finally { (process.stdout as any).write = write; }
  expect(out.join("")).toContain("No provisional candidates");

  mkdirSync(join(dir, "agent", "pi-ano"), { recursive: true });
  writeFileSync(join(dir, "agent", "pi-ano", "memory.json"), "{oops");
  const g = fixture();
  await g.emit("session_start");
  expect(g.notices.at(-1)).toContain("using defaults (off)");
  expect(g.owner().rows().find((r) => r.id === "memory:enabled")!.kind).toBe("readonly");
  await expect(Promise.resolve().then(() => g.owner().set!("memory:enabled", true))).rejects.toThrow(/invalid/);
});
