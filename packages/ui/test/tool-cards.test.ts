import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { mainColumn, COLUMN_LEASE_KEY } from "@anorebel/pi-ano-shared";
import { installToolCards, WriteSnapshots, diffRenderers, readRenderers, writeDiff } from "../src/transcript/tools";
import { ReadGrouper, readItemFromArgs } from "../src/transcript/read-group";
import { DiffView } from "../src/transcript/diff-view";
import type { DiffHighlighter } from "../src/transcript/diff-highlight";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-ui-cards-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete (globalThis as Record<symbol, unknown>)[COLUMN_LEASE_KEY];
});

const theme: any = { fg: (_role: string, text: string) => text, bold: (text: string) => text, name: "dark" };
const pending = { tokens: () => new Promise(() => {}), repaint: async () => {} } as unknown as DiffHighlighter;
function fakePi(withRenderers = true) {
  const tools: unknown[] = [];
  const resolvers: Function[] = [];
  const pi: any = {
    registerTool: (tool: unknown) => tools.push(tool),
    on() {},
    ...(withRenderers ? { registerToolRenderer: (resolver: Function) => resolvers.push(resolver) } : {}),
  };
  return { pi, tools, resolvers };
}

test("cards are renderers only: Pi's tools are never re-registered", () => {
  const { pi, tools, resolvers } = fakePi();
  let enabled = true;
  expect(installToolCards(pi, () => "catppuccin-mocha", () => enabled)).toBe(true);
  expect(tools).toEqual([]);
  expect(resolvers).toHaveLength(1);
  const base = { renderShell: "default" };
  const resolve = (name: string) => resolvers[0]!(name, () => base);
  for (const name of ["read", "edit", "write"]) {
    const renderers = resolve(name);
    expect(renderers).not.toBe(base);
    expect(Object.keys(renderers).sort()).toEqual(["renderCall", "renderResult", "renderShell"]);
  }
  expect(resolve("bash")).toBe(base);
  // the toggle applies to the next resolution, without /reload
  enabled = false;
  expect(resolve("edit")).toBe(base);
});

test("hosts without registerToolRenderer keep Pi's cards", () => {
  const { pi, tools } = fakePi(false);
  expect(installToolCards(pi, () => "system")).toBe(false);
  expect(tools).toEqual([]);
});

test("consecutive reads collapse into the first card; followers render nothing", () => {
  const grouper = new ReadGrouper();
  const read = readRenderers(grouper);
  for (const [id, path] of [["a", "src/a.ts"], ["b", "src/b.ts"], ["c", "src/c.ts"]] as const) grouper.seeRead(readItemFromArgs(id, { path }));
  const context = (id: string): any => ({ toolCallId: id, invalidate() {}, isError: false, lastComponent: undefined, args: {} });
  const lead = read.renderCall!({ path: "src/a.ts" } as never, theme, context("a"));
  expect(lead.render(80).join("")).toContain("read 3 files");
  expect(read.renderCall!({ path: "src/b.ts" } as never, theme, context("b")).render(80)).toEqual([]);
  const expanded = read.renderResult!({ content: [] } as never, { expanded: true, isPartial: false }, theme, context("a"));
  expect(expanded.render(80).join("\n")).toContain("src/c.ts");
  grouper.seeOther();
  grouper.seeRead(readItemFromArgs("d", { path: "src/d.ts", offset: 10, limit: 5 }));
  expect(read.renderCall!({} as never, theme, context("d")).render(80).join("")).toContain("src/d.ts:10-14");
});

test("an edit renders a diff card that fits the main column beside the sidebar lease", () => {
  const { edit } = diffRenderers(() => "tokyo-night", pending, new WriteSnapshots());
  const patch = writeDiff("const a = 1;\nconst b = 2;\n", "const a = 1;\nconst b = 3;\n").patch!;
  const result: any = { content: [{ type: "text", text: "ok" }], details: { patch, diff: "" } };
  const context: any = { toolCallId: "e1", invalidate() {}, isError: false, lastComponent: undefined, args: { path: "src/x.ts" }, state: {} };
  const card = edit.renderResult!(result, { expanded: false, isPartial: false }, theme, context);
  expect(card).toBeInstanceOf(DiffView);
  // the lease takes 30 of 120 columns; Pi renders the transcript at the remaining width
  (globalThis as Record<symbol, unknown>)[COLUMN_LEASE_KEY] = { side: "right", columns: () => 30 };
  const width = mainColumn(120).columns;
  const lines = card.render(width);
  expect(lines[0]).toContain("+1 -1");
  for (const line of lines) expect(visibleWidth(line)).toBe(width);
  // the same patch reuses the previous card (no re-parse, no re-highlight)
  expect(edit.renderResult!(result, { expanded: false, isPartial: false }, theme, { ...context, lastComponent: card })).toBe(card);
});

test("a write diffs against the snapshot taken before it ran", async () => {
  const snapshots = new WriteSnapshots();
  const { write } = diffRenderers(() => "catppuccin-latte", pending, snapshots);
  const file = join(dir, "notes.md");
  writeFileSync(file, "one\ntwo\n");
  await snapshots.take("w1", "notes.md", dir);
  const context: any = { toolCallId: "w1", invalidate() {}, isError: false, lastComponent: undefined, args: { path: "notes.md", content: "one\nthree\n" }, state: {} };
  const card = write.renderResult!({ content: [{ type: "text", text: "Wrote" }] } as never, { expanded: false, isPartial: false }, theme, context);
  expect(card).toBeInstanceOf(DiffView);
  const text = card.render(80).join("\n");
  expect(text).toContain("+1 -1");
  expect(text).toContain("hree");
  // a write with no snapshot (an old session) keeps Pi's text
  const plain = write.renderResult!({ content: [{ type: "text", text: "Wrote 3 bytes" }] } as never, { expanded: false, isPartial: false }, theme, { ...context, toolCallId: "w2", state: {} });
  expect(plain.render(80).join("")).toContain("Wrote 3 bytes");
});

test("diff text cannot carry terminal control sequences", () => {
  const patch = writeDiff("", "evil\x1b]52;c;AAAA\x07\n").patch!;
  const view = new DiffView(patch, "x.txt", "write", false, { theme: "github-dark", splitMinWidth: 100, colors: { fg: "#ffffff", contextBg: "#000000", addBg: "#002200", removeBg: "#220000", addWordBg: "#004400", removeWordBg: "#440000", lineNumberFg: "#888888", borderFg: "#444444", headerFg: "#8888ff" } }, pending, () => {});
  const text = view.render(80).join("\n");
  expect(text).not.toContain("\x1b]52");
  expect(text).toContain("\\x1b]52");
});
