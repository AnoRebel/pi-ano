import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Chain, fill, loadWorkflows, parseWorkflow, steps, type ChainDeps, type ChainRecord } from "../src/workflows.ts";
import { loadTemplates, resolveRole } from "../src/templates.ts";
import type { RunRecord, Task } from "../src/types.ts";
import { deferred, temp, until } from "./helpers.ts";

test("steps group by step number; unnumbered tasks follow the one before; at most 4 run in parallel", () => {
  const plan = steps([{ task: "a", mode: "inspect" }, { task: "b", mode: "inspect" }, { task: "c", mode: "inspect", step: 2 }, { task: "d", mode: "inspect", step: 2 }, { task: "e", mode: "inspect" }]);
  assert.deepEqual(plan.map(group => group.map(task => task.task)), [["a"], ["b", "c", "d"], ["e"]]);
  assert(plan.flat().every(task => !("step" in task)));
  assert.throws(() => steps(Array(5).fill({ task: "x", mode: "inspect", step: 1 })), /at most 4/);
});

test("handoff text: {input} and {previous} are filled; a later step without {previous} gets it appended", () => {
  assert.equal(fill("Map {input}", "auth", undefined), "Map auth");
  assert.equal(fill("Plan {input} from {previous}", "auth", "notes"), "Plan auth from notes");
  assert.equal(fill("Review", undefined, "notes"), "Review\n\n## Previous step\n\nnotes");
  assert.equal(fill("First {previous}", undefined, undefined), "First ");
});

function fakeDeps(outcome: (task: Task) => Partial<RunRecord> = () => ({ state: "completed" })) {
  const launched: Task[][] = [];
  const finished: ChainRecord[] = [];
  const stopped: string[] = [];
  const records = new Map<string, RunRecord>();
  const gates = new Map<string, ReturnType<typeof deferred<void>>>();
  let next = 0;
  const deps: ChainDeps = {
    async launch(tasks) {
      launched.push(tasks);
      return tasks.map(task => {
        const id = `run-${++next}`;
        records.set(id, { id, agent: task.template ?? "inline", state: "completed", reportPath: `/reports/${id}.md`, ...outcome(task) } as RunRecord);
        gates.set(id, deferred<void>());
        if (!task.task.includes("hold")) gates.get(id)!.resolve();
        return id;
      });
    },
    async settled(id) { await gates.get(id)!.promise; return records.get(id)!; },
    async stop(id) { stopped.push(id); records.get(id)!.state = "cancelled"; gates.get(id)!.resolve(); },
    async read(file) { return `report of ${path.basename(file, ".md")}`; },
    changed() {},
    finished: chain => finished.push(chain),
  };
  return { deps, launched, finished, stopped, gates };
}

test("a chain runs steps in order, fans out within a step and hands every report to the next step", async () => {
  const f = fakeDeps();
  const chain = new Chain("review", [
    { task: "Correctness of {input}", template: "reviewer", step: 1 },
    { task: "Tests of {input}", template: "reviewer", step: 1 },
    { task: "Merge:\n{previous}", template: "reviewer", step: 2 },
  ], f.deps, "auth");
  await chain.started;
  const done = await chain.done;
  assert.equal(done.state, "completed");
  assert.deepEqual(f.launched.map(group => group.length), [2, 1]);
  assert.equal(f.launched[0]![0]!.task, "Correctness of auth");
  assert.equal(f.launched[1]![0]!.task, "Merge:\n### reviewer\n\nreport of run-1\n\n### reviewer\n\nreport of run-2");
  assert.deepEqual(done.runs, ["run-1", "run-2", "run-3"]);
  assert.deepEqual(done.reportPaths, ["/reports/run-3.md"]);
  assert.equal(f.finished.length, 1, "the chain wakes the agent once");
});

test("a failed step stops the chain; later steps never launch", async () => {
  const f = fakeDeps(task => task.task === "b" ? { state: "failed", error: "boom" } : { state: "completed" });
  const chain = new Chain("c", [{ task: "a", mode: "inspect", step: 1 }, { task: "b", mode: "inspect", step: 1 }, { task: "c", mode: "inspect", step: 2 }], f.deps);
  const done = await chain.done;
  assert.equal(done.state, "failed");
  assert.match(done.error!, /Step 1: inline failed: boom \(run run-2\)/);
  assert.equal(f.launched.length, 1);
});

test("stopping a chain stops its live runs; a chain that never launched rejects started and sends no wake-up", async () => {
  const f = fakeDeps();
  const chain = new Chain("c", [{ task: "hold", mode: "inspect" }, { task: "never", mode: "inspect" }], f.deps);
  await chain.started;
  await until(() => f.launched.length === 1);
  await chain.stop();
  const done = await chain.done;
  assert.equal(done.state, "cancelled");
  assert.deepEqual(f.stopped, ["run-1"]);
  assert.equal(f.launched.length, 1);

  const broken = fakeDeps();
  broken.deps.launch = async () => { throw new Error("Unknown template 'nope'"); };
  const failed = new Chain("c", [{ task: "x", template: "nope" }], broken.deps);
  await assert.rejects(failed.started, /Unknown template/);
  await failed.done;
  assert.equal(broken.finished.length, 0);
});

test("saved workflows: built-ins ship, user and project files override by name, broken ones are disclosed", async t => {
  const root = await temp(t);
  const agent = path.join(root, "agent"), repo = path.join(root, "repo");
  const builtin = await loadWorkflows(agent, repo, true);
  assert.deepEqual([...builtin.workflows.keys()].sort(), ["implement", "review"]);
  assert.deepEqual(steps(builtin.workflows.get("review")!.tasks).map(group => group.length), [3, 1], "review fans out to three, then merges");
  assert.equal(steps(builtin.workflows.get("implement")!.tasks).length, 4);
  await mkdir(path.join(agent, "subagent-workflows"), { recursive: true });
  await mkdir(path.join(repo, ".pi", "subagent-workflows"), { recursive: true });
  await writeFile(path.join(agent, "subagent-workflows", "review.md"), "---\nname: review\ndescription: Mine\ntasks:\n  - template: reviewer\n    task: Review {input}\n---\n");
  await writeFile(path.join(repo, ".pi", "subagent-workflows", "triage.md"), "---\nname: triage\ndescription: Project\ntasks:\n  - mode: inspect\n    task: Triage {input}\n---\n");
  await writeFile(path.join(repo, ".pi", "subagent-workflows", "bad.md"), "---\nname: bad\ndescription: x\ntasks: []\n---\n");
  const loaded = await loadWorkflows(agent, repo, true);
  assert.equal(loaded.workflows.get("review")!.description, "Mine");
  assert(loaded.workflows.has("triage"));
  assert.match(loaded.skipped[0]!.error, /1–16 tasks/);
  assert(!(await loadWorkflows(agent, repo, false)).workflows.has("triage"), "untrusted projects contribute no workflows");
  assert.throws(() => parseWorkflow("---\nname: x\ndescription: d\ntasks:\n  - task: no mode\n---\n", "/w/x.md"), /needs mode/);
  assert.throws(() => parseWorkflow("---\nname: y\ndescription: d\ntasks:\n  - mode: inspect\n    task: t\n---\n", "/w/x.md"), /match filename/);
});

test("built-in agents load beneath user templates; profiles override model, tools and limits", async t => {
  const root = await temp(t);
  const agent = path.join(root, "agent");
  const { templates } = await loadTemplates(agent, root, false, { builtin: true });
  assert.deepEqual([...templates.keys()].sort(), ["delegate", "designer", "evidence-auditor", "oracle", "planner", "researcher", "reviewer", "scout", "worker"]);
  assert.equal(templates.get("scout")!.mode, "inspect");
  assert.equal(templates.get("worker")!.mode, "edit");
  await mkdir(path.join(agent, "subagent-templates"), { recursive: true });
  await writeFile(path.join(agent, "subagent-templates", "scout.md"), "---\nname: scout\ndescription: Mine\nmode: inspect\nmaxTurns: 9\n---\nMy scout\n");
  const mine = await loadTemplates(agent, root, false, { builtin: true });
  assert.equal(mine.templates.get("scout")!.prompt, "My scout");
  const role = resolveRole({ task: "x", template: "scout" }, mine.templates, new Map(), undefined, { scout: { model: "p/fast", tools: ["read", "grep"], maxTokens: 1000 } });
  assert.equal(role.model, "p/fast");
  assert.deepEqual(role.tools, ["read", "grep"]);
  assert.equal(role.maxTurns, 9);
  assert.equal(role.maxTokens, 1000);
  const runtime = await loadTemplates(agent, root, false, { builtin: true, runtime: new Map([["planner", { name: "planner", description: "ext", mode: "inspect", prompt: "ext", source: "runtime" }]]) });
  assert.equal(runtime.templates.get("planner")!.source, "runtime", "runtime agents from other extensions replace built-ins");
});
