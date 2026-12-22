import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { anonymised, councilSteps, describeEstimate, estimate, parseCouncilArgs, parseEvaluation, PURPOSES, repairTarget, scrub, type FusionState } from "../src/council.ts";
import { attestedMark, toolActivity, verifiedText, verifyAttestation, writeAttestation } from "../src/attest.ts";
import { FileArtifacts } from "../src/artifacts.ts";
import { DEFAULT_CONFIG, parseConfig } from "../src/config.ts";
import { RunManager } from "../src/runs.ts";
import { parseRequest, DESCRIPTION, Parameters } from "../src/tool.ts";
import { Chain, type ChainDeps, type ChainState } from "../src/workflows.ts";
import type { RunRecord, Task } from "../src/types.ts";
import { plan, temp } from "./helpers.ts";

const MEMBERS = ["openai/gpt-x", "anthropic/claude-y", "google/gemini-z"];

/** A chain host that answers each task with `reply` (undefined: the run fails). */
function scripted(reply: (task: Task) => string | undefined) {
  const launched: Task[] = [];
  const records = new Map<string, RunRecord>();
  const reports = new Map<string, string>();
  const saved: ChainState[] = [];
  let next = 0;
  const deps: ChainDeps = {
    async launch(tasks) {
      return tasks.map(task => {
        launched.push(task);
        const id = `run-${++next}`, report = reply(task);
        records.set(id, { id, agent: task.name ?? task.template ?? "inline", state: report === undefined ? "failed" : "completed",
          ...(report === undefined ? { error: "provider down" } : { reportPath: id }), metadataPath: `/meta/${id}` } as RunRecord);
        if (report !== undefined) reports.set(id, report);
        return id;
      });
    },
    async settled(id) { return records.get(id)!; },
    async stop() {},
    async read(file) { return reports.get(file)!; },
    changed() {},
    finished() {},
    save: state => saved.push(structuredClone(state)),
    status: id => records.get(id),
  };
  return { deps, launched, saved };
}
const role = (task: Task) => task.name ?? "";
/** Candidates name their model in the answer; the evaluator scores B lowest and flags it. */
const replies = (evaluation = '```json\n{"scores": {"A": 8, "B": 3, "C": 6}, "flag": "B", "critiques": {"B": "B misses the retry path."}}\n```') => (task: Task) => {
  if (role(task) === "council-evaluator") return `A is strongest.\n${evaluation}`;
  if (role(task) === "council-merger") return "Final: use the queue.";
  if (role(task).endsWith("-repair")) return "Revised answer with the retry path.";
  return `As ${task.model} (${task.model!.split("/")[1]}), I recommend the queue.`;
};

test("fusion: the blind evaluator sees answers by letter, never the members' names, models or run labels", async () => {
  const f = scripted(replies());
  const chain = new Chain("council", councilSteps("Which queue?", MEMBERS, "openai/judge", { purpose: "reason" }), f.deps);
  const done = await chain.done;
  assert.equal(done.state, "completed", done.error);
  const evaluator = f.launched.find(task => role(task) === "council-evaluator")!;
  const seen = `${evaluator.role}\n${evaluator.task}`;
  for (const name of [...MEMBERS, "gpt-x", "claude-y", "gemini-z", "openai", "anthropic", "council-1", "council-2"]) {
    assert.doesNotMatch(seen, new RegExp(name, "i"), `the evaluator must not see ${name}`);
  }
  assert.match(evaluator.task, /### Answer A[\s\S]*### Answer B[\s\S]*### Answer C/);
  assert.match(evaluator.task, /As \[model\] \(\[model\]\), I recommend the queue/);
  assert.doesNotMatch(evaluator.task, /\/meta\/|run-\d/, "no paths that lead to run records");
  // The person still sees who wrote which answer.
  assert.deepEqual(Object.values(done.fusion!.labels).sort(), ["council-1-gpt-x", "council-2-claude-y", "council-3-gemini-z"]);
});

test("fusion: the repair round is bounded to one retry of the flagged answer, and the merger gets the scores", async () => {
  const f = scripted(replies());
  const done = await new Chain("council", councilSteps("Which queue?", MEMBERS, "openai/judge", { purpose: "validate", repair: true }), f.deps).done;
  assert.equal(done.state, "completed", done.error);
  const repairs = f.launched.filter(task => role(task).endsWith("-repair"));
  assert.equal(repairs.length, 1, "one repair, never more");
  assert.equal(f.saved.at(-1)!.plan.filter(step => step.kind === "repair").length, 1);
  const flagged = done.fusion!.labels.B!;
  assert.equal(repairs[0]!.name, `${flagged}-repair`, "the flagged answer is the one retried");
  assert.equal(repairs[0]!.model, MEMBERS[Number(flagged.split("-")[1]) - 1], "by the same member");
  assert.match(repairs[0]!.task, /Which queue\?[\s\S]*## Your previous answer[\s\S]*critique of it\n\nB misses the retry path/);
  const merger = f.launched.find(task => role(task) === "council-merger")!;
  assert.match(merger.task, /Scores: A 8\/10, B 3\/10, C 6\/10/);
  assert.match(merger.task, /### Answer B \(revised after the evaluation\)\n\nRevised answer with the retry path/);
  assert.match(merger.task, /Answer B was revised after the evaluation; its score is from before the revision/);
  assert.match(merger.role!, /verdict: ready, ready with fixes, or not ready/, "the validate preset's merge instructions");
  assert.equal(merger.model, "openai/judge");
  assert.equal(done.stage, "candidates 3/3 · evaluated · repaired B · merged");
  assert.deepEqual(done.fusion!.scores, { A: 8, B: 3, C: 6 });
  assert.equal(done.fusion!.repaired, "B");
  assert.deepEqual(f.launched.map(role).map(name => name.replace(/^council-\d-.*-repair$/, "repair").replace(/^council-\d-.*/, "candidate")),
    ["candidate", "candidate", "candidate", "council-evaluator", "repair", "council-merger"]);
});

test("fusion: without repair, or when nothing is flagged and the scores tie, there is no repair round", async () => {
  for (const [options, evaluation] of [[{ purpose: "reason" as const }, undefined], [{ purpose: "reason" as const, repair: true }, '```json\n{"scores": {"A": 7, "B": 7, "C": 7}, "flag": null}\n```']] as const) {
    const f = scripted(replies(evaluation));
    const done = await new Chain("council", councilSteps("q", MEMBERS, undefined, options), f.deps).done;
    assert.equal(done.state, "completed");
    assert.equal(f.launched.filter(task => role(task).endsWith("-repair")).length, 0);
  }
});

test("fusion failures: a lost candidate is noted, a failed evaluation merges unscored, a failed merge keeps the answers", async () => {
  // One of three candidates fails: the council goes on with two.
  let f = scripted(task => task.model === "anthropic/claude-y" ? undefined : replies()(task));
  let done = await new Chain("council", councilSteps("q", MEMBERS, undefined, { purpose: "investigate" }), f.deps).done;
  assert.equal(done.state, "completed", done.error);
  assert.deepEqual(done.fusion!.notes, ["council-2-claude-y did not finish"]);
  assert.equal(done.stage, "candidates 2/3 · evaluated · merged");
  assert.match(f.launched.find(task => role(task) === "council-merger")!.task, /1 candidate did not finish/);
  // Two fail: too few answers; the one that finished is kept.
  f = scripted(task => task.model === "openai/gpt-x" ? replies()(task) : undefined);
  done = await new Chain("council", councilSteps("q", MEMBERS, undefined, { purpose: "investigate" }), f.deps).done;
  assert.equal(done.state, "failed");
  assert.match(done.error!, /Step 1: .* failed: provider down .*Kept 1 report so far \(reportPaths\)/);
  assert.deepEqual(done.reportPaths, ["run-1"]);
  assert.equal(done.stage, "candidates 1/3 · failed");
  // The evaluator fails: the merger weighs the answers itself.
  f = scripted(task => role(task) === "council-evaluator" ? undefined : replies()(task));
  done = await new Chain("council", councilSteps("q", MEMBERS, undefined, { purpose: "reason", repair: true }), f.deps).done;
  assert.equal(done.state, "completed", done.error);
  assert.match(f.launched.find(task => role(task) === "council-merger")!.task, /The evaluation failed or gave no scores/);
  assert.equal(done.stage, "candidates 3/3 · no scores · merged");
  // The merger fails: the chain fails clearly, and the three answers and the evaluation stay its reports.
  f = scripted(task => role(task) === "council-merger" ? undefined : replies()(task));
  done = await new Chain("council", councilSteps("q", MEMBERS, undefined, { purpose: "reason" }), f.deps).done;
  assert.equal(done.state, "failed");
  assert.match(done.error!, /council-merger failed.*Kept 4 reports so far/);
  assert.equal(done.reportPaths!.length, 4);
  assert.equal(done.stage, "candidates 3/3 · evaluated · merge failed");
});

test("fusion: a resumed chain keeps its answers and never adds a second repair", async () => {
  let fail = true;
  const f = scripted(task => role(task) === "council-merger" && fail ? undefined : replies()(task));
  const first = await new Chain("council", councilSteps("q", MEMBERS, undefined, { purpose: "reason", repair: true }), f.deps).done;
  assert.equal(first.state, "failed");
  fail = false;
  const restored = new Chain("council", [], f.deps, undefined, { state: f.saved.at(-1)! });
  const resumed = await restored.resume();
  assert.equal(resumed.state, "completed", resumed.error);
  assert.equal(f.launched.filter(task => role(task).endsWith("-repair")).length, 1);
  assert.equal(f.launched.filter(task => role(task).startsWith("council-") && /^council-\d/.test(role(task)) && !role(task).endsWith("-repair")).length, 3, "candidates are not asked again");
});

test("purpose presets: each has its own candidate, evaluator and merge instructions; research uses web search when installed", () => {
  const roles = PURPOSES.map(purpose => councilSteps("q", MEMBERS, undefined, { purpose }));
  for (const position of [0, 1, 2]) assert.equal(new Set(roles.map(steps => steps[position]!.tasks[0]!.role)).size, 4, "a distinct role per purpose");
  const [investigate, research, validate] = [roles[1]!, roles[2]!, roles[3]!];
  assert.match(investigate[0]!.tasks[0]!.role!, /cite every claim with file paths/);
  assert.match(investigate[1]!.tasks[0]!.role!, /evidence \(paths cited\)/);
  assert.match(validate[0]!.tasks[0]!.role!, /severity \(blocker, major, minor\)[\s\S]*change and run nothing/);
  assert.equal(research[0]!.tasks[0]!.mode, "inspect", "no search installed: read-only");
  assert.match(research[0]!.tasks[0]!.role!, /no web search tool here/);
  const searching = councilSteps("q", MEMBERS, undefined, { purpose: "research", search: true });
  assert.deepEqual([searching[0]!.tasks[0]!.template, searching[0]!.tasks[0]!.model, searching[0]!.tasks[0]!.mode], ["researcher", "openai/gpt-x", undefined]);
  assert.doesNotMatch(searching[0]!.tasks[0]!.role!, /no web search/);
  // An agent member keeps its own template; evaluator and merger models come from the options.
  const mixed = councilSteps("q", ["openai/gpt-x", "oracle"], "a/synth", { purpose: "reason", evaluator: "a/eval", merger: "a/merge" });
  assert.equal(mixed[0]!.tasks[1]!.template, "oracle");
  assert.deepEqual([mixed[1]!.tasks[0]!.model, mixed[2]!.tasks[0]!.model], ["a/eval", "a/merge"]);
  assert.deepEqual(councilSteps("q", MEMBERS, "a/synth", { purpose: "reason" }).slice(1).map(step => step.tasks[0]!.model), ["a/synth", "a/synth"]);
  // Without a purpose the council is unchanged: members, then the synthesis.
  const plain = councilSteps("q", MEMBERS, "a/synth");
  assert.deepEqual(plain.map(step => step.kind), [undefined, undefined]);
  assert.equal(plain[1]!.tasks[0]!.name, "council-synthesis");
});

test("evaluations parse leniently; the repair goes to the flagged answer, else the lowest below the best", () => {
  assert.deepEqual(parseEvaluation('x\n```json\n{"scores": {"Answer A": 9, "b": 12, "Z": 1}, "flag": "answer b", "critiques": {"B": " thin "}}\n```', ["A", "B"]),
    { scores: { A: 9, B: 10 }, critiques: { B: "thin" }, flag: "B" });
  assert.equal(parseEvaluation("no json here", ["A"]), undefined);
  assert.equal(parseEvaluation('```json\n{"scores": {}}\n```', ["A"]), undefined);
  assert.equal(repairTarget({ scores: { A: 9, B: 4, C: 6 }, critiques: {} }), "B");
  assert.equal(repairTarget({ scores: { A: 5, B: 5 }, critiques: {} }), undefined);
  assert.equal(repairTarget({ scores: { A: 9, B: 9 }, critiques: {}, flag: "A" }), "A");
  assert.equal(scrub("I am GPT-X via openai/gpt-x.", ["openai/gpt-x", "gpt-x"]), "I am [model] via [model].");
  assert.equal(scrub("gpt-xl is not gpt-x", ["gpt-x"]), "gpt-xl is not [model]", "whole names only");
  const config = parseConfig({ council: { members: ["a/b", "c/d"], evaluator: "e/f", merger: "g/h" } });
  assert.deepEqual([config.council.evaluator, config.council.merger], ["e/f", "g/h"]);
  assert.throws(() => parseConfig({ council: { evaluator: "oracle" } }), /evaluator must be a provider\/model id/);
  const state = { answers: [{ label: "B", agent: "x", index: 0, path: "/p", report: "y".repeat(20000) }, { label: "A", agent: "z", index: 1, path: "/q", report: "short" }] } as FusionState;
  const brief = anonymised(state.answers, []);
  assert(brief.indexOf("Answer A") < brief.indexOf("Answer B"), "answers in letter order");
  assert.match(brief, /\[clipped\]/);
});

test("the estimate covers the extra stages, and the command and tool take the options", () => {
  const price = (model: string) => model.startsWith("p/") ? { input: 1, output: 10 } : undefined;
  const plainValue = estimate("q", ["p/a", "p/b"], price, "p/s");
  const fused = estimate("q", ["p/a", "p/b"], price, "p/s", { repair: true });
  assert.deepEqual(fused.members.map(row => row.name), ["p/a", "p/b", "evaluation", "repair", "merge"]);
  assert(fused.usd > plainValue.usd, "evaluation, repair and merge cost more than one synthesis");
  assert.match(describeEstimate(fused), /for 2 answers, a blind evaluation, at most one repair and a merge/);
  assert.match(describeEstimate(estimate("q", ["p/a", "p/b"], price, "p/s", {})), /for 2 answers, a blind evaluation and a merge/);
  assert.match(describeEstimate(plainValue), /for 2 answers and a synthesis/);
  const evaluated = estimate("q", ["p/a", "p/b"], price, "p/s", { evaluator: "x/unpriced" });
  assert.deepEqual(evaluated.unpriced, ["x/unpriced"]);

  assert.deepEqual(parseCouncilArgs("--validate --repair is it ready?"), { question: "is it ready?", purpose: "validate", repair: true });
  assert.deepEqual(parseCouncilArgs("--repair why?"), { question: "why?", purpose: "reason", repair: true });
  assert.deepEqual(parseCouncilArgs("plain --question"), { question: "plain --question" });
  assert.throws(() => parseCouncilArgs("--fast q"), /Unknown option --fast/);
  assert.throws(() => parseCouncilArgs("--reason --validate q"), /Choose one purpose/);
  assert.throws(() => parseCouncilArgs("--research"), /Usage/);

  assert.deepEqual(parseRequest({ action: "council", input: "q", purpose: "research" }), { action: "council", input: "q", purpose: "research" });
  assert.deepEqual(parseRequest({ action: "council", input: "q", repair: true }), { action: "council", input: "q", purpose: "reason", repair: true });
  assert.throws(() => parseRequest({ action: "council", input: "q", purpose: "brainstorm" }), /purpose must be/);
  assert.deepEqual(parseRequest({ action: "run", tasks: [{ task: "t", mode: "inspect", attest: true }] }), { action: "run", tasks: [{ task: "t", mode: "inspect", attest: true }] });
  assert.deepEqual(parseRequest({ action: "status", id: "x", verify: true }), { action: "status", id: "x", verify: true });
  assert.throws(() => parseRequest({ action: "status", verify: true }), /needs the run's id/);
});

test("the subagent tool's description and schema stay within their token budget (711 before Fusion and attest)", () => {
  const tokens = Math.ceil(JSON.stringify({ name: "subagent", description: DESCRIPTION, parameters: Parameters }).length / 4);
  assert(tokens <= 711 + 120, `subagent tool ≈ ${tokens} tokens`);
  assert.match(DESCRIPTION, /purpose/);
  assert.match(DESCRIPTION, /attest:true/);
});

test("attestation: hashes of the report and transcript, tool counts and files; verify catches a changed report", async t => {
  const root = await temp(t);
  const dir = path.join(root, "run");
  mkdirSync(dir);
  const transcript = path.join(dir, "transcript.jsonl"), report = path.join(dir, "report.md");
  const call = (name: string, args: unknown) => JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", name, arguments: args }] } });
  writeFileSync(transcript, [call("read", { path: "src/a.ts" }), call("read", { path: "src/a.ts" }), call("edit", { path: "src/b.ts" }), call("bash", { command: "ls" }), "not json"].join("\n"));
  writeFileSync(report, "Done.\n");
  const record = { id: "r1", agent: "worker", task: "fix it", cwd: root, model: "p/m", thinking: "low", state: "completed", startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:01:00.000Z", metadataPath: path.join(dir, "run.json"), reportPath: report, sessionPath: transcript,
    usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0.01 } } as RunRecord;
  const written = await writeAttestation(record);
  assert.equal(written.path, path.join(dir, "attestation.json"));
  const saved = JSON.parse(readFileSync(written.path, "utf8"));
  assert.deepEqual(saved.tools, { read: 2, edit: 1, bash: 1 });
  assert.deepEqual(saved.files, { read: ["src/a.ts"], edited: ["src/b.ts"] });
  assert.deepEqual([saved.task, saved.model, saved.thinking, saved.state, saved.usage.output], ["fix it", "p/m", "low", "completed", 5]);
  assert.match(saved.report.sha256, /^[a-f0-9]{64}$/);
  assert.match(saved.transcript.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(await verifyAttestation(written), { ok: true, attestation: "match", report: "match", transcript: "match" });
  writeFileSync(report, "Done, honestly.\n");
  assert.deepEqual(await verifyAttestation(written), { ok: false, attestation: "match", report: "changed", transcript: "match" });
  writeFileSync(written.path, readFileSync(written.path, "utf8").replace(saved.report.sha256, "0".repeat(64)));
  assert.equal((await verifyAttestation(written)).attestation, "changed", "an edited attestation no longer matches its hash");
  assert.deepEqual(await verifyAttestation({}), { ok: false, attestation: "none", report: "none", transcript: "none" });
  assert.match(verifiedText(await verifyAttestation({})), /No attestation yet/);
  assert.deepEqual(await verifyAttestation({ path: path.join(dir, "gone.json"), sha256: "x" }), { ok: false, attestation: "missing", report: "none", transcript: "none" });
  assert.match(verifiedText(await verifyAttestation(written)), /Attestation check failed ✗ · attestation changed/);
  assert.equal(attestedMark(written), `attested ✓ sha256:${written.sha256.slice(0, 8)}…`);
  assert.deepEqual(toolActivity(""), { tools: {}, files: { read: [], edited: [] } });
});

test("a run with attest: true writes its attestation when it ends and returns the path and hash", async t => {
  const root = await temp(t);
  const store = new FileArtifacts(path.join(root, "runs"));
  const manager = new RunManager({ owner: "test-agent", config: { ...DEFAULT_CONFIG }, store });
  const task = { task: "Review", mode: "inspect" as const, attest: true };
  const prepared = plan(async () => ({ report: "Evidence report", toolErrors: 0 }), {
    spec: task,
    async start(context) {
      const file = path.join(context.directory, "transcript.jsonl");
      writeFileSync(file, JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", name: "grep", arguments: { path: "src" } }] } }) + "\n");
      context.transcript(file);
      return { prompt: async () => ({ report: "Evidence report", toolErrors: 0 }), steer: async () => "queued", followUp: async () => "queued", abort: async () => {}, dispose() {} };
    },
  });
  const [id] = await manager.launch([prepared]);
  const record = await manager.settledRecord(id!);
  assert.equal(record.state, "completed");
  assert.equal(record.attestation!.path, path.join(store.directory(id!), "attestation.json"));
  assert.match(record.attestation!.sha256!, /^[a-f0-9]{64}$/);
  assert.equal(JSON.parse(readFileSync(record.metadataPath, "utf8")).attestation.sha256, record.attestation!.sha256, "saved on the run's record");
  assert.equal((await verifyAttestation(record.attestation!)).ok, true);
  writeFileSync(record.reportPath!, "tampered\n");
  assert.equal((await verifyAttestation(record.attestation!)).report, "changed");
  // Without attest there is no attestation.
  const [other] = await manager.launch([plan()]);
  assert.equal((await manager.settledRecord(other!)).attestation, undefined);
});
