import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GATE_CONFIG, loadGateConfig, saveGateConfig } from "../src/config";
import automode, { toToolCall } from "../src/index";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-automode-index-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

function fakeHost() {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, any>();
  const shortcuts = new Map<string, any>();
  let confirmAnswer = true;
  const notices: string[] = [];
  const statuses: (string | undefined)[] = [];
  const pi: any = {
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => {};
    },
    events: { on() { return () => {}; }, emit() {} },
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    registerShortcut(key: string, options: any) {
      shortcuts.set(key, options);
    },
  };
  const ctx: any = {
    hasUI: true,
    mode: "tui",
    cwd: "/work/project",
    ui: {
      notify: (message: string) => notices.push(message),
      confirm: async () => confirmAnswer,
      setStatus: (key: string, value: string | undefined) => key === "permissions" && statuses.push(value),
    },
    sessionManager: { getSessionId: () => "session-1" },
    modelRegistry: { find: () => undefined },
  };
  return { pi, handlers, commands, shortcuts, notices, statuses, ctx, setConfirm: (value: boolean) => { confirmAnswer = value; } };
}

test("a disabled gate lets every call through", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: false });
  const { pi, handlers, ctx } = fakeHost();
  automode(pi);
  handlers.get("session_start")?.[0]?.({}, ctx);
  const result = await handlers.get("tool_call")?.[0]?.({ toolName: "bash", input: { command: "rm -rf /" } }, ctx);
  expect(result).toBeUndefined();
});

test("an allow rule passes and a deny rule blocks through the hook", async () => {
  saveGateConfig({
    ...DEFAULT_GATE_CONFIG,
    enabled: true,
    rules: [
      { kind: "allow", match: "command", pattern: "git status" },
      { kind: "deny", match: "command", pattern: "git push *" },
    ],
  });
  const { pi, handlers, ctx } = fakeHost();
  automode(pi);
  handlers.get("session_start")?.[0]?.({}, ctx);

  const allowed = await handlers.get("tool_call")?.[0]?.({ toolName: "bash", input: { command: "git status" } }, ctx);
  expect(allowed).toBeUndefined();

  const blocked = await handlers.get("tool_call")?.[0]?.({ toolName: "bash", input: { command: "git push origin main" } }, ctx);
  expect(blocked).toMatchObject({ block: true });
  expect(String(blocked.reason)).toContain("git push");
});

test("the command toggles the gate and publishes the badge", async () => {
  const { pi, handlers, commands, ctx, statuses, notices } = fakeHost();
  automode(pi);
  handlers.get("session_start")?.[0]?.({}, ctx);

  await commands.get("automode")?.handler("on", ctx);
  expect(statuses.at(-1)).toBe("Ask risky");
  await commands.get("automode")?.handler("allow-all", ctx);
  expect(statuses.at(-1)).toBe("Allow all (session)");
  await commands.get("automode")?.handler("off", ctx);
  expect(statuses.at(-1)).toBeUndefined();
  expect(notices.join(" ")).toContain("Automode");
});

test("shift+tab cycles strict, ask risky and allow all, confirming allow all", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
  const { pi, handlers, shortcuts, ctx, statuses, setConfirm } = fakeHost();
  automode(pi);
  handlers.get("session_start")?.[0]?.({}, ctx);
  const cycle = shortcuts.get("shift+tab");
  expect(cycle).toBeDefined();

  await cycle.handler(ctx);
  expect(statuses.at(-1)).toBe("Ask risky");
  expect(loadGateConfig().mode).toBe("ask-risk");

  setConfirm(false);
  await cycle.handler(ctx);
  expect(statuses.at(-1)).toBe("Ask risky");

  setConfirm(true);
  await cycle.handler(ctx);
  expect(statuses.at(-1)).toBe("Allow all (session)");
  expect(loadGateConfig().mode).toBe("ask-risk");

  await cycle.handler(ctx);
  expect(statuses.at(-1)).toBe("Strict");
  const blocked = await handlers.get("tool_call")?.[0]?.({ toolName: "bash", input: { command: "rm -rf build" } }, { ...ctx, hasUI: false });
  expect(blocked).toMatchObject({ block: true });
});

test("shift+tab turns a disabled gate on without changing its mode", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: false, mode: "strict" });
  const { pi, handlers, shortcuts, ctx, statuses } = fakeHost();
  automode(pi);
  handlers.get("session_start")?.[0]?.({}, ctx);
  await shortcuts.get("shift+tab").handler(ctx);
  expect(statuses.at(-1)).toBe("Strict");
  expect(loadGateConfig()).toMatchObject({ enabled: true, mode: "strict" });
});

test("a stored session-allow mode never survives a restart", () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, mode: "session-allow" });
  expect(loadGateConfig().mode).toBe("ask-risk");
});

test("search tools are gated by their path; write without a path asks", () => {
  expect(toToolCall("grep", { pattern: "x", path: "~/.ssh" })).toEqual({ tool: "grep", path: "~/.ssh" });
  expect(toToolCall("find", {})).toEqual({ tool: "find", path: "." });
  expect(toToolCall("write", {})).toEqual({ tool: "write", path: "" });
  expect(toToolCall("powershell", { command: "rm x" })).toEqual({ tool: "powershell", command: "rm x" });
});

test("shift+tab reaches allow all when Pi hands each shortcut a fresh context object", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "ask-risk" });
  const { pi, handlers, shortcuts, ctx, statuses } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  await shortcuts.get("shift+tab").handler({ ...ctx });
  expect(statuses.at(-1)).toBe("Allow all (session)");
});

test("an invalid config is never overwritten and allow-all is refused until it is fixed", async () => {
  const { writeFileSync, readFileSync, mkdirSync } = await import("node:fs");
  mkdirSync(join(dir, "pi-ano"), { recursive: true });
  const file = join(dir, "pi-ano", "automode.json");
  const broken = '{"enabled": true, "mode": "nope", "rules": [{"kind":"deny","match":"command","pattern":"rm -rf *"}]}';
  writeFileSync(file, broken);
  const { pi, handlers, shortcuts, commands, ctx, statuses } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  await shortcuts.get("shift+tab").handler(ctx);
  await commands.get("automode").handler("off", ctx);
  await commands.get("automode").handler("allow-all", ctx);
  expect(readFileSync(file, "utf8")).toBe(broken);
  expect(statuses.at(-1)).not.toBe("Allow all (session)");
});
