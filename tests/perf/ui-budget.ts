/**
 * Render budget harness. Run with `bun run perf`.
 * Measures the UI's hot paths on the current runtime; the Pi-Bolt non-JIT run
 * is recorded in docs/verification.md.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createPanelStack, PANEL_ORDER } from "../../packages/ui/src/panels/stack";
import { createTranscript } from "../../packages/ui/src/transcript/group";
import { mountPane } from "../../packages/ui/src/pane/adapter";
import { contextPanel, todosPanel, subagentsPanel } from "../../packages/ui/src/panels/data";

const BUDGET_MS = 12;
const SAMPLE_ITERATIONS = 200;
const SESSION_CALLS = 3000;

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

const transcript = createTranscript();
for (let index = 0; index < SESSION_CALLS; index += 1) {
  transcript.start({ id: `c${index}`, name: index % 7 === 0 ? "bash" : "read" });
  transcript.finish(`c${index}`, { status: index % 41 === 0 ? "failed" : "done", durationMs: 120, exitCode: index % 41 === 0 ? 1 : undefined, errorLine: index % 41 === 0 ? "test failed" : undefined });
  if (index % 4 === 0) transcript.breakGroup();
}
transcript.toggle(transcript.groups()[transcript.groups().length - 1]!.id);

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
  measure("transcript.render(200)", () => transcript.render(200)),
  measure("panels.render(40)", () => stack.render(panelData, 40)),
  measure("pane.render(200)", () => fakeTui.render(200)),
];

pane.dispose();

const failed = results.filter((result) => result.p95 > BUDGET_MS);
const lines = [
  "# Performance",
  "",
  "Render budget for the UI hot paths. Budget: **p95 ≤ 12 ms** per render; idle CPU must stay ~0 (no timers).",
  "",
  "| Path | p95 (ms) |",
  "|---|---:|",
  ...results.map((result) => `| \`${result.label}\` | ${result.p95} |`),
  "",
  `Fixture: ${SESSION_CALLS} transcript calls in ${transcript.groups().length} groups, 9 panels expanded, 200×50 terminal, ${SAMPLE_ITERATIONS} samples.`,
  "",
  "Run: `bun run perf`.",
  "",
];
// CI only checks the budget; `bun run perf:doc` records the numbers in the docs
if (process.argv.includes("--write")) {
  mkdirSync("docs", { recursive: true });
  writeFileSync(join("docs", "performance.md"), lines.join("\n"));
}

for (const line of lines) console.log(line);
if (failed.length > 0) {
  console.error(`budget exceeded: ${failed.map((result) => `${result.label} ${result.p95}ms`).join(", ")}`);
  process.exit(1);
}
