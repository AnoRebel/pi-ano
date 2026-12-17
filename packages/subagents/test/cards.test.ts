import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import register from "../src/index.ts";
import { HumanState } from "../src/presentation.ts";
import { activityText, cardLines, cardTint, frameLines, rowText, runCards, selfFrame } from "../src/ui.ts";
import type { RunRecord } from "../src/types.ts";
import { boot } from "./helpers.ts";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text, bg: (color: string, text: string) => `<${color}>${text}</>` } as unknown as Theme;
const started = Date.parse("2026-01-01T00:00:00Z");
function record(state: RunRecord["state"] = "running", extra: Partial<RunRecord> = {}): RunRecord {
  return { id: `run-${state}`, owner: "owner", agent: "explore", mode: "inspect", cwd: "/w", workspace: "/w", model: "fixture/deepseek-v4.1-flash",
    thinking: "low", task: "Check format rounding edge cases\nmore detail", state, startedAt: new Date(started).toISOString(), elapsedMs: 0,
    metadataPath: "/e/run.json", turns: 3, toolUses: 4, usage: { input: 7000, output: 600, cacheRead: 0, cacheWrite: 0, cost: 0 }, ...extra };
}
const strip = (lines: string[]) => lines.map(line => line.replace(/<\/?[A-Za-z]*>/g, ""));

test("a live card shows name, task, model, thinking, turns, tool uses, tokens, elapsed and current activity", () => {
  const lines = cardLines(record("running", { currentTool: "grep" }), "Explore 1", 120, theme, started + 8500);
  assert.equal(lines.length, 3);
  assert.match(lines[0]!, /▸ Explore 1 {2}Check format rounding edge cases$/);
  assert.match(lines[1]!, /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] deepseek-v4\.1-flash · thinking: low · ↻3 · 4 tool uses · 7\.6k tokens · 8s$/);
  assert.equal(lines[2]!.trim(), "⎿  Running grep…");
  assert.equal(activityText(record("running")), "Thinking…");
  assert.equal(cardTint(record("running")), "toolPendingBg");
});

test("finished and failed cards carry their glyph, activity and tint", () => {
  const done = record("completed", { endedAt: new Date(started + 61_000).toISOString() });
  const doneLines = cardLines(done, "Explore 1", 120, theme, started + 999_000);
  assert.match(doneLines[1]!, /^✓ .* · 1m 1s$/, "a settled run stops its clock at endedAt");
  assert.equal(doneLines[2]!.trim(), "⎿  Done");
  assert.equal(cardTint(done), "toolSuccessBg");
  const failed = record("failed", { error: "provider said no\nstack", endedAt: done.endedAt });
  const failedLines = cardLines(failed, "Explore 1", 120, theme);
  assert.match(failedLines[1]!, /^✗ /);
  assert.equal(failedLines[2]!.trim(), "⎿  provider said no");
  assert.equal(cardTint(failed), "toolErrorBg");
  assert.equal(cardTint(record("cancelled")), "toolErrorBg");
  const asking = cardLines(record("waiting_for_agent", { question: { id: "q", message: "Which API?" } }), "Explore 1", 120, theme);
  assert.match(asking[1]!, /^\? /);
  assert.equal(asking[2]!.trim(), "⎿  Needs reply: Which API?");
  const fresh = cardLines(record("starting", { turns: undefined, toolUses: undefined, usage: undefined }), "Explore 1", 120, theme, started);
  assert.match(fresh[1]!, / deepseek-v4\.1-flash · thinking: low · 0 tool uses · 0s$/, "unknown turns and tokens are left out");
});

test("cards are width-safe and framed with their own background", () => {
  const runs = new Map([["a", record("running")], ["b", record("completed", { endedAt: new Date(started + 5000).toISOString() })]]);
  const frame = { pad: 1, paint: (text: string) => `<toolSuccessBg>${text}</>` };
  const cards = runCards(["a", "b", "gone"], id => runs.get(id), () => "Explore 1", theme, frame);
  for (const width of [1, 5, 20, 40, 80, 160]) {
    const lines = cards.render(width);
    assert(strip(lines).every(line => visibleWidth(line) <= Math.max(width, 2)), `width ${width}`);
  }
  const lines = cards.render(80);
  assert.equal(lines.length, 5 + 1 + 5 + 1 + 3, "three padded cards with blank separators");
  assert(lines[0]!.startsWith("<toolPendingBg>"), "a live card has the pending tint");
  assert(lines[6]!.startsWith("<toolSuccessBg>"), "a finished card has the success tint");
  assert.match(strip(lines).join("\n"), /saved evidence/, "an unknown run still gets a card");
  assert(strip(lines).every(line => visibleWidth(line) === 80 || line === ""), "framed rows fill the width");
});

test("selfFrame needs the host's outputPad; older hosts get plain lines", () => {
  assert.equal(selfFrame(theme, undefined), undefined);
  assert.equal(selfFrame(theme, { isError: false, state: {} }), undefined);
  const frame = selfFrame(theme, { outputPad: 2, isPartial: true, state: {} })!;
  assert.equal(frame.pad, 2);
  assert.equal(frame.paint("x"), "<toolPendingBg>x</>");
  assert.equal(selfFrame(theme, { outputPad: 1, isError: true, state: {} })!.paint("x"), "<toolErrorBg>x</>");
  const bare = { fg: theme.fg } as unknown as Theme;
  assert.equal(selfFrame(bare, { outputPad: 1, state: {} })!.paint("x"), "x", "a theme without bg paints nothing");
  assert.deepEqual(frameLines(["ab"], 6, 1, text => text, 1, 0), ["      ", " ab   "]);
});

test("roster rows right-align elapsed and tokens and degrade at narrow widths", () => {
  const state = new HumanState(), run = record("running");
  const wide = rowText(run, 80, [run], state, started + 12_000);
  assert.equal(visibleWidth(wide), 80);
  assert.match(wide, /^Explore 1 {2}Check format rounding edge cases +12s · ↓ 7\.6k$/);
  const asking = rowText(record("waiting_for_agent", { question: { id: "q", message: "?" } }), 80, [], state, started);
  assert.match(asking, /Needs reply · 0s · ↓ 7\.6k$/, "a status other than Running stays visible");
  for (const width of [1, 4, 12, 24, 40]) {
    const narrow = rowText(run, width, [run], state, started + 12_000);
    assert(visibleWidth(narrow) <= width, `width ${width}`);
  }
  assert.match(rowText(run, 24, [run], state, started + 12_000), /^Explore 1 · 12s/, "names win over the task when space runs out");
});

test("the subagent tool draws cards on hosts with outputPad and today's plain line without it", () => {
  const tools: ToolDefinition[] = [];
  boot(register, { registerTool: (tool: ToolDefinition) => tools.push(tool), registerCommand() {}, on() { return () => {}; },
    getThinkingLevel: () => "off", appendEntry() {}, sendMessage() {} } as unknown as ExtensionAPI);
  const tool = tools[0]!;
  assert.equal(tool.renderShell, "self");
  const result = { content: [{ type: "text" as const, text: "{}" }], details: { runs: [{ id: "unknown-run" }] } };
  const options = { expanded: false, isPartial: false };
  // Old host: no render context fields beyond isError; plain text, no framing.
  const plain = tool.renderResult!(result, options, theme, { isError: false } as never).render(80);
  assert.deepEqual(plain.map(line => line.trimEnd()), ["Sub-agent · saved evidence (open expanded details for exact IDs)"]);
  const call = tool.renderCall!({ action: "run", tasks: [{}] }, theme, { isError: false } as never).render(80);
  assert.deepEqual(call.map(line => line.trimEnd()), ["Sub-agents · run (1)"]);
  // Current host: the call line steps aside for the card.
  const context = { outputPad: 1, isPartial: false, isError: false, state: {}, invalidate() {} } as never;
  const framedCall = tool.renderCall!({ action: "run", tasks: [{}] }, theme, context);
  const card = tool.renderResult!(result, options, theme, context).render(80);
  assert.deepEqual(framedCall.render(80), [], "cards replace the call line");
  assert.equal(card.length, 3);
  assert(card.every(line => line.startsWith("<toolSuccessBg>")));
  // Non-run results keep one framed shell around call and result.
  const listContext = { outputPad: 1, isPartial: false, isError: false, state: {}, invalidate() {} } as never;
  const listCall = tool.renderCall!({ action: "list" }, theme, listContext);
  const listed = tool.renderResult!({ content: [], details: { templates: [] } }, options, theme, listContext).render(40);
  assert.deepEqual(strip([...listCall.render(40), ...listed]).map(line => line.trim()), ["", "Sub-agents · list", "Templates: none saved", ""]);
});
