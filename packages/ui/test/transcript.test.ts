import { expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createTranscript } from "../src/transcript/group";
import { parseDiff, renderDiffCard } from "../src/transcript/diff";

test("consecutive tool calls form one group with a summary", () => {
  const transcript = createTranscript();
  transcript.start({ id: "1", name: "read" });
  transcript.finish("1", { status: "done", durationMs: 200 });
  transcript.start({ id: "2", name: "bash" });
  transcript.finish("2", { status: "done", durationMs: 1400 });
  const groups = transcript.groups();
  expect(groups).toHaveLength(1);
  expect(groups[0]?.calls).toHaveLength(2);
  expect(groups[0]?.summary).toBe("2 tool calls · 1.6s");
});

test("a message break starts a new group", () => {
  const transcript = createTranscript();
  transcript.start({ id: "1", name: "read" });
  transcript.finish("1", { status: "done", durationMs: 100 });
  transcript.breakGroup();
  transcript.start({ id: "2", name: "edit" });
  transcript.finish("2", { status: "done", durationMs: 300, edits: { added: 42, removed: 7 } });
  expect(transcript.groups()).toHaveLength(2);
  expect(transcript.groups()[1]?.summary).toContain("+42 −7");
});

test("a failed call keeps its exit code and first error line after collapse", () => {
  const transcript = createTranscript();
  transcript.start({ id: "1", name: "bash" });
  transcript.finish("1", { status: "failed", durationMs: 1800, exitCode: 1, errorLine: "expect(received).toBe(expected)" });
  transcript.start({ id: "2", name: "edit" });
  transcript.finish("2", { status: "done", durationMs: 300 });

  const group = transcript.groups()[0];
  expect(group?.summary).toContain("1 failed");
  transcript.toggle(group!.id);
  const text = transcript.render(80).join("\n");
  expect(text).toContain("exit 1");
  expect(text).toContain("expect(received).toBe(expected)");
});

test("long output is truncated with a labeled count and expands in place", () => {
  const transcript = createTranscript();
  transcript.start({ id: "1", name: "bash" });
  transcript.finish("1", { status: "failed", durationMs: 100, outputLines: 214, output: "head line\n" });
  transcript.toggle(transcript.groups()[0]!.id);
  const collapsedRow = transcript.render(60).join("\n");
  expect(collapsedRow).toContain("214 lines");

  transcript.toggleCall("1");
  const expanded = transcript.render(60).join("\n");
  expect(expanded).toContain("head line");
});

test("expanded output keeps its scroll position when a new call arrives", () => {
  const transcript = createTranscript();
  transcript.start({ id: "1", name: "bash" });
  transcript.finish("1", { status: "done", durationMs: 100, output: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n"), outputLimit: 5 });
  transcript.toggle(transcript.groups()[0]!.id);
  transcript.toggleCall("1");
  transcript.scrollCall("1", 10);
  const before = transcript.render(60).join("\n");
  expect(before).toContain("line 11");

  transcript.start({ id: "2", name: "read" });
  transcript.finish("2", { status: "done", durationMs: 50 });
  expect(transcript.render(60).join("\n")).toContain("line 11");
});

test("every transcript line fits the width", () => {
  const transcript = createTranscript();
  transcript.start({ id: "1", name: "bash" });
  transcript.finish("1", { status: "failed", durationMs: 100, outputLines: 214, exitCode: 2, errorLine: "日本語".repeat(20) });
  for (const width of [40, 60, 120]) {
    for (const line of transcript.render(width)) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
  }
});

test("diffs count changes and bound the preview", () => {
  const diff = [
    "--- a/file.ts",
    "+++ b/file.ts",
    "@@ -1,3 +1,4 @@",
    " context",
    "-old line",
    "+new line",
    "+another",
  ].join("\n");
  const parsed = parseDiff(diff);
  expect(parsed.added).toBe(2);
  expect(parsed.removed).toBe(1);

  const card = renderDiffCard({ file: "src/file.ts", diff, added: parsed.added, removed: parsed.removed }, 60, 3);
  const text = card.join("\n");
  expect(text).toContain("+2 −1");
  expect(text).toContain("full diff");
  for (const line of card) expect(visibleWidth(line)).toBeLessThanOrEqual(60);
});

test("an expanded diff card shows every line", () => {
  const diff = ["+one", "+two", "+three", "+four", "+five"].join("\n");
  const card = renderDiffCard({ file: "x.ts", diff, added: 5, removed: 0 }, 60, 2, true);
  const text = card.join("\n");
  expect(text).toContain("five");
  expect(text).not.toContain("full diff");
});
