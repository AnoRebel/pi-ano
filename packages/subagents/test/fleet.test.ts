import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fleetRows, mainColumn, threadOverlay } from "../src/fleet.ts";
import { parseCommand } from "../src/inspect.ts";
import { recordedRuns, RUN_ENTRY } from "../src/index.ts";
import { doctor } from "../src/doctor.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";
import type { RunRecord } from "../src/types.ts";
import type { ChainRecord } from "../src/workflows.ts";
import { temp } from "./helpers.ts";

const run = (id: string, extra: Partial<RunRecord> = {}): RunRecord => ({
  id, owner: "s", agent: "scout", mode: "inspect", task: "t", cwd: "/r", workspace: "/r", model: "p/m", thinking: "off",
  state: "running", startedAt: "t", elapsedMs: 0, metadataPath: "/m", ...extra,
});

test("the fleet lists chains with their runs, then lone runs, nested runs beneath their parents", () => {
  const chain: ChainRecord = { id: "c1", name: "review", state: "running", step: 1, steps: 2, runs: ["a"], startedAt: "t" };
  const rows = fleetRows([run("a", { group: "c1" }), run("b", { group: "batch-1" }), run("n", { parent: "b", group: "batch-2" }), run("x", { group: "batch-1" })], [chain]);
  assert.deepEqual(rows.map(row => [row.id, row.depth]), [["c1", 0], ["a", 1], ["b", 0], ["n", 1], ["x", 0]]);
});

test("overlays stay out of the sidebar's column lease", () => {
  const key = Symbol.for("pi-ano.column-lease.v1");
  const global = globalThis as Record<symbol, unknown>;
  const before = global[key];
  try {
    assert.equal(threadOverlay().width, "100%");
    global[key] = { side: "left", columns: () => 30 };
    assert.deepEqual(mainColumn(100), { columns: 70, offsetX: 15 });
    const columns = process.stdout.columns ?? 80;
    const left = threadOverlay();
    assert.equal(left.width, columns - Math.min(30, columns - 20));
    assert.equal((left as { col?: number }).col, Math.min(30, columns - 20));
    global[key] = { side: "right", columns: () => 30 };
    assert.equal((threadOverlay() as { col?: number }).col, undefined);
  } finally { global[key] = before; }
});

test("/subagents parses fleet, doctor, cost and merge", () => {
  assert.deepEqual(parseCommand(""), { action: "list" });
  assert.deepEqual(parseCommand("fleet"), { action: "list" });
  assert.deepEqual(parseCommand("doctor"), { action: "doctor" });
  assert.deepEqual(parseCommand("cost"), { action: "cost" });
  assert.deepEqual(parseCommand("merge abcd1234 apply"), { action: "merge", id: "abcd1234", op: "apply" });
  assert.throws(() => parseCommand("merge abcd1234 squash"), /diff\|apply\|discard/);
});

test("session entries restore each owner's latest run record", () => {
  const entries = [
    { type: "custom", customType: RUN_ENTRY, data: run("a") },
    { type: "custom", customType: RUN_ENTRY, data: run("a", { state: "completed" }) },
    { type: "custom", customType: RUN_ENTRY, data: run("b", { owner: "other" }) },
    { type: "custom", customType: "something-else", data: run("c") },
    { type: "message" },
  ];
  assert.deepEqual(recordedRuns(entries, "s").map(record => [record.id, record.state]), [["a", "completed"]]);
});

test("doctor reports configuration, agents, workflows, git, artifacts and unmerged worktrees", async t => {
  const root = await temp(t);
  const lines = await doctor({
    agentDir: path.join(root, "agent"), cwd: root, mode: "tui", config: { ...DEFAULT_CONFIG, agents: { worker: { model: "p/m" } } },
    artifacts: path.join(root, "agent", "pi-ano", "subagents"), relay: [], parked: 0, templates: { builtin: true },
    runs: [run("r1", { state: "completed", worktree: { path: "/w", branch: "pi-subagent/abc", base: "0", repo: "/r" } })],
  });
  const text = lines.join("\n");
  assert.match(text, /^ok   Pi 1\./m);
  assert.match(text, /depth 2/);
  assert.match(text, /profiles: worker/);
  assert.match(text, /9 agents \(/);
  assert.match(text, /preferred skills for worker: none found; missing \(skipped\) test-driven-development, verification-before-completion, systematic-debugging/);
  assert.match(text, /LSP checks of edit runs \(5000 ms.*typescript/);
  const skill = path.join(root, "tdd", "SKILL.md");
  await mkdir(path.dirname(skill), { recursive: true });
  await writeFile(skill, "---\nname: test-driven-development\ndescription: Use when implementing\n---\nBody\n");
  const found = (await doctor({
    agentDir: path.join(root, "agent"), cwd: root, mode: "tui", config: { ...DEFAULT_CONFIG, lsp: { ...DEFAULT_CONFIG.lsp, enabled: false }, agents: { reviewer: { skills: [] } } },
    artifacts: path.join(root, "agent", "pi-ano", "subagents"), relay: [], parked: 0, templates: { builtin: true }, runs: [],
    skills: new Map([["test-driven-development", skill]]),
  })).join("\n");
  assert.match(found, /preferred skills for worker: found test-driven-development \(listing ≈ \d+ tokens per child\); missing \(skipped\) verification-before-completion/);
  assert.match(found, /skills for reviewer: set by its profile \(none\)/);
  assert.match(found, /LSP checks of edit runs: off/);
  assert.match(text, /2 workflows/);
  assert.match(text, /not trusted: .*workflow scripts there are code from the repository/);
  assert.match(text, /workflow scripts: \.js and \.mjs, \.ts (too|not on this runtime)/);
  assert.match(text, /prompt shortcuts: on/);
  assert.match(text, /automode is not loaded: sub-agents run without approvals/);
  assert.match(text, /worktree\(s\) not merged/);
  assert.doesNotMatch(text, /legacy minimalSubagents|can be deleted/);
  await mkdir(path.join(root, "agent", "minimal-subagents"), { recursive: true });
  const broken = await doctor({ agentDir: path.join(root, "agent"), cwd: root, mode: "print", config: new Error("bad maxDepth"), legacy: true,
    artifacts: path.join(root, "agent", "pi-ano", "subagents"), relay: ["/carrier.js"], parked: 1, templates: {}, runs: [] });
  assert.match(broken.join("\n"), /fail subagents config: bad maxDepth/);
  assert.match(broken.join("\n"), /launches wait for their results/);
  assert.match(broken.join("\n"), /warn legacy minimalSubagents settings; move them to pi-ano\/subagents\.json/);
  assert.match(broken.join("\n"), /minimal-subagents is no longer used and can be deleted/);
});

test("x clears a finished run, asks before stopping a live one, X clears every finished run", async () => {
  const { FleetView } = await import("../src/fleet.ts");
  const { HumanState } = await import("../src/presentation.ts");
  const runs = [run("a", { state: "completed" }), run("b"), run("c", { state: "failed" })];
  const state = new HumanState(), stopped: string[] = [];
  const tui = { requestRender() {}, terminal: { rows: 30 } } as never;
  const theme = { fg: (_: string, text: string) => text } as never;
  const view = new FleetView(tui, theme, {
    runs: () => runs, chains: () => [], open() {}, async resume() {}, subscribe: () => () => {},
    async stop(id) { stopped.push(id); const live = runs.find(item => item.id === id)!; live.state = "stopped"; },
    dismiss(ids) { for (const id of ids) state.dismissed.add(id); },
  }, state, () => {});
  view.handleInput("x");                                    // a: finished
  assert.deepEqual([...state.dismissed], ["a"]);
  view.handleInput("x");                                    // b: live, now first row
  assert.deepEqual(stopped, []);
  view.handleInput("n");                                    // any other key keeps it
  assert.deepEqual(stopped, []);
  view.handleInput("x"); view.handleInput("y");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(stopped, ["b"]);
  assert.ok(state.dismissed.has("b"));
  view.handleInput("X");
  assert.deepEqual([...state.dismissed].sort(), ["a", "b", "c"]);
  assert.deepEqual(state.visible(runs), []);
  assert.deepEqual(parseCommand("clear"), { action: "clear" });
});
