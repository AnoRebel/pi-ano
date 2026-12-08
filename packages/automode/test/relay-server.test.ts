import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { forwardDecision, forwardQuestion, serve } from "../src/bridge";
import { registerChildCarrier } from "../src/relay-server";

test("the relay socket carries decisions and questions with the token", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-ano-relay-"));
  const route = { socket: join(dir, "p.sock"), token: "tkn" };
  const server = await serve(
    route,
    async () => ({ allow: true, note: "looks fine" }),
    async () => ({ content: [{ type: "text", text: "answered" }], details: { answers: [], cancelled: false } }),
  );
  try {
    expect(await forwardDecision(route, { tool: "bash", input: { command: "ls" }, cwd: "/tmp" })).toEqual({
      allow: true,
      note: "looks fine",
    });
    expect(await forwardQuestion(route, { tool: "ask_user_question", input: {}, cwd: "/tmp" })).toEqual({
      content: [{ type: "text", text: "answered" }],
      details: { answers: [], cancelled: false },
    });
    const wrong = { socket: route.socket, token: "wrong" };
    expect(await forwardDecision(wrong, { tool: "bash", input: {}, cwd: "/tmp" })).toEqual({ allow: false });
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("child carriers use pi-subagents' versioned global registry without importing it", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-ano-carrier-"));
  const child = join(dir, "child.ts");
  writeFileSync(child, "export default function () {}\n");
  const registration = registerChildCarrier({ sessionId: "s-1", extensions: [{ id: "automode-relay", path: child }], requireForAllRunners: true });
  const store = (globalThis as any)[Symbol.for("pi-subagents.required-child-extensions.v1")];
  expect(store.version).toBe(1);
  expect(store.bySession.get("s-1")).toEqual([{ id: "automode-relay", path: child, requireForAllRunners: true }]);
  expect(() => registerChildCarrier({ sessionId: "s-1", extensions: [{ id: "automode-relay", path: child }] })).toThrow(/already registered/);
  registration.dispose();
  expect(store.bySession.has("s-1")).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

import { existsSync } from "node:fs";
import { attachRelay } from "../src/relay-server";

const REGISTRY = Symbol.for("pi-subagents.required-child-extensions.v1");

function fakePi() {
  const handlers = new Map<string, Function[]>();
  const listeners = new Map<string, Function[]>();
  const tools: string[] = [];
  const pi: any = {
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    events: {
      on(name: string, handler: Function) {
        listeners.set(name, [...(listeners.get(name) ?? []), handler]);
        return () => {};
      },
      emit(name: string, data: unknown) {
        for (const handler of listeners.get(name) ?? []) handler(data);
      },
    },
    registerTool(tool: { name: string }) {
      tools.push(tool.name);
    },
  };
  const ctx = (sessionId: string, hasUI = true): any => ({ hasUI, cwd: "/tmp", ui: { notify() {}, setStatus() {} }, sessionManager: { getSessionId: () => sessionId } });
  const emit = async (name: string, c: unknown) => {
    for (const handler of [...(handlers.get(name) ?? [])]) await handler({}, c);
  };
  return { pi, tools, ctx, emit };
}

const decide = async () => ({ allow: true });
const ask = async () => ({ content: [], details: { answers: [], cancelled: false } });

test("an interactive root opens the socket and registers the child carrier on session_start", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-ano-root-"));
  const host = fakePi();
  const relay = attachRelay(host.pi, { agentDir: dir, decide, ask });
  await host.emit("session_start", host.ctx("root-1"));
  try {
    expect(relay.active()).toBe(true);
    expect(relay.child()).toBe(false);
    expect(existsSync(relay.route()!.socket)).toBe(true);
    const carrier = (globalThis as any)[REGISTRY].bySession.get("root-1");
    expect(carrier[0].path).toEndWith("child.ts");
    expect(await forwardDecision(relay.route()!, { tool: "bash", input: {}, cwd: "/tmp" })).toEqual({ allow: true });
  } finally {
    await host.emit("session_shutdown", host.ctx("root-1"));
    expect((globalThis as any)[REGISTRY].bySession.has("root-1")).toBe(false);
    expect(relay.active()).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a disabled relay starts later and stops again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-ano-late-"));
  let enabled = false;
  const host = fakePi();
  const relay = attachRelay(host.pi, { agentDir: dir, decide, ask, enabled: () => enabled });
  const ctx = host.ctx("root-2");
  await host.emit("session_start", ctx);
  expect(relay.active()).toBe(false);
  enabled = true;
  await relay.start(ctx);
  expect(relay.active()).toBe(true);
  await relay.stop();
  expect(relay.active()).toBe(false);
  expect((globalThis as any)[REGISTRY].bySession.has("root-2")).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

test("a non-interactive root registers no carrier", async () => {
  const host = fakePi();
  const relay = attachRelay(host.pi, { agentDir: "/tmp", decide, ask });
  await host.emit("session_start", host.ctx("headless", false));
  expect(relay.active()).toBe(false);
  expect((globalThis as any)[REGISTRY]?.bySession.has("headless") ?? false).toBe(false);
});

test("a child's gate finds the carrier's route whichever loads first", () => {
  const route = { socket: "/tmp/x.sock", token: "t" };
  for (const carrierFirst of [true, false]) {
    const host = fakePi();
    let gate;
    if (carrierFirst) {
      attachRelay(host.pi, { agentDir: "/tmp" }, route, "/tmp/child.ts");
      gate = attachRelay(host.pi, { agentDir: "/tmp", decide, ask });
    } else {
      gate = attachRelay(host.pi, { agentDir: "/tmp", decide, ask });
      attachRelay(host.pi, { agentDir: "/tmp" }, route, "/tmp/child.ts");
    }
    expect({ carrierFirst, child: gate.child(), route: gate.route() }).toEqual({ carrierFirst, child: true, route });
  }
});

test("a stop during start, or two starts at once, leave no live socket behind", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-ano-race-"));
  const host = fakePi();
  const relay = attachRelay(host.pi, { agentDir: dir, decide, ask });
  const ctx = host.ctx("race-1");
  const first = relay.start(ctx);
  const second = relay.start(ctx);
  await relay.stop();
  await Promise.all([first, second]);
  expect(relay.active()).toBe(false);
  expect((globalThis as any)[REGISTRY]?.bySession.has("race-1") ?? false).toBe(false);
  const { readdirSync } = await import("node:fs");
  expect(readdirSync(join(dir, "pi-ano", "relay"))).toEqual([]);
  await relay.start(ctx);
  expect(relay.active()).toBe(true);
  await relay.stop();
  rmSync(dir, { recursive: true, force: true });
});
