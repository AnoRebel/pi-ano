import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { createOwnerRegistry, OWNER_REGISTER_EVENT } from "@anorebel/pi-ano-shared";
import { DEFAULT_UI_CONFIG, loadUiConfig, saveUiConfig } from "../src/config";
import ui from "../src/extension";
import { registerPanel } from "../src/panels/registry";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createUiOwner } from "../src/settings";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-ui-ext-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

function fakeHost() {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, any>();
  const listeners = new Map<string, Function[]>();
  const notices: string[] = [];
  const widgets: (string[] | undefined)[] = [];
  const statuses: (string | undefined)[] = [];
  const pi: any = {
    events: {
      on(name: string, handler: Function) {
        listeners.set(name, [...(listeners.get(name) ?? []), handler]);
        return () => {};
      },
      emit(name: string, payload: unknown) {
        for (const handler of listeners.get(name) ?? []) handler(payload);
      },
    },
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => {};
    },
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    getActiveTools: () => ["read", "bash"],
    getAllTools: () => [{ name: "read" }, { name: "bash" }, { name: "edit" }],
  };
  const ctx: any = {
    hasUI: true,
    mode: "tui",
    cwd: "/work/project",
    getContextUsage: () => ({ percent: 42 }),
    ui: {
      notify: (message: string) => notices.push(message),
      setWidget: (_key: string, content: string[] | undefined) => widgets.push(content),
      setStatus: (_key: string, value: string | undefined) => statuses.push(value),
    },
    sessionManager: { getSessionId: () => "session-1" },
  };
  const handler = (name: string) => {
    const found = handlers.get(name)?.[0];
    if (!found) throw new Error(`no ${name} handler registered`);
    return found;
  };
  const command = (name: string) => {
    const found = commands.get(name);
    if (!found) throw new Error(`no /${name} command registered`);
    return found;
  };
  return { pi, handlers, handler, commands, command, notices, widgets, statuses, ctx };
}

test("the owner reports side, width, mode, dialogs and palette", () => {
  const rows = createUiOwner(() => DEFAULT_UI_CONFIG).rows();
  expect(rows.map((row) => row.id)).toEqual(["ui:side", "ui:width", "ui:mode", "ui:layout", "ui:sidebarStyle", "ui:pane", "ui:dialogs", "ui:palette", "ui:appearance", "ui:themes", "ui:filesPanel", "ui:toolCards", "ui:imageTokens", "ui:compactFooter", "ui:imageShelf", "ui:imageHover", "ui:composer", "ui:composerSelection", "ui:textSelection", "ui:tokenRate", "ui:mcpActivity", "ui:thinkingFold", "ui:callouts", "ui:turnLog", "ui:filesModified", "ui:todoReminder", "ui:todoReminderTurns"]);
  expect(rows[0]?.value).toBe("right");
  expect(rows[0]?.kind).toBe("choice");
  expect(rows[7]?.value).toBe("catppuccin-mocha");
  expect(rows[4]?.value).toBe("slate");
});

test("/ui changes side, width, mode and palette and persists them", async () => {
  const { pi, command, ctx } = fakeHost();
  ui(pi);
  const run = (args: string) => command("ui").handler(args, ctx);

  await run("side left");
  await run("width 30");
  await run("mode wide");
  await run("palette tokyo-night");

  const stored = loadUiConfig();
  expect(stored).toMatchObject({ side: "left", width: 30, mode: "wide", palette: "tokyo-night" });
});

test("invalid values are refused and the stored config is untouched", async () => {
  saveUiConfig({ ...DEFAULT_UI_CONFIG, side: "right" });
  const { pi, command, notices, ctx } = fakeHost();
  ui(pi);
  await command("ui").handler("side top", ctx);
  await command("ui").handler("width 3", ctx);
  expect(loadUiConfig().side).toBe("right");
  expect(loadUiConfig().width).toBe(24);
  expect(notices.join(" ")).toContain("/ui");
});

test("session_start registers the UI settings owner", async () => {
  const { pi, handler, ctx } = fakeHost();
  const registry = createOwnerRegistry();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });
  ui(pi);
  await handler("session_start")({}, ctx);
  expect(registry.list("session-1").map((owner) => owner.id)).toEqual(["ui"]);
});

test("session_start mounts the panel widget and shutdown clears it", async () => {
  const { pi, handler, ctx, widgets, statuses } = fakeHost();
  ui(pi);
  await handler("session_start")({}, ctx);
  const panels = widgets[0] as any;
  expect(typeof panels).toBe("function");
  expect(panels({ terminal: { columns: 120, rows: 40 } }, {}).render(120).join("\n")).toContain("CONTEXT");
  expect(statuses.at(-1)).toBe("Ready");

  await handler("tool_execution_start")({}, ctx);
  expect(widgets.length).toBeGreaterThan(1);

  await handler("session_shutdown")({}, ctx);
  expect(widgets.at(-1)).toBeUndefined();
});

test("changing a UI row writes the config through the owner", () => {
  let written: any;
  const owner = createUiOwner(() => DEFAULT_UI_CONFIG, (next) => { written = next; });
  owner.set?.("ui:side", "left");
  expect(written).toMatchObject({ side: "left" });
  owner.set?.("ui:width", "30");
  expect(written).toMatchObject({ width: 30 });
});

test("a bad ui.json falls back to defaults, keeps the UI and notifies once", async () => {
  mkdirSync(join(dir, "pi-ano"), { recursive: true });
  writeFileSync(join(dir, "pi-ano", "ui.json"), JSON.stringify({ palette: "dracula" }));
  const { pi, handler, ctx, widgets, notices } = fakeHost();
  expect(() => ui(pi)).not.toThrow();
  await handler("session_start")({}, ctx);
  await handler("session_start")({}, ctx);
  expect(widgets.length).toBeGreaterThan(0);
  expect(notices.filter((notice) => notice.includes("ui config"))).toHaveLength(1);
});

test("two column starts in one tick mount a single lease", async () => {
  saveUiConfig({ ...DEFAULT_UI_CONFIG, pane: "column" });
  const { pi, handler, command, ctx } = fakeHost();
  let mounts = 0;
  ctx.ui.custom = () => { mounts++; return new Promise(() => {}); };
  ui(pi);
  await handler("session_start")({}, ctx);
  await command("ui").handler("side left", ctx);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(mounts).toBe(1);
  await handler("session_shutdown")({}, ctx);
});

test("the focused status line uses the terminal width, not a fixed 80 columns", async () => {
  const { pi, handler, ctx, statuses } = fakeHost();
  const original = Object.getOwnPropertyDescriptor(process.stdout, "columns");
  Object.defineProperty(process.stdout, "columns", { value: 10, configurable: true });
  try {
    ui(pi);
    await handler("session_start")({}, ctx);
    await handler("tool_execution_start")({ toolCallId: "a" }, ctx);
    expect(visibleWidth(statuses.at(-1) ?? "")).toBeLessThanOrEqual(10);
    expect(statuses.at(-1)).toContain("…");
  } finally {
    if (original) Object.defineProperty(process.stdout, "columns", original);
    else delete (process.stdout as any).columns;
    await handler("session_shutdown")({}, ctx);
  }
});

test("registered panels replace the empty todos, subagents and diagnostics renderers, in either load order", async () => {
  const { pi, handler, ctx, widgets } = fakeHost();
  ui(pi);
  // Registered before the UI's session_start: the registry listens from factory time.
  const todos = registerPanel(pi, "session-1", { id: "todos", title: "TODOS", summary: "3 open", render: () => ["○ write tests"] });
  await handler("session_start")({}, ctx);
  registerPanel(pi, "session-1", { id: "diagnostics", title: "DIAGNOSTICS", summary: "2 files", render: () => ["a.ts: 1 error"] });
  const render = () => (widgets[0] as any)({ terminal: { columns: 120, rows: 300 } }, {}).render(120).join("\n");
  const before = widgets.length;
  registerPanel(pi, "session-1", { id: "subagents", title: "SUBAGENTS", summary: "1 active", render: () => ["◐ reviewer"] }).changed();
  expect(widgets.length).toBeGreaterThan(before);
  const text = render();
  expect(text).toContain("3 open");
  expect(text).toContain("1 active");
  expect(text).toContain("DIAGNOSTICS");
  expect(text).toContain("2 files");
  todos.dispose();
  expect(render()).toContain("no todos");
});

test("without a diagnostics contribution the panel stays hidden", async () => {
  const { pi, handler, ctx, widgets } = fakeHost();
  ui(pi);
  await handler("session_start")({}, ctx);
  expect((widgets[0] as any)({ terminal: { columns: 120, rows: 300 } }, {}).render(120).join("\n")).not.toContain("DIAGNOSTICS");
});

test("list panels start expanded and /ui panel toggles one", async () => {
  const { pi, handler, command, ctx, widgets, notices } = fakeHost();
  ui(pi);
  registerPanel(pi, "session-1", { id: "todos", title: "TODOS", summary: "1 open", render: () => ["○ write tests"] });
  await handler("session_start")({}, ctx);
  const render = () => (widgets[0] as any)({ terminal: { columns: 120, rows: 300 } }, {}).render(120).join("\n");
  expect(render()).toContain("○ write tests");
  await command("ui").handler("panel todos", ctx);
  expect(render()).not.toContain("○ write tests");
  expect(render()).toContain("1 open");
  await command("ui").handler("panel todos", ctx);
  expect(render()).toContain("○ write tests");
  await command("ui").handler("panel nope", ctx);
  expect(notices.at(-1)).toContain("unknown panel nope");
});

test("Pi's working row carries the live activity, so there is one working indicator", () => {
  const { pi, handler, ctx } = fakeHost();
  const messages: (string | undefined)[] = [];
  ctx.ui.setWorkingMessage = (message?: string) => messages.push(message);
  ui(pi);
  handler("session_start")({}, ctx);
  handler("agent_start")({}, ctx);
  handler("tool_execution_start")({ toolCallId: "t1", toolName: "read" }, ctx);
  expect(messages.at(-1)).toBe("Running tools · 1 tool");
  handler("tool_execution_end")({ toolCallId: "t1" }, ctx);
  handler("agent_settled")({}, ctx);
  // back to Pi's default message once the agent is done
  expect(messages.at(-1)).toBeUndefined();
});

test("after thinking ends the working row goes back to the live activity, never Pi's plain default", () => {
  const { pi, handler, ctx } = fakeHost();
  const messages: (string | undefined)[] = [];
  ctx.ui.setWorkingMessage = (message?: string) => messages.push(message);
  ctx.ui.setHiddenThinkingLabel = () => {};
  ui(pi);
  handler("session_start")({}, ctx);
  handler("agent_start")({}, ctx);
  const assistant = { role: "assistant", content: [] };
  handler("message_start")({ message: assistant }, ctx);
  handler("message_update")({ message: assistant, assistantMessageEvent: { type: "thinking_start", contentIndex: 0 } }, ctx);
  expect(messages.at(-1)).toStartWith("Thinking");
  handler("message_update")({ message: assistant, assistantMessageEvent: { type: "thinking_end", contentIndex: 0 } }, ctx);
  expect(messages.at(-1)).toBe("Thinking");
  handler("message_update")({ message: assistant, assistantMessageEvent: { type: "text_start", contentIndex: 1 } }, ctx);
  expect(messages.at(-1)).toBe("Replying");
  handler("tool_execution_start")({ toolCallId: "t1", toolName: "read" }, ctx);
  expect(messages.at(-1)).toBe("Running tools · 1 tool");
  handler("tool_execution_end")({ toolCallId: "t1" }, ctx);
  handler("agent_settled")({}, ctx);
  expect(messages.at(-1)).toBeUndefined();
});

test("the sidebar takes clicks, the focus shortcut and /ui focus, and shows the key hint", async () => {
  const { pi, handler, command, ctx, widgets, notices } = fakeHost();
  const shortcuts = new Map<string, any>();
  pi.registerShortcut = (key: string, options: any) => shortcuts.set(key, options);
  let listener: ((data: string) => unknown) | undefined;
  ctx.ui.onTerminalInput = (next: typeof listener) => {
    listener = next;
    return () => {
      if (listener === next) listener = undefined;
    };
  };
  ui(pi);
  expect(shortcuts.has("ctrl+alt+f")).toBe(true);
  registerPanel(pi, "session-1", { id: "todos", title: "TODOS", summary: "1 open", render: () => ["○ write tests"] });
  await handler("session_start")({}, ctx);
  const widget = () => (widgets[0] as any)({ terminal: { columns: 120, rows: 300 } }, {});
  const lines = (): string[] => widget().render(120).map((line: string) => stripVTControlCharacters(line));
  expect(lines().join("\n")).toContain("ctrl+alt+f ");

  // click the TODOS header: it collapses, and /ui panel still agrees
  const row = lines().findIndex((line) => line.includes("TODOS"));
  const press = { type: "press", button: "left", x: 3, y: row, screenX: 3, screenY: row, width: 120, height: 300, shift: false, alt: false, ctrl: false };
  expect(widget().handleMouse(press)).toEqual({ handled: true, render: true });
  expect(lines().join("\n")).not.toContain("○ write tests");
  await command("ui").handler("panel todos", ctx);
  expect(lines().join("\n")).toContain("○ write tests");

  shortcuts.get("ctrl+alt+f").handler(ctx);
  expect(listener).toBeDefined();
  expect(lines()[0]).toStartWith("│›▸ ACTIVITY");
  expect(lines().join("\n")).toContain("↑↓ Enter i x Esc");
  await command("ui").handler("focus", ctx);
  expect(listener).toBeUndefined();
  expect(lines()[0]).toStartWith("│ ▸ ACTIVITY");

  await command("ui").handler("", ctx);
  expect(notices.at(-1)).toContain("ctrl+alt+f");
  await handler("session_shutdown")({}, ctx);
});
