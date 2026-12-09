import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseConfig } from "../src/config.ts";
import { atomicWrite, type Job, type RunnerStatus } from "../src/detached.ts";
import { runJob } from "../src/runner.ts";
import { Chain, loadWorkflows, type ChainDeps, type ChainRecord } from "../src/workflows.ts";
import { typescriptLoads } from "../src/scripts.ts";
import type { RunRecord, Task } from "../src/types.ts";
import { temp } from "./helpers.ts";

function deps(outcome: (task: Task) => Partial<RunRecord> = () => ({ state: "completed" }), ask?: ChainDeps["ask"]) {
  const launched: Task[][] = [];
  const finished: ChainRecord[] = [];
  const stopped: string[] = [];
  const records = new Map<string, RunRecord>();
  const reports = new Map<string, string>();
  let next = 0;
  const value: ChainDeps = {
    async launch(tasks) {
      launched.push(tasks);
      return tasks.map(task => {
        const id = `run-${++next}`;
        const extra = outcome(task);
        records.set(id, { id, agent: task.template ?? "inline", state: "completed", reportPath: `/reports/${id}.md`, ...extra } as RunRecord);
        reports.set(`/reports/${id}.md`, (extra as { report?: string }).report ?? `report of ${id}: ${task.task}`);
        return id;
      });
    },
    async settled(id) { return records.get(id)!; },
    async stop(id) { stopped.push(id); },
    async read(file) { return reports.get(file) ?? ""; },
    changed() {},
    finished: chain => finished.push(chain),
    ...(ask ? { ask } : {}),
  };
  return { deps: value, launched, finished, stopped };
}

async function script(t: Parameters<typeof temp>[0], name: string, body: string): Promise<string> {
  const dir = path.join(await temp(t), "subagent-workflows");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await writeFile(file, body);
  return file;
}

test("a script drives runs: run, parallel and chain launch through the chain's launcher, and its return value is the output", async t => {
  const file = await script(t, "triage.mjs", `
    export const description = "Triage a bug";
    export default async function (wf) {
      const scan = await wf.run({ template: "scout", task: "Map " + wf.input });
      const reviews = await wf.parallel([{ template: "reviewer", task: "A" }, { mode: "inspect", task: "B" }]);
      const steps = await wf.chain([{ mode: "inspect", task: "first" }, { mode: "inspect", task: "second: {previous}" }]);
      return { scan: scan.report, ok: reviews.every(r => r.ok), last: steps[1].report };
    }`);
  const f = deps();
  const chain = new Chain("triage", [], f.deps, "auth", { script: { file, timeoutMs: 30_000 } });
  await chain.started;
  const done = await chain.done;
  assert.equal(done.state, "completed", done.error);
  assert.deepEqual(f.launched.map(group => group.map(task => task.task)), [["Map auth"], ["A", "B"], ["first"], ["second: report of run-4: first"]]);
  assert.deepEqual(done.runs, ["run-1", "run-2", "run-3", "run-4", "run-5"]);
  assert.deepEqual(JSON.parse(done.output!), { scan: "report of run-1: Map auth", ok: true, last: "report of run-5: second: report of run-4: first" });
  assert.equal(f.finished.length, 1, "a script wakes the agent once");
});

test("a script cannot widen a child: tasks are validated like chain tasks, and an uncaught rejection fails the workflow", async t => {
  const file = await script(t, "wide.mjs", `export default async wf => { await wf.run({ mode: "edit", tools: ["rm"], task: "x" }); }`);
  const f = deps();
  const chain = new Chain("wide", [], f.deps, undefined, { script: { file, timeoutMs: 30_000 } });
  const done = await chain.done;
  assert.equal(done.state, "failed");
  assert.match(done.error!, /wide.*unsupported field 'tools'/s);
  assert.equal(f.launched.length, 0);
  assert.equal(f.finished.length, 1, "a script that started reports its failure");
});

test("gate reruns the work with the review until the reviewer passes it; ask goes to the person, or fails without one", async t => {
  const file = await script(t, "gated.mjs", `export default async wf => {
    const answer = await wf.ask("Which?", ["a", "b"]);
    const work = await wf.gate({ template: "worker", task: "Do " + answer }, { loops: 1 });
    return work.report;
  }`);
  let reviews = 0;
  const f = deps(task => task.template === "reviewer" ? { report: ++reviews === 1 ? "VERDICT: FAIL missing test" : "VERDICT: PASS" } : {},
    async (question, options) => { assert.equal(question, "Which?"); assert.deepEqual(options, ["a", "b"]); return "b"; });
  const done = await new Chain("gated", [], f.deps, undefined, { script: { file, timeoutMs: 30_000 } }).done;
  assert.equal(done.state, "completed", done.error);
  assert.deepEqual(f.launched.map(group => group[0]!.template), ["worker", "reviewer", "worker", "reviewer"]);
  assert.match(f.launched[2]![0]!.task, /^Do b\n\n## Review of your last attempt[\s\S]*missing test/);
  assert.equal(done.verdict, "pass");
  const lone = await new Chain("gated", [], deps().deps, undefined, { script: { file, timeoutMs: 30_000 } }).done;
  assert.equal(lone.state, "failed");
  assert.match(lone.error!, /No one can answer/);
});

test("script errors fail the workflow with a readable report: syntax, a missing export, a throw, a timeout", async t => {
  const syntax = await script(t, "broken.mjs", "export default async wf => { return (; }");
  const first = new Chain("broken", [], deps().deps, undefined, { script: { file: syntax, timeoutMs: 30_000 } });
  await assert.rejects(first.started, /broken\.mjs.*SyntaxError/s);
  assert.equal((await first.done).state, "failed");
  const empty = await script(t, "empty.mjs", "export const description = 'x';");
  await assert.rejects(new Chain("empty", [], deps().deps, undefined, { script: { file: empty, timeoutMs: 30_000 } }).started, /default function/);
  const thrown = await script(t, "throws.mjs", "export default async () => { throw new Error('bad input'); }");
  const done = await new Chain("throws", [], deps().deps, undefined, { script: { file: thrown, timeoutMs: 30_000 } }).done;
  assert.equal(done.state, "failed");
  assert.match(done.error!, /Workflow script throws.*bad input/s);
  const spin = await script(t, "spin.mjs", "export const timeoutMs = 1000; export default () => { for (;;) {} }");
  const started = Date.now();
  const spun = await new Chain("spin", [], deps().deps, undefined, { script: { file: spin, timeoutMs: 30_000 } }).done;
  assert.equal(spun.state, "failed");
  assert.match(spun.error!, /timed out after 1s/);
  assert(Date.now() - started < 10_000, "a busy script is terminated at its deadline");
});

test("stopping a script chain ends the script and stops its live runs", async t => {
  const file = await script(t, "hold.mjs", "export default async wf => { await wf.run({ mode: 'inspect', task: 'x' }); await new Promise(() => {}); }");
  const f = deps();
  const chain = new Chain("hold", [], f.deps, undefined, { script: { file, timeoutMs: 30_000 } });
  await chain.started;
  while (!f.launched.length) await new Promise(resolve => setTimeout(resolve, 5));
  await chain.stop();
  const done = await chain.done;
  assert.equal(done.state, "cancelled");
});

test("the detached runner runs a workflow script from its job; ask fails there because no one can answer", async t => {
  const root = await temp(t);
  const file = await script(t, "detached.mjs", `export default async wf => {
    try { await wf.ask("Now?"); } catch (error) { return "ran: " + wf.input + "; " + error.message; }
  }`);
  const id = randomUUID(), dir = path.join(root, "runners", id);
  const job: Job = { version: 1, id, kind: "chain", project: root, cwd: root, owner: "s", createdAt: new Date().toISOString(),
    deadline: new Date(Date.now() + 60_000).toISOString(), link: { thinking: "off", scoped: [], extensions: [] }, config: parseConfig(undefined),
    tasks: [], name: "detached", input: "job input", script: file };
  atomicWrite(path.join(dir, "job.json"), job);
  await runJob(dir, { modelRegistry: undefined as never }, () => {}, root);
  const status = JSON.parse(readFileSync(path.join(dir, "runner.json"), "utf8")) as RunnerStatus;
  assert.equal(status.state, "done", status.error);
  assert.equal(status.chains[0]!.state, "completed", status.chains[0]!.error);
  assert.match(status.chains[0]!.output!, /^ran: job input; No one can answer here \(a detached/);
});

test("scripts load beside Markdown workflows: user scripts always, project scripts only in a trusted project", async t => {
  const root = await temp(t);
  const agent = path.join(root, "agent"), repo = path.join(root, "repo");
  await mkdir(path.join(agent, "subagent-workflows"), { recursive: true });
  await mkdir(path.join(repo, ".pi", "subagent-workflows"), { recursive: true });
  await writeFile(path.join(agent, "subagent-workflows", "fanout.mjs"), "export const description = 'Fan out';\nexport default async wf => 1;\n");
  await writeFile(path.join(agent, "subagent-workflows", "typed.ts"), "export const description: string = 'Typed';\nexport default async (wf: unknown) => 1;\n");
  await writeFile(path.join(repo, ".pi", "subagent-workflows", "local.js"), "export default async wf => 1;\n");
  await writeFile(path.join(repo, ".pi", "subagent-workflows", "twice.js"), "export default async wf => 1;\n");
  await writeFile(path.join(repo, ".pi", "subagent-workflows", "twice.md"), "---\nname: twice\ndescription: x\ntasks:\n  - mode: inspect\n    task: t\n---\n");
  const trusted = await loadWorkflows(agent, repo, true);
  assert.equal(trusted.workflows.get("fanout")!.description, "Fan out");
  assert.equal(trusted.workflows.get("fanout")!.script, path.join(agent, "subagent-workflows", "fanout.mjs"));
  assert.equal(trusted.workflows.get("typed")?.description, typescriptLoads() ? "Typed" : undefined);
  assert.equal(trusted.workflows.get("local")!.description, "Workflow script");
  assert(!trusted.workflows.has("twice"), "two files with one name in a folder are both refused");
  assert.match(trusted.skipped.map(item => item.error).join("\n"), /more than one file is named 'twice'/);
  const untrusted = await loadWorkflows(agent, repo, false);
  assert(untrusted.workflows.has("fanout"));
  assert(!untrusted.workflows.has("local"), "project scripts are code from the repo: off until Pi trusts the project");
});
