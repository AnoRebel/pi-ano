import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { SettingsOwner, SettingsRow, SettingsTab } from "@anorebel/pi-ano-shared";
import { buildHubRows } from "../../src/hub/providers";
import { createHubState } from "../../src/hub/state";
import { createSettingsHubView, rowDisplay } from "../../src/hub/view";
import { createModelsOwner, createToolsOwner } from "../../src/hub/owners/native";
import { createMcpOwner } from "../../src/hub/owners/mcp";
import { createJobsOwner } from "../../src/hub/owners/jobs";
import { modelChoices } from "../../src/hub/editors";
import { createUiOwner } from "../../src/settings";
import { DEFAULT_UI_CONFIG } from "../../src/config";
import { createAskOwner } from "../../../automode/src/ask/settings";
import { DEFAULT_ASK_CONFIG } from "../../../automode/src/ask/config";
import { createSearchOwner } from "../../../search/src/settings";
import { DEFAULT_SEARCH_CONFIG } from "../../../search/src/config";
import { createAutomodeOwner } from "../../../automode/src/settings";
import { DEFAULT_GATE_CONFIG } from "../../../automode/src/config";

let dir = "", cwd = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-row-kinds-"));
  cwd = mkdtempSync(join(tmpdir(), "pi-ano-row-kinds-cwd-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { docs: { command: "npx" }, "bad name; rm": { command: "x" } } }));
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

const models = [{ provider: "acme", id: "big" }, { provider: "acme", id: "small" }, { provider: "zeta", id: "z1" }];
function fakeBus() {
  const handlers = new Map<string, Function[]>();
  const events = {
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => handlers.set(name, (handlers.get(name) ?? []).filter((entry) => entry !== handler));
    },
    emit(name: string, payload: any) {
      for (const handler of handlers.get(name) ?? []) handler(payload);
    },
  };
  events.on("pi-background-tasks:host:request:v1", (req: any) => {
    const reply = (result: unknown) => events.emit("pi-background-tasks:host:response:v1", { request_id: req.request_id, ok: true, result });
    if (req.operation === "subscribe") return reply({ leaseId: "l", activationId: "a" });
    if (req.operation === "list") return reply({ counts: { running: 1 }, tasks: [{ task: { id: "t1", name: "dev", state: "running" } }, { task: { id: "t2", name: "done", state: "completed" } }] });
    return reply({});
  });
  return events;
}

/** Every owner the hub ships with or that a pi-ano package registers, wired to fakes. */
async function owners(): Promise<Record<string, SettingsOwner>> {
  let ui = { ...DEFAULT_UI_CONFIG }, ask = { ...DEFAULT_ASK_CONFIG }, search = { ...DEFAULT_SEARCH_CONFIG }, gate = { ...DEFAULT_GATE_CONFIG };
  const manager = { enabled: [] as string[] | undefined, getDefaultProvider: () => "acme", getDefaultModel: () => "big", setDefaultModelAndProvider() {}, getDefaultThinkingLevel: () => "low", setDefaultThinkingLevel() {},
    getEnabledModels() { return manager.enabled; }, setEnabledModels(list: string[] | undefined) { manager.enabled = list; }, async reload() {}, async flush() {}, drainErrors: () => [] };
  const pi: any = { getThinkingLevel: () => "medium", setThinkingLevel() {}, setModel: async () => true, getActiveTools: () => ["read"], getAllTools: () => [{ name: "read" }, { name: "bash" }], setActiveTools() {},
    getCommands: () => [{ name: "mcp" }, { name: "mcp-adapter" }, { name: "automode" }] };
  const ctx: any = { model: { provider: "acme", id: "big" }, modelRegistry: { getAvailable: () => models, find: (p: string, id: string) => models.find((m) => m.provider === p && m.id === id) },
    sessionManager: { getSessionId: () => "s" } };
  const jobs = createJobsOwner({ events: fakeBus() } as any, ctx);
  await jobs.start();
  return {
    appearance: createUiOwner(() => ui, (next) => (ui = next)),
    ask: createAskOwner(() => ask, (next) => (ask = next)),
    search: createSearchOwner(() => search, (next) => (search = next), {}),
    automode: createAutomodeOwner(() => gate, { broken: () => undefined, allowAll: () => false, apply: (change) => { gate = { ...gate, ...change } as never; } }),
    mcp: createMcpOwner(pi, cwd),
    jobs,
    models: createModelsOwner(pi, ctx, () => manager),
    tools: createToolsOwner(pi),
    helpers: { id: "helpers", title: "Helpers", tabs: ["helpers"], rows: () => [{ id: "helpers:recap", label: "Automatic recap", group: "Session opt-ins", scope: "Session", kind: "toggle", value: false, help: "" }], set() {} },
  };
}

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
function harness(tabs: SettingsTab[], rowsFor: (tab: SettingsTab) => SettingsRow[], reloadPending = () => false) {
  const initial = { general: { quietStartup: false, collapseChangelog: true } };
  const state = createHubState(initial, initial, tabs);
  const log = { changes: [] as [string, unknown][], actions: [] as [string, string | undefined][], notices: [] as string[] };
  const view = createSettingsHubView({ state, tabs, getViewport: () => ({ width: 120, height: 40 }), getTheme: () => theme,
    getRows: rowsFor, isSaving: () => false, requestRender() {}, canUndo: () => false, reloadPending,
    onChange: (row, value) => log.changes.push([row.id, value]), onAction: (action, command) => log.actions.push([action, command]),
    notify: (text) => log.notices.push(text), getModelChoices: () => modelChoices(models) });
  const render = () => view.render(120).map((line) => stripTerminalSequences(line)).join("\n");
  return { state, view, log, render };
}

test("Enter does something visible on every row of every tab; no editable-looking row is a no-op", async () => {
  const all = await owners();
  const tabs = ["general", ...Object.keys(all)] as SettingsTab[];
  const rowsFor = (tab: SettingsTab): SettingsRow[] =>
    tab === "general" ? buildHubRows({ tab, snapshot: { general: { quietStartup: false, collapseChangelog: true } }, commands: [{ name: "settings" }] }) : all[tab]!.rows();
  const { state, view, log, render } = harness(tabs, rowsFor);
  let checked = 0;
  for (const tab of tabs) {
    state.tab = tab;
    for (const row of rowsFor(tab)) {
      state.focus[tab] = row.id;
      render();
      const before = { changes: log.changes.length, actions: log.actions.length, notices: log.notices.length };
      view.handleInput("\r");
      const screen = render();
      const editor = screen.includes("Esc cancel");
      const changed = log.changes.length > before.changes || log.actions.length > before.actions;
      const noticed = log.notices.length > before.notices;
      if (row.unavailable) expect(log.notices.at(-1)).toContain(row.unavailable);
      else if (row.kind === "readonly") {
        // Dimmed with a tag, and Enter explains where to change it.
        expect(screen).toContain(`${row.label} (read-only)`);
        expect(log.notices.at(-1)).toContain(row.changeHint ?? row.help);
      } else expect(editor || changed, `${tab} ${row.id} (${row.kind}) did nothing on Enter`).toBe(true);
      expect(editor || changed || noticed).toBe(true);
      if (editor) {
        view.handleInput("\x1b");
        expect(render()).not.toContain("Esc cancel");
      }
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(50);
});

test("each row kind: toggle flips, choice and model pick, list saves order, text/number/secret validate, action runs, handoff hands off", async () => {
  const rows: SettingsRow[] = [
    { id: "t", label: "Toggle", group: "g", scope: "Owner", kind: "toggle", value: false, help: "" },
    { id: "c", label: "Choice", group: "g", scope: "Owner", kind: "choice", value: "a", choices: [{ label: "A", value: "a" }, { label: "B", value: "b" }], help: "" },
    { id: "m", label: "Model", group: "g", scope: "Owner", kind: "model", optional: true, value: "", help: "" },
    { id: "l", label: "List", group: "g", scope: "Owner", kind: "list", ordered: true, value: ["a"], choices: [{ label: "A", value: "a" }, { label: "B", value: "b" }], help: "" },
    { id: "x", label: "Text", group: "g", scope: "Owner", kind: "text", value: "hi", validate: (text) => (text.includes(" ") ? "no spaces" : undefined), help: "" },
    { id: "s", label: "Secret", group: "g", scope: "Private", kind: "secret", value: "not set", help: "" },
    { id: "a", label: "Action", group: "g", scope: "Owner", kind: "action", value: "go", help: "" },
    { id: "h", label: "Handoff", group: "g", scope: "Owner", kind: "handoff", value: "/mcp", command: "/mcp", help: "" },
  ];
  const { state, view, log, render } = harness(["search"], () => rows);
  state.tab = "search";
  const enter = (id: string, ...keys: string[]) => {
    state.focus.search = id;
    render();
    view.handleInput("\r");
    for (const key of keys) view.handleInput(key);
    return render();
  };
  enter("t");
  enter("c", "\x1b[B", "\r");
  // Model rows list Off first, then the host's models grouped by provider.
  const picker = enter("m");
  expect(picker).toContain("● Off (current)");
  expect(picker).toContain("acme");
  view.handleInput("z1");
  view.handleInput("\r");
  enter("l", "\x1b[B", " ", "\r");
  enter("x", " ", "\r");
  expect(render()).toContain("✗ no spaces");
  view.handleInput("\x7f");
  view.handleInput("!");
  view.handleInput("\r");
  const secret = enter("s", "k", "e", "y");
  expect(secret).not.toContain("key▏");
  view.handleInput("\r");
  enter("a");
  enter("h");
  expect(log.changes).toEqual([["t", true], ["c", "b"], ["m", "zeta/z1"], ["l", ["a", "b"]], ["x", "hi!"], ["s", "key"], ["a", "go"]]);
  expect(log.actions).toEqual([["handoff", "/mcp"]]);
});

test("the value column marks what Enter does", () => {
  const base = { group: "g", scope: "Owner" as const, help: "", label: "x", id: "x" };
  expect(rowDisplay({ ...base, kind: "toggle", value: true })).toBe("[x] On");
  expect(rowDisplay({ ...base, kind: "choice", value: "a", choices: [{ label: "Alpha", value: "a" }] })).toBe("Alpha ▾");
  expect(rowDisplay({ ...base, kind: "model", value: "" })).toBe("Off ▾");
  expect(rowDisplay({ ...base, kind: "list", ordered: true, value: ["a", "b"] })).toBe("a → b ›");
  expect(rowDisplay({ ...base, kind: "secret", value: "set (env)" })).toBe("set (env) ✎");
  expect(rowDisplay({ ...base, kind: "action", value: "go" })).toBe("▶ go");
  expect(rowDisplay({ ...base, kind: "handoff", value: "/mcp" })).toBe("/mcp ↗");
});

test("owner tabs say they apply immediately, offer Undo, and the editor replaces the list without moving the frame", async () => {
  const all = await owners();
  const { state, view, render } = harness(["search"], () => all.search!.rows());
  state.tab = "search";
  const before = render().split("\n");
  expect(before.join("\n")).toContain("Changes apply immediately");
  expect(before.join("\n")).toContain("[Undo]");
  state.focus.search = "search:providers";
  render();
  view.handleInput("\r");
  const after = render().split("\n");
  expect(after).toHaveLength(before.length);
  // Header, help and footer rows stay where they were; the key line describes the editor.
  expect(after[0]).toBe(before[0]);
  expect(after.at(-1)).toBe(before.at(-1));
  expect(after.join("\n")).toContain("Shift+↑↓ reorder");
  expect(after.join("\n")).toContain("[x] 1. brave");
});

test("MCP servers hand off to pi-mcp-adapter's own command; an unsafe name stays read-only", async () => {
  mkdirSync(join(cwd, ".pi"));
  const rows = (await owners()).mcp!.rows();
  expect(rows.find((row) => row.label === "docs")).toMatchObject({ kind: "handoff", command: "/mcp-adapter disable docs" });
  const unsafe = rows.find((row) => row.label.startsWith("bad name"))!;
  expect(unsafe.kind).toBe("readonly");
  expect(unsafe.changeHint).toContain("/mcp-adapter disable");
});

test("rows that need a reload are marked ↻, and once one changes the footer and Ctrl+R / Reload now reload Pi", () => {
  let pending = false;
  const rows = (): SettingsRow[] => [
    { id: "a", label: "Back up sessions", group: "G", scope: "User", kind: "toggle", value: true, help: "", reload: true },
    { id: "b", label: "Live", group: "G", scope: "User", kind: "toggle", value: true, help: "" },
  ];
  const { state, view, log, render } = harness(["sessions"], rows, () => pending);
  state.tab = "sessions";
  let screen = render();
  expect(screen).toContain("Back up sessions ↻"); expect(screen).not.toContain("Live ↻");
  expect(screen).not.toContain("Reload needed"); expect(screen).not.toContain("[Reload now]");
  view.handleInput("\x12"); expect(log.actions).toEqual([]);
  pending = true; view.invalidate?.(); screen = render();
  expect(screen).toContain("↻ Reload needed · Ctrl+R"); expect(screen).toContain("[Reload now]"); expect(screen).toContain("Ctrl+R reload");
  view.handleInput("\x12"); expect(log.actions).toEqual([["reload", undefined]]);
});

test("only rows whose change waits for a reload are marked ↻ (every other owner row applies live)", async () => {
  const flagged = Object.values(await owners()).flatMap((owner) => owner.rows().filter((row) => row.reload).map((row) => row.id));
  expect(flagged).toEqual(["ask:legacy"]);
});
