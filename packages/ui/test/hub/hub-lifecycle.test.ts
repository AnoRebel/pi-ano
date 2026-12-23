import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import settingsHub from "../../src/hub/index";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-hub-life-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
  colors: {},
};

function fakeHost(idle = true) {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, any>();
  const emitted: { name: string; payload: any }[] = [];
  const notices: string[] = [];
  const customCalls: any[] = [];
  const pi: any = {
    events: {
      on() {
        return () => {};
      },
      emit(name: string, payload: any) {
        emitted.push({ name, payload });
      },
    },
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => {};
    },
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    getCommands: () => [],
    getThinkingLevel: () => "medium",
  };
  const ctx: any = {
    mode: "tui",
    hasUI: true,
    cwd: dir,
    isIdle: () => idle,
    hasPendingMessages: () => false,
    isProjectTrusted: () => false,
    model: undefined,
    ui: {
      theme,
      notify: (message: string) => notices.push(message),
      getEditorText: () => "",
      setEditorText() {},
      custom(factory: any, options?: any) {
        customCalls.push(options);
        return new Promise((resolve) => {
          const tui = {
            terminal: { rows: 40, columns: 120 },
            requestRender() {},
            hasOverlay: () => false,
            getFocusedComponent: () => null,
          };
          factory(tui, theme, { matches: () => false, getKeys: () => [] }, resolve);
          queueMicrotask(() => resolve(undefined));
        });
      },
    },
    sessionManager: {
      getSessionId: () => "session-1",
      getLeafId: () => null,
      getBranch: () => [],
    },
  };
  return { pi, handlers, commands, emitted, notices, customCalls, ctx };
}

test("the hub refuses to open while the session is busy", async () => {
  const { pi, commands, notices, customCalls, ctx } = fakeHost(false);
  settingsHub(pi);
  await commands.get("settings-hub")?.handler("", ctx);
  expect(customCalls).toEqual([]);
  expect(notices.join(" ")).toContain("idle");
});

test("the hub opens through the dialog host and releases its lease", async () => {
  const { pi, commands, emitted, customCalls, ctx } = fakeHost(true);
  settingsHub(pi);
  await commands.get("settings-hub")?.handler("", ctx);

  expect(customCalls).toHaveLength(1);
  expect(customCalls[0]?.overlay).toBe(true);
  const leases = emitted.filter((entry) => entry.name === "local-permissions:ui-lease");
  expect(leases.some((entry) => entry.payload.active === true)).toBe(true);
  expect(leases.some((entry) => entry.payload.active === false)).toBe(true);
});

test("session boundaries reset hub ownership", () => {
  const { pi, handlers } = fakeHost(true);
  settingsHub(pi);
  expect(handlers.has("session_start")).toBe(true);
  expect(handlers.has("session_shutdown")).toBe(true);
  expect(() => handlers.get("session_start")?.[0]?.({}, {})).not.toThrow();
});

test("owners registered before the hub's session_start survive it; stale sessions are cleared", async () => {
  const { registerOwner } = await import("@anorebel/pi-ano-shared");
  const { pi, handlers, ctx } = fakeHost(true);
  const listeners = new Map<string, Function[]>();
  pi.events.on = (name: string, handler: Function) => {
    listeners.set(name, [...(listeners.get(name) ?? []), handler]);
    return () => {};
  };
  pi.events.emit = (name: string, payload: unknown) => listeners.get(name)?.forEach((handler) => handler(payload));
  settingsHub(pi);
  const owner = (id: string) => ({ id, title: id, tabs: ["ask"] as never, rows: () => [] });

  registerOwner(pi, "old-session", owner("stale"));
  // ask/automode/search load before settings and register in their own session_start.
  registerOwner(pi, "session-1", owner("ask"));
  for (const handler of handlers.get("session_start") ?? []) handler({}, ctx);

  expect(() => registerOwner(pi, "session-1", owner("ask"))).toThrow("already registered");
  expect(() => registerOwner(pi, "old-session", owner("stale"))).not.toThrow();
});
