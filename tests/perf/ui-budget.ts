/**
 * Render budget harness. Run with `bun run perf`.
 * Measures the UI's hot paths on the current runtime; the Pi-Bolt non-JIT run
 * is recorded in docs/verification.md.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPanelStack, PANEL_ORDER } from "../../packages/ui/src/panels/stack";
import { DiffView } from "../../packages/ui/src/transcript/diff-view";
import { diffAppearance } from "../../packages/ui/src/transcript/diff-config";
import type { DiffHighlighter } from "../../packages/ui/src/transcript/diff-highlight";
import { ReadGrouper, readCallText, readItemFromArgs } from "../../packages/ui/src/transcript/read-group";
import { mountPane } from "../../packages/ui/src/pane/adapter";
import { contextPanel, todosPanel, subagentsPanel } from "../../packages/ui/src/panels/data";
import { filesPanel, type FileChange } from "../../packages/ui/src/panels/files";
import { decorateCallouts } from "../../packages/ui/src/transcript/callouts";
import { installTurnSummary } from "../../packages/ui/src/transcript/turn-summary";
import { createSettingsHubView } from "../../packages/settings/src/view";
import { createHubState } from "../../packages/settings/src/state";
import { modelChoices } from "../../packages/settings/src/editors";
import { Editor } from "@earendil-works/pi-tui";
import { decorateComposer } from "../../packages/ui/src/input/composer";
import { AssistantMessageComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { ChatLog, chatKit } from "../../packages/subagents/src/chat";
import { HIDDEN_THINKING_LABEL, installThoughtRows, ThinkingDurations } from "../../packages/ui/src/transcript/thinking";

const BUDGET_MS = 12;
const SAMPLE_ITERATIONS = 200;
const SESSION_CALLS = 3000;
const PATCH_LINES = 400;

const percentile = (values: number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
};

const measure = (label: string, run: () => void): { label: string; p95: number } => {
  const samples: number[] = [];
  for (let index = 0; index < SAMPLE_ITERATIONS; index += 1) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  return { label, p95: Number(percentile(samples, 95).toFixed(3)) };
};

// A 400-line edit: half changed lines, half context, in 20-line hunks.
const patchLines = ["--- before", "+++ after"];
for (let hunk = 0; hunk < PATCH_LINES / 20; hunk += 1) {
  patchLines.push(`@@ -${hunk * 30 + 1},15 +${hunk * 30 + 1},15 @@`);
  for (let row = 0; row < 5; row += 1) patchLines.push(` const keep${hunk}_${row} = ${row};`);
  for (let row = 0; row < 5; row += 1) patchLines.push(`-const value${hunk}_${row} = "old ${row}";`);
  for (let row = 0; row < 5; row += 1) patchLines.push(`+const value${hunk}_${row} = "new ${row}";`);
  for (let row = 0; row < 5; row += 1) patchLines.push(` const tail${hunk}_${row} = ${row};`);
}
const patch = `${patchLines.join("\n")}\n`;
// Highlighting is async and lands in a later frame; the pending stub keeps Shiki out of the timing.
const highlighter = { tokens: () => new Promise(() => {}), repaint: async () => {} } as unknown as DiffHighlighter;
const appearance = diffAppearance("catppuccin-mocha");
const cachedDiff = new DiffView(patch, "src/file.ts", "edit", true, appearance, highlighter, () => {});

// A session of reads in runs of 1–7, broken by other tools.
const reads = new ReadGrouper();
for (let index = 0; index < SESSION_CALLS; index += 1) {
  if (index % 7 === 0) reads.seeOther();
  reads.seeRead(readItemFromArgs(`r${index}`, { path: `src/file${index}.ts`, offset: 1, limit: 40 }));
}

const stack = createPanelStack({ maxBodyRows: 6 });
for (const panel of PANEL_ORDER) stack.toggle(panel);
const panelData = {
  context: contextPanel(42, "84k", "200k", "61%"),
  todos: todosPanel([{ text: "port UI", status: "in_progress" }]),
  subagents: subagentsPanel([{ name: "reviewer", state: "running", elapsed: "1m12s", cost: "$0.04" }]),
};

// A dirty tree: 1000 changed files (past the 200 cap), long paths, the FILES panel expanded and scrolled.
const dirtyTree = { files: Array.from({ length: 1000 }, (_, index): FileChange => ({ index: index % 5 ? " " : "?", worktree: index % 5 ? "M" : "?",
  path: `packages/module-${index % 17}/src/deeply/nested/folder/file-${index}.ts`, ...(index % 5 ? { added: index, removed: index % 13 } : {}) })) };
const filesStack = createPanelStack({ panels: ["files"], expanded: ["files"], maxBodyRows: 40 });
filesStack.scroll("files", 120);

const fakeTui = {
  terminal: { rows: 50, columns: 200 },
  requestRender() {},
  render: (width: number) => Array.from({ length: 48 }, (_, row) => `transcript row ${row}`.padEnd(width, ".")),
};
const pane = mountPane(fakeTui, (width) => stack.render(panelData, width), { width: 40, side: "right" });

// The settings hub: a 60-row owner tab, then the same frame with a 300-model picker open.
const hubTheme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
const hubRows = Array.from({ length: 60 }, (_, index) => ({ id: `row:${index}`, label: `Setting ${index}`, group: `Group ${index % 6}`, scope: "Owner" as const,
  kind: (["toggle", "choice", "readonly", "number"] as const)[index % 4]!, value: index % 4 === 0 ? true : `value ${index}`, choices: [{ label: `value ${index}`, value: `value ${index}` }], help: "Help text for this setting." }));
const hubTabs = ["general", "search"] as const;
const hubState = createHubState({ general: { quietStartup: false, collapseChangelog: true } }, { general: { quietStartup: false, collapseChangelog: true } }, hubTabs);
hubState.tab = "search";
const hubModels = modelChoices(Array.from({ length: 300 }, (_, index) => ({ provider: `provider-${index % 12}`, id: `model-${index}` })));
const hubView = createSettingsHubView({ state: hubState, tabs: hubTabs, getViewport: () => ({ width: 200, height: 50 }), getTheme: () => hubTheme,
  getRows: () => [...hubRows, { id: "model", label: "Model", group: "Models", scope: "Owner", kind: "model", value: "provider-0/model-0", help: "" }],
  isSaving: () => false, requestRender() {}, onChange() {}, onAction() {}, getModelChoices: () => hubModels });
const hubPicker = createSettingsHubView({ state: hubState, tabs: hubTabs, getViewport: () => ({ width: 200, height: 50 }), getTheme: () => hubTheme,
  getRows: () => [{ id: "model", label: "Model", group: "Models", scope: "Owner", kind: "model", value: "provider-0/model-0", help: "" }],
  isSaving: () => false, requestRender() {}, onChange() {}, onAction() {}, getModelChoices: () => hubModels });
hubPicker.render(200);
hubPicker.handleInput("\r");

// A 200-line reply with five alerts, and a turn receipt for a 100-call run, expanded.
const plainPalette = { note: (t: string) => t, tip: (t: string) => t, important: (t: string) => t, warning: (t: string) => t, caution: (t: string) => t };
const reply = Array.from({ length: 200 }, (_, row) => (row % 40 === 0 ? "> [!WARNING]" : row % 40 < 4 ? `> careful with \`thing${row}\` and https://example.com/${row}` : `Line ${row} of **prose** with \`code\`.`)).join("\n");
const turnHandlers = new Map<string, Function>();
let receiptRenderer: Function | undefined;
let receiptData: unknown;
installTurnSummary({
  on: (name: string, fn: Function) => turnHandlers.set(name, fn),
  registerEntryRenderer: (_type: string, fn: Function) => { receiptRenderer = fn; },
  appendEntry: (_type: string, data: unknown) => { receiptData = data; },
} as never, () => ({ turnLog: true, filesModified: true }));
turnHandlers.get("agent_start")!({});
for (let index = 0; index < 100; index += 1) {
  turnHandlers.get("tool_execution_start")!({ toolCallId: `t${index}`, toolName: index % 3 ? "read" : "edit", args: { path: `src/file${index}.ts` } });
  turnHandlers.get("tool_execution_end")!({ toolCallId: `t${index}`, toolName: index % 3 ? "read" : "edit", isError: false });
}
turnHandlers.get("agent_end")!({}, { mode: "tui", cwd: "/work" });
const receiptTheme = { fg: (_color: string, text: string) => text };
// The framed composer: a 40-line prompt with image tokens, decorated over Pi's editor.
const identity = (text: string) => text;
const composer = new Editor(fakeTui as never, { borderColor: identity, selectList: { selectedPrefix: identity, selectedText: identity, description: identity, scrollInfo: identity, noMatch: identity } } as never);
composer.focused = true;
composer.setText(Array.from({ length: 40 }, (_, row) => `line ${row} of a long prompt with [image-${row}] in it`).join("\n"));
decorateComposer(composer as never, () => ({ project: "pi-ano", model: "model-0", thinking: "high", density: "comfortable" }));

// 200 assistant messages, each with two folded thinking runs (half timed this session), through the "Thought for 12s" hook.
initTheme("dark", false);
const thoughtDurations = new ThinkingDurations();
const thoughtMessages = Array.from({ length: 200 }, (_, index) => {
  const content = [{ type: "thinking", thinking: `plan ${index}` }, { type: "text", text: `Reply ${index}.` }, { type: "thinking", thinking: `check ${index}` }, { type: "text", text: "Done." }];
  thoughtDurations.record(`plan ${index}`, 1000 + index * 100);
  return new AssistantMessageComponent({ role: "assistant", content, stopReason: "stop" } as never, true, undefined, HIDDEN_THINKING_LABEL);
});
const thoughtStyled = thoughtMessages[0]!.render(200)[1]!.trim();
const unhookThought = installThoughtRows(AssistantMessageComponent, { durations: thoughtDurations, live: () => false, styled: () => thoughtStyled })!;

// A sub-agent thread drawn with Pi's chat components: 200 turns of text and a bash call, then one streaming message.
const threadUi = { requestRender() {}, terminal: { rows: 50, columns: 200 } };
const thread = new ChatLog(chatKit("/work")!, threadUi as never, "/work");
let emitThread: (event: { type: string; [key: string]: unknown }) => void = () => {};
thread.sync(Array.from({ length: 200 }, (_, index) => [
  { offset: index * 3, message: { role: "user", content: `Step ${index}` } },
  { offset: index * 3 + 1, message: { role: "assistant", timestamp: index, stopReason: "toolUse", content: [{ type: "text", text: `Checking **step ${index}**.` }, { type: "toolCall", id: `b${index}`, name: "bash", arguments: { command: `ls ${index}` } }] } },
  { offset: index * 3 + 2, message: { role: "toolResult", toolCallId: `b${index}`, isError: false, content: [{ type: "text", text: "a\nb\nc" }] } },
]).flat());
thread.follow({ subscribe: (listener) => { emitThread = listener; return () => {}; } });
emitThread({ type: "message_start", message: { role: "assistant", timestamp: 9999, content: [] } });
thread.render(200);
let streamed = "";

const results = [
  measure("settings hub render(200), 60 rows", () => { hubView.invalidate(); hubView.render(200); }),
  measure("settings hub, 300-model picker render(200)", () => { hubPicker.invalidate(); hubPicker.render(200); }),
  measure("diff card, cold (parse + render 200)", () => new DiffView(patch, "src/file.ts", "edit", false, appearance, highlighter, () => {}).render(200)),
  measure("diff card, cached render(200)", () => cachedDiff.render(200)),
  measure(`read groups, ${SESSION_CALLS} labels`, () => {
    for (let index = 0; index < SESSION_CALLS; index += 1) readCallText(reads.groupFor(`r${index}`), readItemFromArgs(`r${index}`, {}));
  }),
  measure("panels.render(40)", () => stack.render(panelData, 40)),
  measure("FILES panel, 1000 changes, data + render(40)", () => filesStack.render({ files: filesPanel(dirtyTree, 38) }, 40)),
  measure("pane.render(200)", () => fakeTui.render(200)),
  measure("callouts, 200-line reply, uncached", () => decorateCallouts(reply, plainPalette, 120)),
  measure("turn receipt, 100 calls expanded, cold render(200)", () => receiptRenderer!({ data: receiptData }, { expanded: true }, receiptTheme).render(200)),
  measure("framed composer render(200), 40-line prompt", () => composer.render(200)),
  measure("sub-agent thread, 200 turns render(200), cached", () => thread.render(200)),
  measure("sub-agent thread, 200 turns, streaming delta + render(200)", () => {
    streamed += "word ";
    emitThread({ type: "message_update", message: { role: "assistant", timestamp: 9999, content: [{ type: "text", text: streamed }] } });
    thread.render(200);
  }),
  measure("thought rows, 200 messages render(200), cached", () => { for (const view of thoughtMessages) view.render(200); }),
  // a run ending bumps the store's revision, so every message relabels once
  measure("thought rows, 200 messages render(200), after a run ends", () => {
    thoughtDurations.record("bump", 1);
    for (const view of thoughtMessages) view.render(200);
  }),
];
unhookThought();

pane.dispose();

const failed = results.filter((result) => result.p95 > BUDGET_MS);
// Only the measured block is generated; the rest of docs/performance.md is hand-written.
const START = "<!-- perf:start -->";
const END = "<!-- perf:end -->";
const lines = [
  "| Path | p95 (ms) |",
  "|---|---:|",
  ...results.map((result) => `| \`${result.label}\` | ${result.p95} |`),
  "",
  `Fixture: a ${PATCH_LINES}-line edit diff (split view at 200 columns), ${SESSION_CALLS} grouped reads, 9 panels expanded, 200×50 terminal, ${SAMPLE_ITERATIONS} samples.`,
];
// CI only checks the budget; `bun run perf:doc` records the numbers between the markers
if (process.argv.includes("--write")) {
  const path = join("docs", "performance.md");
  const doc = readFileSync(path, "utf8");
  const from = doc.indexOf(START);
  const to = doc.indexOf(END);
  if (from < 0 || to < from) {
    console.error(`${path}: missing ${START} … ${END} markers`);
    process.exit(1);
  }
  writeFileSync(path, `${doc.slice(0, from + START.length)}\n${lines.join("\n")}\n${doc.slice(to)}`);
}

for (const line of lines) console.log(line);
if (failed.length > 0) {
  console.error(`budget exceeded: ${failed.map((result) => `${result.label} ${result.p95}ms`).join(", ")}`);
  process.exit(1);
}
