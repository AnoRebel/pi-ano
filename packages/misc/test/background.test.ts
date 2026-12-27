import { afterAll, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import background, { backgroundSchema, BACKGROUND_TOOL_TEXT } from "../src/background";
import { capLog, claim, jobsRoot, killJob, listJobs, pidAlive, readJob, startJob, stateText, tailLines, type Job } from "../src/jobs/store";

const temp = mkdtempSync(path.join(tmpdir(), "pi-ano-jobs-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const until = async (check: () => boolean, ms = 8000) => {
  const deadline = Date.now() + ms;
  while (!check()) { if (Date.now() > deadline) throw new Error("timed out"); await Bun.sleep(25); }
};
const ended = async (job: Job) => { await until(() => readJob(job.dir)!.state !== "running"); return readJob(job.dir)!; };

test("a job runs detached, records its exit code and output", async () => {
  const root = path.join(temp, "a");
  const job = startJob(root, { command: "echo hello; echo oops >&2; exit 3", cwd: temp, owner: "s1" });
  expect(job.state).toBe("running");
  const done = await ended(job);
  expect(done.state).toBe("failed");
  expect(done.code).toBe(3);
  expect(tailLines(done.log, 10).text).toBe("hello\noops");
});

test("the exit code is recorded after the process that started it is gone", async () => {
  const root = path.join(temp, "b");
  const script = `import { startJob } from ${JSON.stringify(path.resolve(import.meta.dir, "../src/jobs/store.ts"))};
    startJob(${JSON.stringify(root)}, { command: "sleep 0.5; exit 5", cwd: ${JSON.stringify(temp)}, owner: "gone" }); process.exit(0);`;
  const result = spawnSync(process.execPath, ["-e", script]);
  expect(result.status).toBe(0);
  const [job] = listJobs(root);
  expect(pidAlive(job!.ownerPid)).toBe(false);
  expect((await ended(job!)).code).toBe(5);
});

test("kill stops the whole process group", async () => {
  const root = path.join(temp, "c");
  const job = startJob(root, { command: "sleep 30 & echo $! > child.pid; wait", cwd: temp, owner: "s1" });
  await until(() => { try { return readFileSync(path.join(temp, "child.pid"), "utf8").trim() !== ""; } catch { return false; } });
  const child = Number(readFileSync(path.join(temp, "child.pid"), "utf8"));
  expect(pidAlive(child)).toBe(true);
  const stopped = await killJob(job);
  expect(stopped.state).toBe("killed");
  await until(() => !pidAlive(child));
});

test("a wake-up is claimed once", () => {
  const dir = mkdtempSync(path.join(temp, "claim-"));
  expect(claim({ dir })).toBe(true);
  expect(claim({ dir })).toBe(false);
});

test("the log cap keeps the newest half", () => {
  const file = path.join(temp, "big.log");
  const line = "x".repeat(99) + "\n";
  writeFileSync(file, line.repeat(30_000) + "LAST\n");
  expect(capLog(file, 1048576)).toBe(true);
  expect(statSync(file).size).toBeLessThanOrEqual(1048576);
  const text = readFileSync(file, "utf8");
  expect(text.startsWith("[earlier output dropped")).toBe(true);
  expect(text.endsWith("LAST\n")).toBe(true);
  expect(capLog(file, 1048576)).toBe(false);
});

test("the tool description stays small", () => {
  const declaration = JSON.stringify({ name: "background", description: BACKGROUND_TOOL_TEXT.description, parameters: backgroundSchema }).length;
  const prompt = BACKGROUND_TOOL_TEXT.promptSnippet.length + BACKGROUND_TOOL_TEXT.promptGuidelines.join("\n").length;
  expect(Math.ceil(declaration / 4)).toBeLessThanOrEqual(260);
  expect(Math.ceil((declaration + prompt) / 4)).toBeLessThanOrEqual(310);
});

function fakePi() {
  const handlers = new Map<string, Function[]>();
  const tools: any[] = [];
  const commands = new Map<string, any>();
  const sent: { message: any; options: any }[] = [];
  const pi: any = {
    on: (name: string, handler: Function) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    events: { on: () => () => {}, emit: () => {} },
    registerTool: (tool: any) => tools.push(tool),
    registerCommand: (name: string, command: any) => commands.set(name, command), registerShortcut() {},
    sendMessage: (message: any, options: any) => sent.push({ message, options }),
  };
  const fire = async (name: string, event: unknown, ctx: unknown) => { for (const handler of handlers.get(name) ?? []) await handler(event, ctx); };
  return { pi, tools, sent, fire, commands };
}
const context = (session: string, cwd: string): any => ({ hasUI: false, cwd, mode: "print", sessionManager: { getSessionId: () => session }, ui: { setStatus() {}, notify() {} } });

test("a session adopts the project's jobs and delivers an orphaned end once", async () => {
  process.env.PI_CODING_AGENT_DIR = path.join(temp, "agent");
  const project = mkdtempSync(path.join(temp, "project-"));
  const root = jobsRoot(process.env.PI_CODING_AGENT_DIR, project);
  const job = startJob(root, { command: "echo adopted; exit 2", cwd: project, owner: "old" });
  // The session that started it is gone: its Pi process no longer exists.
  const dead = spawnSync("true").pid!;
  const meta = JSON.parse(readFileSync(path.join(job.dir, "meta.json"), "utf8"));
  writeFileSync(path.join(job.dir, "meta.json"), JSON.stringify({ ...meta, ownerPid: dead }));
  await ended(job);

  const first = fakePi(), second = fakePi();
  background(first.pi); background(second.pi);
  await first.fire("session_start", { reason: "startup" }, context("new-1", project));
  await second.fire("session_start", { reason: "startup" }, context("new-2", project));
  await until(() => first.sent.length + second.sent.length > 0);
  await Bun.sleep(1200);
  const sent = [...first.sent, ...second.sent];
  expect(sent).toHaveLength(1);
  expect(sent[0]!.message.content).toContain(`(${job.id}) exited 2`);
  expect(sent[0]!.message.content).toContain("adopted");
  expect(sent[0]!.options).toEqual({ triggerTurn: true, deliverAs: "followUp" });
  await first.fire("session_shutdown", { reason: "quit" }, undefined);
  await second.fire("session_shutdown", { reason: "quit" }, undefined);
});

test("run, logs, wait and kill through the tool", async () => {
  process.env.PI_CODING_AGENT_DIR = path.join(temp, "agent2");
  const project = mkdtempSync(path.join(temp, "project-"));
  const { pi, tools, sent, fire } = fakePi();
  background(pi);
  await fire("session_start", { reason: "startup" }, context("s", project));
  const call = async (params: object) => (await tools[0].execute("t", params, undefined, undefined, { cwd: project })).content[0].text as string;
  const started = await call({ action: "run", command: "echo one; echo two; exit 0", name: "quick" });
  const id = /Started (j[0-9a-f]+)/.exec(started)![1]!;
  expect(await call({ action: "wait", id, timeout: 10 })).toContain("exited 0");
  expect(await call({ action: "logs", id, lines: 1 })).toStartWith("two");
  expect(await call({ action: "logs", id, from: 4 })).toStartWith("two");
  const server = /Started (j[0-9a-f]+)/.exec(await call({ action: "run", command: "sleep 30" }))![1]!;
  expect(await call({ action: "status" })).toContain(`${server} running`);
  expect(await call({ action: "kill", id: server })).toContain("Stopped");
  await Bun.sleep(1200);
  // wait and kill report the end themselves: no wake-up repeats it.
  expect(sent).toHaveLength(0);
  await fire("session_shutdown", { reason: "quit" }, undefined);
});

test("a message ends a wait without stopping the job, and clearing hides finished jobs but keeps their logs", async () => {
  process.env.PI_CODING_AGENT_DIR = path.join(temp, "agent-wait");
  const project = mkdtempSync(path.join(temp, "project-"));
  const { pi, tools, fire } = fakePi();
  const bus: [string, Function][] = [], panels: any[] = [];
  pi.events = { on: (name: string, handler: Function) => { bus.push([name, handler]); return () => {}; },
    emit: (name: string, data: any) => { if (data?.panel) { data.result = { ok: true, dispose() {}, changed() {} }; panels.push(data.panel); } for (const [on, handler] of bus) if (on === name) handler(data); } };
  background(pi);
  const ctx = { ...context("s", project), hasUI: true, mode: "rpc" };
  await fire("session_start", { reason: "startup" }, ctx);
  const call = async (params: object) => (await tools[0].execute("t", params, undefined, undefined, ctx)).content[0].text as string;
  const id = /Started (j[0-9a-f]+)/.exec(await call({ action: "run", command: "sleep 30" }))![1]!;
  const waiting = call({ action: "wait", id, timeout: 60 }), started = Date.now();
  await Bun.sleep(300);
  await fire("input", { text: "how is it going?", source: "interactive", streamingBehavior: "steer" }, ctx);
  expect(await waiting).toContain("The person sent a message, so the wait ended: answer it first. Nothing was stopped");
  expect(Date.now() - started).toBeLessThan(5000);
  expect(await call({ action: "status" })).toContain(`${id} running`);
  const done = /Started (j[0-9a-f]+)/.exec(await call({ action: "run", command: "echo kept" }))![1]!;
  const root = jobsRoot(process.env.PI_CODING_AGENT_DIR, project);
  await until(() => listJobs(root).find(job => job.id === done)!.state === "done");
  await until(() => panels.at(-1)?.clear.label() === "clear 1 finished");
  panels.at(-1).clear.run();
  expect(panels.at(-1).clear.label()).toBeUndefined();
  expect(await call({ action: "logs", id: done })).toContain("kept");
  await call({ action: "kill", id });
  await fire("session_shutdown", { reason: "quit" }, undefined);
});

test("with persistence off, a session's jobs stop when it ends but not on reload", async () => {
  const agentDir = path.join(temp, "agent3");
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const { mkdirSync } = await import("node:fs");
  mkdirSync(path.join(agentDir, "pi-ano"), { recursive: true });
  writeFileSync(path.join(agentDir, "pi-ano", "jobs.json"), JSON.stringify({ persist: false }));
  const project = mkdtempSync(path.join(temp, "project-"));
  const { pi, tools, fire } = fakePi();
  background(pi);
  const run = async () => {
    await fire("session_start", { reason: "startup" }, context("s", project));
    await tools[0].execute("t", { action: "run", command: "sleep 30" }, undefined, undefined, { cwd: project });
    return listJobs(jobsRoot(agentDir, project)).at(-1)!;
  };
  const kept = await run();
  await fire("session_shutdown", { reason: "reload" }, undefined);
  expect(readJob(kept.dir)!.state).toBe("running");
  await fire("session_start", { reason: "reload" }, context("s", project));
  await fire("session_shutdown", { reason: "quit" }, undefined);
  expect(readJob(kept.dir)!.state).toBe("killed");
});

test("a time limit stops the job, even one that ignores TERM, and says so", async () => {
  const root = path.join(temp, "timeout");
  const polite = startJob(root, { command: "sleep 30 & wait", cwd: temp, owner: "s1", timeout: 1 });
  const stubborn = startJob(root, { command: "trap '' TERM; sleep 30 & wait; sleep 30", cwd: temp, owner: "s1", timeout: 1 });
  const quick = startJob(root, { command: "exit 0", cwd: temp, owner: "s1", timeout: 5 });
  const [a, b, c] = await Promise.all([polite, stubborn, quick].map(job => (async () => {
    await until(() => readJob(job.dir)!.state !== "running", 12000); return readJob(job.dir)!;
  })()));
  expect(a!.timedOut).toBe(true);
  expect(b!.timedOut).toBe(true);
  expect(b!.code).toBe(137);
  expect(c!.timedOut).toBe(false);
  expect(c!.state).toBe("done");
  expect(stateText(a!)).toBe("stopped after 1s (timeout)");
}, 20000);

test("/bg starts a job the person owns; /jobs kill and /jobs logs act on it", async () => {
  process.env.PI_CODING_AGENT_DIR = path.join(temp, "agent3");
  const project = mkdtempSync(path.join(temp, "project-"));
  const { pi, sent, fire, commands } = fakePi();
  background(pi);
  const notes: string[] = [];
  const ctx = { ...context("s", project), ui: { setStatus() {}, notify: (text: string) => notes.push(text) } };
  await fire("session_start", { reason: "startup" }, ctx);
  await commands.get("bg").handler("--timeout 60 --name \"dev server\" sleep 30", ctx);
  const id = /Started (j[0-9a-f]+) dev server \(stops after 60s\)/.exec(notes.at(-1)!)![1]!;
  await commands.get("jobs").handler(`logs ${id}`, ctx);
  expect(notes.at(-1)).toContain(`${id} dev server · running`);
  await commands.get("jobs").handler(`kill ${id}`, ctx);
  expect(notes.at(-1)).toStartWith(`Stopped ${id} dev server`);
  await commands.get("bg").handler("", ctx);
  expect(notes.at(-1)).toStartWith("Usage: /bg");
  // The person's job never starts an agent turn.
  expect(sent.every(entry => entry.options.triggerTurn === false)).toBe(true);
  await fire("session_shutdown", { reason: "quit" }, undefined);
});

test("Shift+Down opens the dock only from an empty input; with text it is left to the selection", async () => {
  process.env.PI_CODING_AGENT_DIR = path.join(temp, "agent-shortcut");
  const shortcuts = new Map<string, any>();
  const { pi } = fakePi();
  pi.registerShortcut = (key: string, options: any) => shortcuts.set(key, options);
  background(pi);
  const handler = shortcuts.get("shift+down")!.handler;
  const notes: string[] = [];
  const at = (text: string): any => ({ hasUI: false, mode: "print", cwd: temp, ui: { notify: (message: string) => notes.push(message), getEditorText: () => text } });
  await handler(at("some prompt"));
  expect(notes).toEqual([]);
  await handler(at(""));
  expect(notes).toHaveLength(1);
});

test("the dock clears a finished job, asks before clearing a running one, and X clears every finished job", async () => {
  const { JobsDock } = await import("../src/jobs/dock");
  const { removeJob } = await import("../src/jobs/store");
  const root = path.join(temp, "clear");
  const done = startJob(root, { command: "true", cwd: temp, owner: "s1" });
  const failed = startJob(root, { command: "exit 2", cwd: temp, owner: "s1" });
  for (let i = 0; i < 100 && listJobs(root).some(job => job.state === "running"); i++) await new Promise(resolve => setTimeout(resolve, 20));
  const live = startJob(root, { command: "sleep 30", cwd: temp, owner: "s1" });
  const tui = { requestRender() {}, terminal: { rows: 30 } } as never;
  const theme = { fg: (_: string, text: string) => text } as never;
  const dock = new JobsDock(tui, theme, {
    jobs: () => listJobs(root), kill: job => killJob(job), rerun: job => job, seen() {}, closed() {},
    remove: job => removeJob(job),
  }, () => {});
  assert.throws(() => removeJob(readJob(live.dir)!), /still running/);
  const order = () => dock.render(120).join("\n");
  assert.match(order(), /x clear/);
  // The newest (running) job is selected first: x asks, and another key keeps it.
  dock.handleInput("x");
  assert.match(order(), /still running and will be stopped/);
  dock.handleInput("n");
  assert.equal(readJob(live.dir)?.state, "running");
  dock.handleInput("X"); dock.handleInput("y");
  for (let i = 0; i < 50 && listJobs(root).length !== 1; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(listJobs(root).map(job => job.id), [live.id]);
  assert.ok(![done.id, failed.id].some(id => listJobs(root).some(job => job.id === id)));
  dock.handleInput("x"); dock.handleInput("y");
  for (let i = 0; i < 150 && listJobs(root).length; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(listJobs(root), []);
  dock.dispose?.();
});
