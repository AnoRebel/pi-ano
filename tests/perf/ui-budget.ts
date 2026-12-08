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

const fakeTui = {
  terminal: { rows: 50, columns: 200 },
  requestRender() {},
  render: (width: number) => Array.from({ length: 48 }, (_, row) => `transcript row ${row}`.padEnd(width, ".")),
};
const pane = mountPane(fakeTui, (width) => stack.render(panelData, width), { width: 40, side: "right" });

const results = [
  measure("diff card, cold (parse + render 200)", () => new DiffView(patch, "src/file.ts", "edit", false, appearance, highlighter, () => {}).render(200)),
  measure("diff card, cached render(200)", () => cachedDiff.render(200)),
  measure(`read groups, ${SESSION_CALLS} labels`, () => {
    for (let index = 0; index < SESSION_CALLS; index += 1) readCallText(reads.groupFor(`r${index}`), readItemFromArgs(`r${index}`, {}));
  }),
  measure("panels.render(40)", () => stack.render(panelData, 40)),
  measure("pane.render(200)", () => fakeTui.render(200)),
];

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
