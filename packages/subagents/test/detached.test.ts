import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Background } from "../src/background.ts";
import { councilMembers, councilSteps, describeEstimate, estimate } from "../src/council.ts";
import { atomicWrite, claim, listRunners, piCommand, prune, runnerRuns, runnersRoot, type Job, type RunnerStatus } from "../src/detached.ts";
import { forkSeed, projectedBrief, settledPrefix } from "../src/fork.ts";
import { appendMemory, memoryFile, memoryPrompt, readMemory } from "../src/memory.ts";
import { listMissions, newMission, planStep, removeMission, saveMission, viewMission } from "../src/missions.ts";
import { createSchedule, fire, listSchedules, nextFire, parseEvery } from "../src/schedules.ts";
import { parseConfig } from "../src/config.ts";
import { parseRequest } from "../src/tool.ts";
import { parseCommand } from "../src/inspect.ts";
import { Chain, parsePlan, verdict, type ChainDeps, type ChainRecord, type ChainState } from "../src/workflows.ts";
import type { RunRecord, Task } from "../src/types.ts";
import type { Wake } from "../src/owner.ts";
import { temp } from "./helpers.ts";

test("schedules: intervals and cron expressions, bounded; the next fire is strictly later", () => {
  assert.deepEqual(parseEvery("30m"), { interval: 1_800_000 });
  assert.throws(() => parseEvery("1m"), /between 5m and 52w/);
  assert.throws(() => parseEvery("every day"), /neither an interval/);
  assert.throws(() => parseEvery("61 * * * *"), /outside/);
  const at = new Date(2026, 0, 5, 8, 59, 30); // Monday 08:59:30 local
  assert.equal(nextFire("6h", at).getTime(), at.getTime() + 6 * 3_600_000);
  const weekday = nextFire("0 9 * * 1-5", at);
  assert.deepEqual([weekday.getDate(), weekday.getHours(), weekday.getMinutes()], [5, 9, 0]);
  const again = nextFire("0 9 * * 1-5", weekday);
  assert.equal(again.getDate(), 6, "strictly after the previous fire");
  const friday = nextFire("0 9 * * 1-5", new Date(2026, 0, 9, 10));
  assert.equal(friday.getDay(), 1, "the weekend is skipped");
  const sunday = nextFire("*/15 * * * 7", at);
  assert.equal(sunday.getDay(), 0, "7 is Sunday");
  // Both day fields restricted: either matches (cron's rule).
  const either = nextFire("0 0 1 * 1", new Date(2026, 0, 2));
  assert.equal(either.getDay() === 1 || either.getDate() === 1, true);
});

const job = (project: string, fields: Partial<Job> = {}): Job => ({
  version: 1, id: randomUUID(), kind: "run", project, cwd: project, owner: "session", createdAt: new Date().toISOString(),
  deadline: new Date(Date.now() + 3_600_000).toISOString(), link: { thinking: "off", scoped: [], extensions: [] }, config: parseConfig(undefined),
  tasks: [{ task: "look", mode: "inspect" }], ...fields,
});

test("a schedule fires once per due time, starts its own runner job and plans the next fire", async t => {
  const agentDir = await temp(t);
  const { version: _v, id: _i, createdAt: _c, deadline: _d, ...saved } = job("/work");
  const now = new Date(2026, 0, 5, 9);
  const schedule = createSchedule(agentDir, { label: "nightly", project: "/work", every: "1d", job: saved }, now);
  const started: Job[] = [];
  const start = (_dir: string, started_: Job) => { started.push(started_); return ""; };
  const later = new Date(now.getTime() + 86_400_000);
  const fired = fire(agentDir, schedule, later, start);
  assert.equal(started.length, 1);
  assert.equal(started[0]!.schedule, schedule.id);
  assert.equal(fired.lastRunner, started[0]!.id);
  assert.equal(fired.nextAt, new Date(later.getTime() + 86_400_000).toISOString());
  assert.equal(fire(agentDir, schedule, later, start), schedule, "the same due time is claimed once, even by two schedulers");
  assert.equal(started.length, 1);
  assert.equal(listSchedules(agentDir)[0]!.history.length, 1);
});

test("detached runners: a dead runner's live runs show as interrupted and resumable; wake-ups are claimed once; pruning keeps unmerged worktrees", async t => {
  const agentDir = await temp(t);
  const write = (fields: Partial<Job>, status: Partial<RunnerStatus>) => {
    const value = job("/work", fields);
    const dir = path.join(runnersRoot(agentDir), value.id);
    mkdirSync(dir, { recursive: true });
    atomicWrite(path.join(dir, "job.json"), value);
    atomicWrite(path.join(dir, "runner.json"), { pid: 999_999_999, startedAt: value.createdAt, heartbeatAt: new Date().toISOString(), state: "running", runs: [], chains: [], ...status });
    return { value, dir };
  };
  const live = { id: "run-live", agent: "worker", state: "running", sessionPath: "/s.jsonl", spec: { task: "x" } } as unknown as RunRecord;
  const done = { id: "run-done", agent: "scout", state: "completed", reportPath: "/r.md" } as unknown as RunRecord;
  const crashed = write({}, { runs: [live, done] });
  const [runner] = listRunners(agentDir);
  assert.equal(runner!.alive, false, "its pid is gone");
  const runs = runnerRuns(runner!);
  assert.equal(runs[0]!.state, "interrupted");
  assert.equal(runs[0]!.resume?.eligible, true);
  assert.equal(runs[1]!.state, "completed");

  const wakes: Wake[] = [];
  const bg = new Background({ agentDir, project: "/work", config: () => parseConfig(undefined), deliver: wake => wakes.push(wake), changed: () => {} });
  const other = new Background({ agentDir, project: "/elsewhere", config: () => parseConfig(undefined), deliver: wake => wakes.push(wake), changed: () => {} });
  other.poll();
  assert.equal(wakes.length, 0, "another project's runners are not this session's");
  bg.poll();
  assert.equal(wakes.length, 1, "runs launched together wake the agent once");
  assert.equal(wakes[0]!.kind === "run" && wakes[0]!.finished.length, 2);
  new Background({ agentDir, project: "/work", config: () => parseConfig(undefined), deliver: wake => wakes.push(wake), changed: () => {} }).poll();
  assert.equal(wakes.length, 1, "a second session does not deliver it again");
  assert.equal(bg.find("run-live")?.runner.id, crashed.value.id);
  assert.equal(bg.has("missing"), false);

  // A question and a chain each wake once.
  const asking = { id: "run-ask", agent: "worker", state: "waiting_for_agent", question: { id: "q1", text: "which?" } } as unknown as RunRecord;
  write({}, { runs: [asking], heartbeatAt: new Date().toISOString(), pid: process.pid });
  const chain = { id: "chain-1", name: "review", state: "completed", step: 2, steps: 2, runs: [], startedAt: "" } as ChainRecord;
  write({ kind: "chain" }, { state: "done", chains: [chain] });
  bg.poll(); bg.poll();
  // The asking runner's pid is this process but its command line does not matter to listing; it is alive.
  // two independent runners: each wakes once, in no particular order
  assert.deepEqual(wakes.slice(1).map(wake => wake.kind === "run" ? wake.event : wake.kind).sort(), ["chain", "question"]);
  bg.close();

  const old = write({ createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString() }, { state: "done", endedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(), runs: [done] });
  claim(old.dir, "final");
  const kept = write({ createdAt: new Date(Date.now() - 30 * 86_400_000).toISOString() }, { state: "done", endedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    runs: [{ ...done, id: "run-wt", worktree: { path: "/wt", branch: "b", base: "c" } } as unknown as RunRecord] });
  claim(kept.dir, "final");
  assert.equal(prune(agentDir), 1);
  assert.equal(existsSync(old.dir), false);
  assert.equal(existsSync(kept.dir), true, "an unmerged worktree's evidence stays");
});

test("the runner is started with this host's program, or the configured command", () => {
  assert.deepEqual(piCommand({ runner: { command: ["pi-bolt"] } }), ["pi-bolt"]);
  const own = piCommand({ runner: {} });
  assert.equal(own[0], process.execPath);
});

test("fork: a native copy when it fits the cap, else the newest turns as text; the pending call is never copied", () => {
  const messages = [
    { role: "user", content: "fix the parser" },
    { role: "assistant", content: [{ type: "text", text: "Looking" }, { type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } }] },
    { role: "toolResult", toolCallId: "c1", toolName: "read", content: [{ type: "text", text: "file body" }] },
    { role: "compactionSummary", summary: "earlier work" },
    { role: "assistant", content: [{ type: "toolCall", id: "c2", name: "subagent", arguments: { action: "run" } }] },
  ];
  assert.equal(settledPrefix(messages).length, 4);
  const native = forkSeed({ buildSessionContext: () => ({ messages }) }, 100_000);
  assert.equal(native.kind, "fork");
  assert.equal(native.messages!.length, 4);
  assert.match(JSON.stringify(native.messages!.at(-1)), /Summary of earlier turns: earlier work/);
  const small = forkSeed({ buildSessionContext: () => ({ messages }) }, 120);
  assert.equal(small.kind, "projection");
  assert(small.text!.length <= 120);
  assert(small.omitted > 0);
  assert.match(projectedBrief(small, "do it"), /earlier messages omitted[\s\S]*## Your task\n\ndo it$/);
  const old = forkSeed({ getBranch: () => [{ type: "message", message: messages[0] }] }, 1000);
  assert.equal(old.kind, "projection", "hosts without session context get a projection");
  assert.match(old.text!, /User: fix the parser/);
});

test("memory: per agent and project, newest kept, shown with a staleness warning", async t => {
  const agentDir = await temp(t);
  const file = memoryFile(agentDir, "/work", "scout");
  assert.notEqual(file, memoryFile(agentDir, "/other", "scout"));
  assert(file.startsWith(path.join(agentDir, "pi-ano", "subagents", "memory")));
  assert.equal(await readMemory(file), "");
  await appendMemory(file, "tests live in  test/\nand run with bun");
  for (let index = 0; index < 400; index++) await appendMemory(file, `note ${index} ${"x".repeat(60)}`);
  const text = readFileSync(file, "utf8");
  assert(Buffer.byteLength(text) <= 16_385);
  assert.doesNotMatch(text, /tests live in/, "oldest notes go first");
  assert.match(text, /note 399/);
  assert((await readMemory(file)).length <= 8000);
  assert.match(memoryPrompt(""), /\(none yet\)/);
});

test("council: at least two and at most four members; models answer read-only, agents in their role; a priced estimate", () => {
  assert.throws(() => councilMembers([], ["a/b"]), /at least two/);
  assert.throws(() => councilMembers(["a/1", "a/2", "a/3", "a/4", "a/5"], []), /at most 4/);
  assert.deepEqual(councilMembers([], ["a/b", "c/d", "a/b"]), ["a/b", "c/d"]);
  const [members, synthesis] = councilSteps("Which queue?", ["openai/gpt-x", "oracle"], "anthropic/judge");
  assert.equal(members!.tasks.length, 2);
  assert.deepEqual([members!.tasks[0]!.mode, members!.tasks[0]!.model], ["inspect", "openai/gpt-x"]);
  assert.equal(members!.tasks[1]!.template, "oracle");
  assert.equal(synthesis!.tasks[0]!.model, "anthropic/judge");
  assert.match(synthesis!.tasks[0]!.task, /\{previous\}/);
  const value = estimate("q", ["p/m", "oracle"], model => model === "p/m" ? { input: 1, output: 10 } : undefined, "p/m");
  assert(value.usd > 0);
  assert.deepEqual(value.unpriced, ["agent default"]);
  assert.match(describeEstimate(value), /≈ \$0\.0\d+ for 2 answers and a synthesis \(.*\); no price known for agent default/);
});

test("plans and verdicts: the last JSON block of steps; the last VERDICT line decides", () => {
  assert.deepEqual(parsePlan("ignore ```json\n[1]\n``` then\n```json\n[{\"task\":\"a\"},{\"task\":\"b\",\"mode\":\"inspect\"}]\n```").map(task => [task.template, task.mode, task.task]),
    [["worker", undefined, "a"], [undefined, "inspect", "b"]]);
  assert.throws(() => parsePlan("no plan"), /no JSON/);
  assert.throws(() => parsePlan(`\`\`\`json\n${JSON.stringify(Array(13).fill({ task: "x" }))}\n\`\`\``), /1–12/);
  assert.equal(verdict("VERDICT: FAIL first\n...\n**VERDICT: PASS**"), "pass");
  assert.equal(verdict("Looks fine"), "unclear");
});

function scripted(reply: (task: Task) => string) {
  const launched: Task[] = [];
  const records = new Map<string, RunRecord>();
  const reports = new Map<string, string>();
  const saved: ChainState[] = [];
  let next = 0;
  const deps: ChainDeps = {
    async launch(tasks) {
      return tasks.map(task => {
        launched.push(task);
        const id = `run-${++next}`;
        records.set(id, { id, agent: task.template ?? "inline", state: "completed", reportPath: id, metadataPath: `/meta/${id}` } as RunRecord);
        reports.set(id, reply(task));
        return id;
      });
    },
    async settled(id) { return records.get(id)!; },
    async stop() {},
    async read(file) { return reports.get(file)!; },
    changed() {},
    finished() {},
    save: state => saved.push(state),
    status: id => records.get(id),
  };
  return { deps, launched, saved };
}

test("missions: the plan becomes steps, each reviewed; a rejected step is retried with the review, then accepted", async () => {
  let reviews = 0;
  const f = scripted(task => {
    if (task.template === "planner") return "Plan\n```json\n[{\"task\":\"build it\"},{\"task\":\"test it\"}]\n```";
    if (task.template === "reviewer") return ++reviews === 1 ? "Missing tests.\nVERDICT: FAIL" : "VERDICT: PASS";
    return "done";
  });
  const chain = new Chain("mission", [planStep("ship the parser")], f.deps, undefined, { gate: { template: "reviewer", loops: 2 }, goal: "ship the parser", mission: "m1" });
  const done = await chain.done;
  assert.equal(done.state, "completed", done.error);
  assert.equal(done.mission, "m1");
  assert.deepEqual(f.launched.map(task => task.template ?? "inline"), ["planner", "worker", "reviewer", "worker", "reviewer", "worker", "reviewer"]);
  assert.match(f.launched[3]!.task, /^build it[\s\S]*Review of your last attempt[\s\S]*Missing tests/);
  assert.match(f.launched[2]!.task, /Acceptance review against the goal: ship the parser[\s\S]*VERDICT/);
  assert.equal(done.verdict, "pass");
  assert.equal(f.saved.at(-1)!.done, 7);
});

test("an exhausted acceptance gate fails the chain; resume gives it one more retry and continues from the saved state", async () => {
  let reviews = 0;
  const f = scripted(task => task.template === "reviewer" ? (++reviews >= 3 ? "VERDICT: PASS" : "VERDICT: FAIL") : "work");
  const chain = new Chain("gated", [{ task: "work", mode: "edit" }], f.deps, undefined, { gate: { template: "reviewer", loops: 0 } });
  const failed = await chain.done;
  assert.equal(failed.state, "failed");
  assert.match(failed.error!, /Acceptance gate: the reviewer did not accept the work/);
  // Another process (or Pi after a restart) rebuilds it from the saved state.
  const restored = new Chain("gated", [], f.deps, undefined, { state: f.saved.at(-1)! });
  assert.equal(restored.resumable, true);
  const resumed = await restored.resume();
  assert.equal(resumed.state, "completed", resumed.error);
  // The review is asked again (the work may have been fixed by hand); still rejected, the work gets the one extra retry.
  assert.deepEqual(f.launched.map(task => task.template ?? "inline"), ["inline", "reviewer", "reviewer", "inline", "reviewer"]);
});

test("a paused chain stops after its step and resumes with the next", async () => {
  const f = scripted(() => "ok");
  const chain = new Chain("c", [{ task: "a", mode: "inspect" }, { task: "b", mode: "inspect", step: 2 }], f.deps);
  chain.pause(); // Takes effect once the running step is done.
  const paused = await chain.done;
  assert.deepEqual([paused.state, paused.error], ["interrupted", "Paused"]);
  assert.equal(f.launched.length, 1);
  const resumed = await chain.resume();
  assert.equal(resumed.state, "completed");
  assert.deepEqual(f.launched.map(task => task.task.split("\n")[0]), ["a", "b"]);
  assert.match(f.launched[1]!.task, /### inline\n\nok/, "the saved handoff survives the pause");
});

test("missions are saved per project and shown with their chain", async t => {
  const agentDir = await temp(t);
  const mission = newMission({ title: "t", goal: "g", project: "/work", cwd: "/work", chainFile: "/c.json", chainId: "chain-1" });
  saveMission(agentDir, mission);
  saveMission(agentDir, newMission({ title: "o", goal: "g", project: "/other", cwd: "/other", chainFile: "/d.json", chainId: "chain-2" }));
  assert.deepEqual(listMissions(agentDir, "/work").map(item => item.id), [mission.id]);
  const view = viewMission(mission, { id: "chain-1", name: "mission", state: "running", step: 2, steps: 5, runs: [], startedAt: "" });
  assert.deepEqual([view.state, view.step, view.steps], ["running", 2, 5]);
  removeMission(agentDir, mission);
  assert.equal(listMissions(agentDir, "/work").length, 0);
});

test("requests: council, mission, schedule and detach are validated", () => {
  assert.deepEqual(parseRequest({ action: "council", input: "q" }), { action: "council", input: "q" });
  assert.equal((parseRequest({ action: "run", tasks: [{ task: "x", mode: "inspect", context: "fork" }], detach: true }) as { detach?: boolean }).detach, true);
  assert.deepEqual(parseRequest({ action: "mission", op: "pause", id: "m" }), { action: "mission", op: "pause", id: "m" });
  assert.deepEqual(parseRequest({ action: "schedule", op: "list" }), { action: "schedule", op: "list" });
  assert.equal((parseRequest({ action: "schedule", every: "1d", name: "review", input: "x" }) as { every: string }).every, "1d");
  for (const bad of [{ action: "council" }, { action: "mission", op: "pause" }, { action: "schedule", every: "1d" }, { action: "schedule", op: "apply", id: "x" },
    { action: "status", detach: true }, { action: "run", tasks: [{ task: "x", mode: "inspect", context: "all" }] }]) assert.throws(() => parseRequest(bad), JSON.stringify(bad));
  assert.deepEqual(parseCommand("missions"), { action: "missions" });
  assert.deepEqual(parseCommand("schedule pause abc"), { action: "schedule", op: "pause", id: "abc" });
  assert.deepEqual(parseCommand("cleanup"), { action: "cleanup" });
  assert.throws(() => parseCommand("mission stop abc"), /pause\|resume\|remove/);
});
