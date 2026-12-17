import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth, type TUI } from "@earendil-works/pi-tui";
import { ChatLog, chatKit, clean, sanitize } from "../src/chat.ts";
import { readConversation, type ConversationEntry, type LiveSession } from "../src/conversation.ts";
import { InspectView, attach, fullscreenOverlay, type InspectActions } from "../src/inspect.ts";
import type { RunRecord } from "../src/types.ts";

initTheme("dark", false);
const tui = (rows = 30, mode = "regular") => ({ mode, terminal: { rows, columns: 100 }, requestRender() {} }) as unknown as TUI;
const plainTheme = { fg: (_c: string, text: string) => text } as unknown as Theme;
const strip = (lines: readonly string[]) => lines.map(line => line.replace(/\u001b\[[0-9;:]*m|\u001b\]8;;[^\u0007]*\u0007|\u001b_[^\u0007]*\u0007/g, ""));
const ts = 1_700_000_000_000;

function transcript(): ConversationEntry[] {
  return [
    { offset: 0, message: { role: "user", content: "Fix a.txt", timestamp: ts } },
    { offset: 100, message: { role: "assistant", timestamp: ts + 1, stopReason: "toolUse", content: [
      { type: "thinking", thinking: "secret plan" },
      { type: "text", text: "Running it.\u001b[2J\u001b]52;c;Zm9v\u0007" },
      { type: "toolCall", id: "c1", name: "bash", arguments: { command: "seq 1 40" } },
    ] } },
    { offset: 200, message: { role: "toolResult", toolCallId: "c1", toolName: "bash", isError: false, timestamp: ts + 2,
      content: [{ type: "text", text: Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n") + "\n\u001b[31mred\u001b[0m" }] } },
    { offset: 300, message: { role: "compactionSummary", summary: "Earlier work was summarized.", tokensBefore: 5000, timestamp: ts + 3 } },
  ];
}

test("agent output loses escape and control sequences but keeps its text, newlines and tabs", () => {
  assert.equal(clean("a\u001b[31mred\u001b[0m\u001b]52;c;Zm9v\u0007\u001b]8;;http://x\u001b\\b\r\n\tc\u202e\u0007"), "aredb\n\tc");
  const message = sanitize({ content: [{ type: "text", text: "\u001b[2Jhi" }, { type: "image", data: "QUJD" }], n: 3 });
  assert.deepEqual(message, { content: [{ type: "text", text: "hi" }, { type: "image", data: "QUJD" }], n: 3 });
});

test("hosts without Pi's chat components keep the text viewer", () => {
  assert.equal(chatKit("/", { getMarkdownTheme: () => ({}) }), undefined);
  assert.equal(chatKit("/", { AssistantMessageComponent: class {}, UserMessageComponent: class {} }), undefined);
  assert.ok(chatKit("/"), "this Pi exports them");
});

test("a transcript draws with Pi's components: thinking, tool call and output, compaction; output is sanitized", () => {
  const chat = new ChatLog(chatKit("/tmp")!, tui(), "/tmp");
  chat.sync(transcript());
  const lines = chat.render(80);
  const text = strip(lines).join("\n");
  for (const want of ["Fix a.txt", "secret plan", "Running it.", "seq 1 40", "line 40", "red", "Compacted from 5,000 tokens"]) assert.match(text, new RegExp(want), want);
  assert(!text.includes("]52;") && !text.includes("\u001b[2J") && !text.includes("\u001b[31m"), "no escapes from agent output survive");
  assert(lines.every(line => visibleWidth(line) <= 80));
  assert.equal(chat.render(80), lines, "unchanged: the cached lines, no re-render");
  assert.equal(chat.count(), 3, "user, assistant, compaction");

  const collapsed = lines.length;
  chat.setExpanded(true);
  const expanded = chat.render(80);
  assert(expanded.length > collapsed, "Ctrl+O expands tool output");
  assert.match(strip(expanded).join("\n"), /Earlier work was summarized/, "and the compaction summary");
});

test("Pi's hideThinkingBlock setting hides thinking", () => {
  const kit = { ...chatKit("/tmp")!, hideThinking: true };
  const chat = new ChatLog(kit, tui(), "/tmp");
  chat.sync(transcript());
  assert(!strip(chat.render(80)).join("\n").includes("secret plan"));
});

test("a live session streams into the view, and the transcript adopts the same components without duplicates", () => {
  let emit: (event: { type: string; [key: string]: unknown }) => void = () => {};
  let subscribed = 0;
  const session: LiveSession = { subscribe(fn) { emit = fn; subscribed++; return () => { subscribed--; }; } };
  const chat = new ChatLog(chatKit("/tmp")!, tui(), "/tmp");
  let changes = 0; chat.onChange = () => { changes++; };
  chat.sync(transcript().slice(0, 1));
  chat.follow(session);
  const streaming = { role: "assistant", timestamp: ts + 10, content: [{ type: "text", text: "Half" }] };
  emit({ type: "message_start", message: streaming });
  for (let i = 0; i < 50; i++) emit({ type: "message_update", message: { ...streaming, content: [{ type: "text", text: `Half way ${i}` }] } });
  assert.match(strip(chat.render(80)).join("\n"), /Half way 49/, "deltas coalesce into one update per frame");
  const done = { ...streaming, stopReason: "toolUse", content: [{ type: "text", text: "Done talking" }, { type: "toolCall", id: "c9", name: "bash", arguments: { command: "sleep 9" } }] };
  emit({ type: "message_end", message: done });
  emit({ type: "tool_execution_start", toolCallId: "c9", toolName: "bash", args: { command: "sleep 9" } });
  emit({ type: "tool_execution_update", toolCallId: "c9", partialResult: { content: [{ type: "text", text: "partial out" }] } });
  assert.match(strip(chat.render(80)).join("\n"), /partial out/);
  emit({ type: "tool_execution_end", toolCallId: "c9", result: { content: [{ type: "text", text: "final out" }] }, isError: false });
  assert(changes > 0);

  // The transcript catches up: same keys, so the live components are reused, not drawn twice.
  chat.sync([...transcript().slice(0, 1), { offset: 500, message: done },
    { offset: 600, message: { role: "toolResult", toolCallId: "c9", content: [{ type: "text", text: "final out" }], isError: false } }]);
  const text = strip(chat.render(80)).join("\n");
  assert.equal(text.split("Done talking").length, 2);
  assert.equal(text.split("final out").length, 2);
  chat.dispose();
  assert.equal(subscribed, 0, "closing the viewer unsubscribes");
});

test("a component that throws falls back to text instead of crashing the viewer", () => {
  class Broken { constructor() { throw new Error("boom"); } }
  const kit = { ...chatKit("/tmp")!, Tool: Broken as never };
  const chat = new ChatLog(kit, tui(), "/tmp");
  chat.sync(transcript());
  assert.match(strip(chat.render(80)).join("\n"), /Tool · bash/);
});

function record(sessionPath: string): RunRecord {
  return { id: "aaaaaaaa-1111", owner: "p", agent: "worker", mode: "edit", task: "Inspect", cwd: "/tmp", workspace: "/tmp",
    model: "fixture/test", thinking: "off", state: "completed", startedAt: "t", elapsedMs: 1, metadataPath: "/run.json", sessionPath };
}
function actions(run: RunRecord): InspectActions {
  return { status: () => run, preview: () => [], steer: async () => "", reply: async () => {}, resume: async () => {}, stop: async () => {},
    live: () => [], subscribe: () => () => {} };
}
function transcriptFile(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "chat-"));
  const file = path.join(dir, "t.jsonl");
  const many = Array.from({ length: 30 }, (_, i) => JSON.stringify({ type: "message", message: { role: "user", content: `question ${i}`, timestamp: ts + i } }));
  writeFileSync(file, [...many, JSON.stringify({ type: "compaction", summary: "Compacted.", tokensBefore: 9, timestamp: new Date(ts).toISOString() })].join("\n") + "\n");
  return file;
}

test("the observer: scrollbar column, divider while scrolled away, Ctrl+End and a divider click jump back", async () => {
  const file = transcriptFile();
  const page = await readConversation(file);
  assert.equal(page.entries.at(-1)!.message.role, "compactionSummary");
  const run = record(file);
  const view = new InspectView(tui(30), plainTheme, run.id, actions(run), () => {}, undefined, undefined, { kit: chatKit("/tmp")! });
  await new Promise(resolve => setTimeout(resolve, 20));
  let lines = view.render(60);
  assert.equal(lines.length, 30);
  assert(lines.every(line => visibleWidth(line) <= 60));
  assert(lines.some(line => line.endsWith("┃")), "scrollbar thumb in the last column");
  assert(strip(lines).join("\n").includes("Compacted from 9 tokens"));

  assert.deepEqual(view.handleMouse({ type: "move", button: "none", x: 1, y: 1 } as never), { handled: true, render: false }, "pointer moves never reach the view beneath");
  view.handleMouse({ type: "wheel", button: "none", x: 1, y: 5, wheelDelta: -6 } as never);
  lines = view.render(60);
  const row = lines.findIndex(line => line.includes("[ ↓ Latest · Ctrl+End ]"));
  assert(row > 0, "divider while scrolled away");
  view.handleInput("\x1b[1;5F"); // Ctrl+End
  assert(!view.render(60).some(line => line.includes("Ctrl+End ]")), "Ctrl+End follows again");

  view.handleMouse({ type: "wheel", button: "none", x: 1, y: 5, wheelDelta: -3 } as never);
  const at = view.render(60).findIndex(line => line.includes("Ctrl+End ]"));
  view.handleMouse({ type: "click", button: "left", x: 20, y: at } as never);
  assert(!view.render(60).some(line => line.includes("Ctrl+End ]")), "clicking the divider jumps back");
  view.dispose();
});

test("fullscreen Pi fills the terminal; regular mode keeps the main-column overlay", async () => {
  for (const mode of ["fullscreen", "regular"]) {
    const run = record(transcriptFile());
    let options: unknown;
    const ctx = { ui: { async custom(factory: (tui: TUI, theme: Theme, keys: unknown, done: () => void) => InspectView, raw: { overlayOptions: () => unknown }) {
      const view = factory(tui(24, mode), plainTheme, { matches: () => false, getKeys: () => ["ctrl+o"] }, () => {});
      options = raw.overlayOptions();
      view.dispose();
    } } } as unknown as import("@earendil-works/pi-coding-agent").ExtensionContext;
    await attach(ctx, run.id, actions(run));
    if (mode === "fullscreen") assert.deepEqual(options, fullscreenOverlay);
    else assert.notEqual(options, fullscreenOverlay);
  }
});

test("clicking a block toggles it as in Pi's chat: tool output, thinking and the compaction summary", () => {
  const chat = new ChatLog(chatKit("/tmp")!, tui(), "/tmp");
  chat.sync(transcript());
  const click = (match: RegExp) => {
    const lines = strip(chat.render(80));
    const at = lines.findIndex(line => match.test(line));
    assert(at >= 0, `${match} is drawn`);
    return chat.click(at, { type: "click", button: "left", x: 2, y: at, width: 80 } as never);
  };
  const before = chat.render(80).length;
  assert(click(/line 40/), "the bash output handles the click");
  assert(chat.render(80).length > before, "and expands");
  assert(click(/line 1\b/), "the full output, line 1 included, is drawn now");
  assert.equal(chat.render(80).length, before, "a second click collapses it");

  assert(!strip(chat.render(80)).join("\n").includes("Earlier work was summarized"));
  assert(click(/Compacted from/), "the compaction row handles the click");
  assert.match(strip(chat.render(80)).join("\n"), /Earlier work was summarized/);

  assert(click(/secret plan/), "the thinking block handles the click");
  assert(!strip(chat.render(80)).join("\n").includes("secret plan"), "and hides its text");

  assert.equal(chat.click(10_000, { type: "click", button: "left", x: 0, y: 0, width: 80 } as never), false, "past the end: nothing");
});
