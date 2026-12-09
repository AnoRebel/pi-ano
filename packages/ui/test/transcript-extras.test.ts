import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { CALLOUT_LABELS, decorateCallouts, installCallouts, type CalloutPalette } from "../src/transcript/callouts";
import { stripVTControlCharacters } from "node:util";
import { findAssistantClass, formatLiveThinking, formatThought,HIDDEN_THINKING_LABEL, installThoughtRows, runTextAt, ThinkingDurations, ThinkingFold } from "../src/transcript/thinking";
import { formatDuration, installTurnSummary, TURN_ENTRY, TurnTracker, turnImpact, turnRows } from "../src/transcript/turn-summary";
import { DEFAULT_UI_CONFIG, parseUiConfig } from "../src/config";
import ui from "../src/extension";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-ui-extras-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const theme = { fg: (_role: string, text: string) => text };
const wrap = (name: string) => (text: string) => `<${name}>${text}</${name}>`;
const marked: CalloutPalette = { note: wrap("note"), tip: wrap("tip"), important: wrap("important"), warning: wrap("warning"), caution: wrap("caution") };

// ---------------------------------------------------------------- callouts

test("callouts draw a rail and title for each alert kind", () => {
  for (const kind of ["note", "tip", "important", "warning", "caution"] as const) {
    const out = decorateCallouts(`> [!${kind.toUpperCase()}]\n> body`, marked, 80);
    expect(out).toBe(`<${kind}>│</${kind}> <${kind}>**${CALLOUT_LABELS[kind]}**</${kind}>  \n<${kind}>│</${kind}> body`);
  }
});

test("ordinary quotes, unknown alerts and fenced code are left alone", () => {
  for (const input of ["> [!FOO]\n> keep", "> ordinary quote", "```\n> [!NOTE]\n> keep\n```", "plain text"]) {
    expect(decorateCallouts(input, marked, 80)).toBe(input);
  }
});

test("callout bodies wrap inside the rail", () => {
  const plain: CalloutPalette = { note: (t) => t, tip: (t) => t, important: (t) => t, warning: (t) => t, caution: (t) => t };
  const rows = decorateCallouts(`> [!NOTE]\n> ${"word ".repeat(30)}`, plain, 30).split("  \n");
  expect(rows.length).toBeGreaterThan(3);
  for (const row of rows) {
    expect(row.startsWith("│")).toBe(true);
    expect(visibleWidth(row)).toBeLessThanOrEqual(30);
  }
});

test("the callout transformer runs on assistant Markdown only and follows the toggle", () => {
  const registered: { fn: Function; options: any }[] = [];
  const pi: any = { registerMarkdownTransformer: (fn: Function, options: unknown) => registered.push({ fn, options }) };
  let enabled = true;
  expect(installCallouts(pi, () => enabled, () => theme)).toBe(true);
  expect(registered[0]!.options).toEqual({ messageTypes: ["assistant"] });
  const run = (text: string) => registered[0]!.fn(text, { messageType: "assistant", isStreaming: false, availableWidth: 60 });
  expect(run("> [!TIP]\n> try")).toContain("**Tip**");
  expect(run("> [!TIP]\n> try")).toBe(run("> [!TIP]\n> try"));
  enabled = false;
  expect(run("> [!TIP]\n> try")).toBe("> [!TIP]\n> try");
  expect(installCallouts({} as any, () => true, () => theme)).toBe(false);
});

// ---------------------------------------------------------------- thinking

function fakeThinkingUi() {
  const labels: (string | undefined)[] = [];
  const messages: (string | undefined)[] = [];
  return {
    labels,
    messages,
    ui: {
      setHiddenThinkingLabel: (label?: string) => labels.push(label),
      setWorkingMessage: (message?: string) => messages.push(message),
    },
  };
}

test("the fold labels folded runs once and restores Pi's label on detach", () => {
  const { ui: host, labels } = fakeThinkingUi();
  const fold = new ThinkingFold({ schedule: () => () => {} });
  fold.attach(host, true);
  fold.attach(host, true);
  expect(labels).toEqual([HIDDEN_THINKING_LABEL]);
  fold.attach(host, false);
  expect(labels).toEqual([HIDDEN_THINKING_LABEL, undefined]);
  fold.attach(host, true);
  fold.detach();
  expect(labels).toEqual([HIDDEN_THINKING_LABEL, undefined, HIDDEN_THINKING_LABEL, undefined]);
});

test("a streaming run is timed in the working row and the row is restored after it", () => {
  const { ui: host, messages } = fakeThinkingUi();
  let now = 0;
  let tick: (() => void) | undefined;
  const fold = new ThinkingFold({ now: () => now, schedule: (fn) => ((tick = fn), () => (tick = undefined)) });
  fold.attach(host, true);
  fold.observe({ type: "thinking_start", contentIndex: 0 });
  now = 2500;
  tick?.();
  fold.observe({ type: "thinking_end", contentIndex: 0 });
  expect(messages).toEqual(["Thinking", "Thinking · 2s", undefined]);
  expect(tick).toBeUndefined();
  // An adjacent block continues the run clock.
  fold.observe({ type: "thinking_start", contentIndex: 1 });
  expect(messages.at(-1)).toBe("Thinking · 2s");
  fold.observe({ type: "text_start", contentIndex: 2 });
  expect(messages.at(-1)).toBeUndefined();
  expect(formatLiveThinking(61_000)).toBe("Thinking · 61s");
});

test("a disabled fold or a host without the hooks does nothing", () => {
  const { ui: host, labels, messages } = fakeThinkingUi();
  const fold = new ThinkingFold({ schedule: () => () => {} });
  fold.attach(host, false);
  fold.observe({ type: "thinking_start", contentIndex: 0 });
  expect(labels).toEqual([]);
  expect(messages).toEqual([]);
  const bare = new ThinkingFold({ schedule: () => () => {} });
  bare.attach({}, true);
  expect(() => bare.observe({ type: "thinking_start", contentIndex: 0 })).not.toThrow();
});

test("a run's duration is kept by its text, once the clock ends, in a bounded store", () => {
  let now = 0;
  const fold = new ThinkingFold({ now: () => now, schedule: () => () => {} });
  fold.attach(fakeThinkingUi().ui, true);
  const message = { content: [{ type: "thinking", thinking: " plan " }, { type: "thinking", thinking: "more" }, { type: "text", text: "ok" }] };
  fold.observe({ type: "thinking_start", contentIndex: 0 }, message);
  now = 1500;
  fold.observe({ type: "thinking_end", contentIndex: 0 }, message);
  fold.observe({ type: "thinking_start", contentIndex: 1 }, message);
  now = 12_400;
  // OpenAI Chat Completions: the text starts before thinking_end
  fold.observe({ type: "text_start", contentIndex: 2 }, message);
  now = 20_000;
  fold.observe({ type: "thinking_end", contentIndex: 1 }, message);
  expect(fold.durations.get("plan\n\nmore")).toBe(12_400);
  expect(formatThought(12_400)).toBe("Thought for 12s");
  expect(formatThought(200)).toBe("Thought for 1s");
  expect(runTextAt(message.content, 1)).toBe("plan\n\nmore");
  const store = new ThinkingDurations(2);
  store.record("a", 1);
  store.record("b", 2);
  store.get("a");
  store.record("c", 3);
  expect([store.size, store.get("a"), store.get("c")]).toEqual([2, undefined, 3]);
});

// ---------------------------------------------------------------- per-run "Thought for 12s"

class FakeAssistant {
  lastMessage: { content: unknown[] } | undefined;
  hideThinkingBlock = true;
  isStreaming = false;
  hiddenThinkingLabel = HIDDEN_THINKING_LABEL;
  thinkingVisibilityOverrides = new Map<number, boolean>();
  constructor(content: unknown[]) { this.lastMessage = { content }; }
  updateContent() {}
  render(width: number): readonly string[] {
    return [`\x1b]133;A\x07`, ` \x1b[3m${HIDDEN_THINKING_LABEL}\x1b[23m`.padEnd(width + 9), "", " reply".padEnd(width)];
  }
}

test("folded runs timed this session read 'Thought for 12s' on Pi's component, and unhooking restores Pi", async () => {
  const { AssistantMessageComponent, initTheme } = await import("@earendil-works/pi-coding-agent");
  initTheme("dark", false);
  const original = AssistantMessageComponent.prototype.render;
  const content = [{ type: "thinking", thinking: "timed" }, { type: "text", text: "a" }, { type: "thinking", thinking: "restored" }, { type: "text", text: "b" }];
  const plain = new AssistantMessageComponent({ role: "assistant", content, stopReason: "stop" } as never, true, undefined, HIDDEN_THINKING_LABEL);
  const styled = plain.render(60)[1]!.trim();
  const fold = new ThinkingFold({ schedule: () => () => {} });
  fold.durations.record("timed", 12_400);
  fold.attach({ ...fakeThinkingUi().ui, assistantComponent: () => findAssistantClass({ children: [{ render() {} }, { children: [plain] }] }), theme: () => ({ italic: (t: string) => t, fg: () => styled }) }, true);
  const view = new AssistantMessageComponent({ role: "assistant", content, stopReason: "stop" } as never, true, undefined, HIDDEN_THINKING_LABEL);
  const rows = view.render(60);
  const text = rows.map((row) => stripVTControlCharacters(row).trim()).filter(Boolean);
  expect(text).toEqual(["Thought for 12s", "a", "Thought", "b"]);
  expect(visibleWidth(rows[1]!)).toBe(visibleWidth(plain.render(60)[1]!));
  expect(view.render(60)).toBe(rows);
  // a run clicked open is drawn by Pi; the next folded row still gets its own label
  view.thinkingVisibilityOverrides.set(0, false);
  view.updateContent(view.lastMessage!);
  expect(view.render(60).map((row) => stripVTControlCharacters(row).trim())).toContain("timed");
  // too narrow for the longer label: Pi's row stays
  expect(new AssistantMessageComponent({ role: "assistant", content, stopReason: "stop" } as never, true, undefined, HIDDEN_THINKING_LABEL).render(10).map((row) => stripVTControlCharacters(row).trim())).toContain("Thought");
  expect(findAssistantClass({ children: [{ children: [{ updateContent() {} }] }] })).toBeUndefined();
  fold.attach(fakeThinkingUi().ui, false);
  expect(AssistantMessageComponent.prototype.render).toBe(original);
  fold.detach();
});

test("the row hook shows 'Thinking…' while a run streams and falls back to Pi's rows on anything odd", () => {
  const original = FakeAssistant.prototype.render;
  let live = false;
  let styled: () => string | undefined = () => `\x1b[3m${HIDDEN_THINKING_LABEL}\x1b[23m`;
  const durations = new ThinkingDurations();
  const unhook = installThoughtRows(FakeAssistant, { durations, live: () => live, styled: () => styled() })!;
  const second = installThoughtRows(FakeAssistant, { durations, live: () => live, styled: () => styled() })!;
  expect(FakeAssistant.prototype.render).not.toBe(original);
  const label = (view: FakeAssistant) => stripVTControlCharacters(view.render(20)[1]!).trim();
  const streaming = new FakeAssistant([{ type: "thinking", thinking: "x" }]);
  streaming.isStreaming = true;
  expect(label(streaming)).toBe("Thought");
  live = true;
  expect(label(streaming)).toBe("Thinking…");
  live = false;
  durations.record("x", 3000);
  expect(label(streaming)).toBe("Thought for 3s");
  // another label, a non-Map override or a throwing theme: Pi's rows
  const other = new FakeAssistant([{ type: "thinking", thinking: "x" }]);
  other.hiddenThinkingLabel = "Thinking...";
  expect(label(other)).toBe("Thought");
  const odd = new FakeAssistant([{ type: "thinking", thinking: "x" }]);
  (odd as { thinkingVisibilityOverrides: unknown }).thinkingVisibilityOverrides = {};
  expect(label(odd)).toBe("Thought");
  styled = () => { throw new Error("theme gone"); };
  expect(label(new FakeAssistant([{ type: "thinking", thinking: "x" }]))).toBe("Thought");
  // a class that isn't Pi's is left alone; the first uninstaller is superseded by the second
  expect(installThoughtRows(class {}, { durations, live: () => live, styled: () => undefined })).toBeUndefined();
  unhook();
  expect(FakeAssistant.prototype.render).not.toBe(original);
  second();
  expect(FakeAssistant.prototype.render).toBe(original);
});

// ---------------------------------------------------------------- turn log, impact, files

test("a run's record counts actions and lists the files edit and write changed", () => {
  const tracker = new TurnTracker();
  tracker.start(1_000);
  tracker.toolStart("1", "read", { path: "src/a.ts" });
  tracker.toolEnd("1", "read", false);
  tracker.toolStart("2", "edit", { path: "/work/project/src/a.ts" });
  tracker.toolEnd("2", "edit", false);
  tracker.toolStart("3", "write", { path: "/elsewhere/b.ts" });
  tracker.toolEnd("3", "write", false);
  tracker.toolStart("4", "write", { path: "failed.ts" });
  tracker.toolEnd("4", "write", true);
  tracker.toolStart("5", "bash", { command: "bun test" });
  tracker.toolEnd("5", "bash", false);
  const record = tracker.finish(66_000, "/work/project")!;
  expect(record.actions).toBe(5);
  expect(record.breakdown).toBe("1 inspected · 3 edited · 1 ran");
  expect(record.files).toEqual(["src/a.ts", "/elsewhere/b.ts"]);
  expect(record.log.map((item) => item.title)).toEqual(["read src/a.ts", "edit /work/project/src/a.ts", "write /elsewhere/b.ts", "write failed.ts", "bash bun test"]);
  expect(record.log[3]!.error).toBe(true);
  expect(tracker.finish(70_000, "/work/project")).toBeUndefined();

  const both = { turnLog: true, filesModified: true };
  const rows = turnRows(record, both, false)!.map((row) => row.text);
  expect(rows[0]).toMatch(/^Worked for 1m 5s · \d\d:\d\d · 5 actions \(1 inspected · 3 edited · 1 ran\)$/);
  expect(rows[1]).toBe("Modified 2 files: src/a.ts, /elsewhere/b.ts");
  expect(turnRows(record, both, true)).toHaveLength(7);
  expect(turnRows(record, { turnLog: false, filesModified: true }, true)!.map((row) => row.text)).toEqual([rows[1]]);
  expect(turnRows(record, { turnLog: false, filesModified: false }, true)).toBeUndefined();
});

test("impact and duration formats", () => {
  expect(turnImpact(["grep", "subagent", "mcp"])).toBe("1 inspected · 1 delegated");
  expect(turnImpact([])).toBe("");
  expect(formatDuration(3_700_000)).toBe("1h 1m");
  expect(formatDuration(Number.NaN)).toBe("0s");
});

function fakeTurnHost() {
  const handlers = new Map<string, Function[]>();
  const entries: { type: string; data: any }[] = [];
  const renderers = new Map<string, Function>();
  const pi: any = {
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    appendEntry: (type: string, data: unknown) => entries.push({ type, data }),
    registerEntryRenderer: (type: string, fn: Function) => renderers.set(type, fn),
  };
  const emit = (name: string, event: unknown, ctx: unknown = { mode: "tui", cwd: "/w" }) => {
    for (const fn of handlers.get(name) ?? []) fn(event, ctx);
  };
  return { pi, entries, renderers, emit };
}

test("a receipt is appended as a custom entry after a TUI run and rendered by its renderer", () => {
  const { pi, entries, renderers, emit } = fakeTurnHost();
  const flags = { turnLog: true, filesModified: true };
  expect(installTurnSummary(pi, () => flags)).toBe(true);
  emit("agent_start", {});
  emit("tool_execution_start", { toolCallId: "a", toolName: "write", args: { path: "/w/new.ts" } });
  emit("tool_execution_end", { toolCallId: "a", toolName: "write", isError: false });
  emit("agent_end", { messages: [] });
  expect(entries).toHaveLength(1);
  expect(entries[0]!.type).toBe(TURN_ENTRY);
  expect(entries[0]!.data.files).toEqual(["new.ts"]);

  const render = renderers.get(TURN_ENTRY)!;
  const component = render({ data: entries[0]!.data }, { expanded: false }, theme);
  const lines = component.render(40);
  expect(lines).toHaveLength(2);
  expect(lines[1]).toBe(" Modified 1 file: new.ts");
  for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(40);
  expect(component.render(40)).toBe(lines);
  expect(render({ data: { junk: true } }, { expanded: false }, theme)).toBeUndefined();
  flags.turnLog = false;
  flags.filesModified = false;
  expect(render({ data: entries[0]!.data }, { expanded: true }, theme)).toBeUndefined();
});

test("no receipt for headless runs or with both toggles off, and no install without the APIs", () => {
  const { pi, entries, emit } = fakeTurnHost();
  const flags = { turnLog: true, filesModified: true };
  installTurnSummary(pi, () => flags);
  emit("agent_start", {});
  emit("agent_end", {}, { mode: "print", cwd: "/w" });
  flags.turnLog = false;
  emit("agent_start", {});
  emit("agent_end", {}); // files only, and none changed
  flags.filesModified = false;
  emit("agent_start", {});
  emit("agent_end", {});
  expect(entries).toEqual([]);
  expect(installTurnSummary({ on() {} } as any, () => flags)).toBe(false);
});

// ---------------------------------------------------------------- config and wiring

test("the four toggles default on and are validated", () => {
  const config = parseUiConfig({ side: "left" });
  expect(config).toMatchObject({ thinkingFold: true, callouts: true, turnLog: true, filesModified: true });
  expect(parseUiConfig({ ...DEFAULT_UI_CONFIG, callouts: false }).callouts).toBe(false);
  expect(() => parseUiConfig({ ...DEFAULT_UI_CONFIG, turnLog: "yes" })).toThrow(/turnLog/);
});

test("the extension wires the extras without touching model-bound events", () => {
  const handlers = new Map<string, Function[]>();
  const transformers: unknown[] = [];
  const entryRenderers: string[] = [];
  const pi: any = {
    events: { on: () => () => {}, emit() {} },
    on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    registerCommand() {},
    registerMarkdownTransformer: (fn: unknown) => transformers.push(fn),
    registerEntryRenderer: (type: string) => entryRenderers.push(type),
    appendEntry() {},
  };
  ui(pi);
  expect(transformers).toHaveLength(1);
  expect(entryRenderers).toEqual([TURN_ENTRY]);
  // Rendering only: nothing may rewrite the context, the prompt or the provider request.
  for (const name of ["context", "context_with_system", "before_agent_start", "before_provider_request"]) {
    expect(handlers.has(name)).toBe(false);
  }
});
