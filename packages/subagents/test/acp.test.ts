import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareAcp, type Approve } from "../src/acp.ts";
import { FileArtifacts } from "../src/artifacts.ts";
import { DEFAULT_CONFIG, parseConfig } from "../src/config.ts";
import { failureText } from "../src/failure.ts";
import { RunManager } from "../src/runs.ts";
import { parseTemplate, resolveRole } from "../src/templates.ts";
import type { AcpAgent, Mode, Profile, RunContext, Task } from "../src/types.ts";
import { temp, until } from "./helpers.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-acp.ts", import.meta.url));

async function setup(t: Parameters<typeof temp>[0], options: { mode?: string; env?: Record<string, string>; profileMode?: Mode; approve?: Approve; agent?: Partial<AcpAgent>; task?: Partial<Task> } = {}) {
  const root = await temp(t);
  const log = path.join(root, "acp.log");
  const agent: AcpAgent = { command: [process.execPath, FAKE], env: { FAKE_ACP: options.mode ?? "ok", FAKE_ACP_LOG: log, ...options.env }, permissions: "ask", ...options.agent };
  const profile: Profile = { name: "reviewer", description: "test", mode: options.profileMode ?? "inspect", prompt: "Review carefully.", source: "test", acp: "fake" };
  const plan = prepareAcp({ name: "fake", agent, task: { task: "Check the README", ...options.task }, profile, cwd: root, workspace: root, ...(options.approve ? { approve: options.approve } : {}) });
  const manager = new RunManager({ owner: "test", config: { ...DEFAULT_CONFIG }, store: new FileArtifacts(path.join(root, "runs")), notify: async () => {} });
  t.after(() => manager.shutdown());
  const sent = () => existsSync(log) ? readFileSync(log, "utf8").split("\n").flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }) : [];
  return { root, plan, manager, sent };
}
const transcript = (file: string) => readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line).message);
const report = (file: string) => readFileSync(file, "utf8").trim();
const gone = (pid: number) => { try { process.kill(pid, 0); return false; } catch { return true; } };

test("acp: a run streams into the transcript, cards and usage, and reports its last text", async t => {
  const { plan, manager, sent } = await setup(t);
  assert.equal(plan.model, "acp/fake");
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  const run = manager.status(id!);
  assert.equal(run.state, "completed", run.error);
  assert.equal(report(run.reportPath!), "Final report: all good (fs error -32601)");
  assert.match(run.sessionId!, /^sess-/);
  assert.deepEqual(run.usage, { input: 1200, output: 300, cacheRead: 100, cacheWrite: 0, cost: 0.25 });
  assert.equal(run.contextUsage?.tokens, 1000);
  assert.equal(run.turns, 1);
  assert.equal(run.toolUses, 1);
  assert(manager.preview(id!).some(line => line.includes("plan") && line.includes("Read files")));
  assert(manager.preview(id!).some(line => line.includes("Final report")));
  const messages = transcript(run.sessionPath!);
  assert.equal(messages[0].role, "user");
  assert.match(messages[0].content[0].text, /Review carefully\.[\s\S]*read-only[\s\S]*Task:\nCheck the README/);
  const call = messages.find(message => message.role === "assistant" && message.content.some((part: { type: string }) => part.type === "toolCall"));
  assert.deepEqual(call.content.map((part: { type: string }) => part.type), ["thinking", "text", "toolCall"]);
  assert.equal(call.content[2].name, "Read README.md");
  assert.equal(messages.find(message => message.role === "toolResult").content[0].text, "file contents");
  // No fs or terminal: the agent's fs request was refused.
  const init = sent().find(message => message.method === "initialize");
  assert.deepEqual(init.params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  assert.deepEqual(sent().find(message => message.method === "session/new").params.mcpServers, []);
  assert(gone(run.pid!), "the agent process ended with the run");
});

test("acp: permission requests go to the person; allow and reject are passed back, never 'always'", async t => {
  for (const [answer, outcome] of [["Allow", "yes"], ["Reject", "no"]] as const) {
    const asked: { question: string; options: string[] }[] = [];
    const { plan, manager } = await setup(t, { mode: "permission", profileMode: "edit", approve: async (question, options) => { asked.push({ question, options }); return answer; } });
    const [id] = await manager.launch([plan]);
    await manager.settled(id!);
    const run = manager.status(id!);
    assert.equal(report(run.reportPath!), `Permission outcome: ${outcome}`);
    assert.equal(asked.length, 1);
    assert.match(asked[0]!.question, /reviewer \(fake via ACP\) asks permission to edit: Edit a\.ts/);
    assert.deepEqual(asked[0]!.options, ["Allow", "Reject"]);
    assert.equal(run.toolErrors, outcome === "no" ? 1 : 0);
  }
});

test("acp: with no one to answer, permissions: deny, or a write in a read-only run, the request is rejected", async t => {
  const cases = [
    { approve: (async () => { throw new Error("No one can answer here"); }) as Approve, profileMode: "edit" as const },
    { approve: (async () => "Allow") as Approve, profileMode: "edit" as const, agent: { permissions: "deny" as const } },
    { approve: (async () => "Allow") as Approve, profileMode: "inspect" as const },
    { profileMode: "edit" as const },
  ];
  for (const options of cases) {
    let calls = 0;
    const approve = options.approve ? (async (...args: Parameters<Approve>) => { calls++; return options.approve!(...args); }) as Approve : undefined;
    const { plan, manager } = await setup(t, { mode: "permission", ...options, ...(approve ? { approve } : {}) });
    const [id] = await manager.launch([plan]);
    await manager.settled(id!);
    const run = manager.status(id!);
    assert.equal(report(run.reportPath!), "Permission outcome: no", JSON.stringify(options));
    assert.equal(calls, options.approve && !options.agent && options.profileMode === "edit" ? 1 : 0);
    assert(manager.preview(id!).some(line => line.startsWith("denied Edit a.ts")));
  }
});

test("acp: stop cancels the turn and ends the process; resume loads the session when the agent can", async t => {
  const { plan, manager, sent } = await setup(t, { mode: "hang" });
  const [id] = await manager.launch([plan]);
  await until(() => sent().some(message => message.method === "session/prompt"), 10000);
  await manager.stop(id!);
  const run = manager.status(id!);
  assert.equal(run.state, "cancelled");
  assert(sent().some(message => message.method === "session/cancel"));
  assert(run.resume?.eligible);
  await until(() => gone(run.pid!), 3000);
  await manager.resume(id!, undefined, "Pick it up again");
  await manager.settled(id!);
  const resumed = manager.status(id!);
  assert.equal(resumed.state, "completed", resumed.error);
  assert.match(report(resumed.reportPath!), /Resumed report after: Continue the original task/);
  assert.equal(sent().find(message => message.method === "session/load").params.sessionId, run.sessionId);
  const messages = transcript(resumed.sessionPath!);
  assert(!JSON.stringify(messages).includes("replayed history"), "replayed history is not written again");
  assert.equal(messages.filter(message => message.role === "user").length, 2);
});

test("acp: without loadSession a stopped run is not resumable", async t => {
  const { plan, manager, sent } = await setup(t, { mode: "hang", env: { FAKE_ACP_NOLOAD: "1" } });
  const [id] = await manager.launch([plan]);
  await until(() => sent().some(message => message.method === "session/prompt"), 10000);
  await manager.stop(id!);
  const run = manager.status(id!);
  assert.equal(run.state, "cancelled");
  assert.equal(run.resume?.eligible, false);
  await assert.rejects(manager.resume(id!), /Resume allowance exhausted|requires/);
});

test("acp: the agent exiting mid-turn fails the run with its partial text in the failure report", async t => {
  const { plan, manager } = await setup(t, { mode: "crash" });
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  const run = manager.status(id!);
  assert.equal(run.state, "failed");
  assert.match(run.error!, /ACP agent 'fake' exited \(3\)/);
  const report = failureText(run);
  assert.match(report, /did not finish: error: ACP agent 'fake' exited/);
  assert.match(report, /partial work before the crash/);
});

test("acp: steering is queued as the next prompt after the current turn", async t => {
  const { plan } = await setup(t);
  const root = await temp(t);
  const controller = new AbortController();
  const context: RunContext = {
    signal: controller.signal, directory: root, own() {}, progress() {}, preview() {}, transcript() {},
    ask: async () => { throw new Error("unused"); },
  };
  const agent = await plan.start(context);
  t.after(() => agent.dispose());
  assert.match(await agent.steer("STEERED: also check docs"), /Queued/);
  const result = await agent.prompt();
  assert.equal(result.report, "Steer received");
  await agent.dispose();
  await assert.rejects(agent.steer("late"), /settled/);
});

test("acp: a missing command is a clear error before anything starts", () => {
  const profile: Profile = { name: "reviewer", description: "", mode: "inspect", prompt: "", source: "test", acp: "nope" };
  assert.throws(() => prepareAcp({ name: "nope", agent: { command: ["pi-ano-no-such-acp-agent"], permissions: "ask" }, task: { task: "x" }, profile, cwd: "/", workspace: "/" }),
    /ACP agent 'nope': 'pi-ano-no-such-acp-agent' was not found on PATH; install it or fix acp\.nope\.command/);
  assert.throws(() => prepareAcp({ name: "nope", agent: { command: ["/no/such/agent"], permissions: "ask" }, task: { task: "x" }, profile, cwd: "/", workspace: "/" }), /'\/no\/such\/agent' was not found;/);
});

test("acp settings: agents by name, env and permissions; templates and profiles select one", () => {
  const config = parseConfig({
    acp: { claude: { command: ["claude-agent-acp"] }, opencode: { command: ["opencode", "acp"], env: { OPENCODE_X: "1" }, permissions: "deny" } },
    agents: { reviewer: { acp: "claude" } },
  });
  assert.deepEqual(config.acp, { claude: { command: ["claude-agent-acp"], permissions: "ask" }, opencode: { command: ["opencode", "acp"], env: { OPENCODE_X: "1" }, permissions: "deny" } });
  assert.deepEqual(parseConfig(undefined).acp, {});
  for (const acp of [{ x: { command: [] } }, { x: { command: "claude" } }, { x: { command: ["a"], permissions: "allow" } }, { x: { command: ["a"], auto: true } },
    { x: { command: ["a"], env: { "BAD-NAME": "1" } } }, { x: { command: ["a"], env: { A: 1 } } }, { Bad: { command: ["a"] } }, []]) {
    assert.throws(() => parseConfig({ acp }), JSON.stringify(acp));
  }
  assert.throws(() => parseConfig({ agents: { reviewer: { acp: "missing" } } }), /agents\.reviewer\.acp: 'missing' is not defined under acp/);
  const template = parseTemplate("---\nname: critic\ndescription: d\nmode: inspect\nacp: opencode\n---\nBe critical.", "/t/critic.md");
  assert.equal(template.acp, "opencode");
  assert.throws(() => parseTemplate("---\nname: critic\ndescription: d\nmode: inspect\nacp: Not Valid\n---\nx", "/t/critic.md"), /not an ACP agent name/);
  const templates = new Map([["critic", template]]);
  assert.equal(resolveRole({ task: "x", template: "critic" }, templates).acp, "opencode");
  assert.equal(resolveRole({ task: "x", template: "critic" }, templates, new Map(), undefined, config.agents).acp, "opencode");
  assert.equal(resolveRole({ task: "x", template: "critic" }, templates, new Map(), undefined, { critic: { acp: "claude" } }).acp, "claude");
});

test("acp: a task's model and thinking, and fixed options, become session config options", async t => {
  const { plan, manager, sent } = await setup(t, { task: { model: "OPUS", thinking: "high" }, agent: { options: { effort: "low" } } });
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  assert.equal(manager.status(id!).state, "completed", manager.status(id!).error);
  const set = sent().filter(message => message.method === "session/set_config_option").map(message => [message.params.configId, message.params.value]);
  // the task's thinking (thought_level category) wins over the fixed effort; OPUS matches value "opus" ignoring case
  assert.deepEqual(set, [["effort", "high"], ["model", "opus"]]);
});

test("acp: a thinking level the agent lacks is skipped, not fatal", async t => {
  const { plan, manager, sent } = await setup(t, { task: { thinking: "minimal" } });
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  assert.equal(manager.status(id!).state, "completed", manager.status(id!).error);
  assert.equal(sent().filter(message => message.method === "session/set_config_option").length, 0);
});

test("acp: an unknown model fails the run with the agent's choices", async t => {
  const { plan, manager } = await setup(t, { task: { model: "gpt-9" } });
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  const run = manager.status(id!);
  assert.equal(run.state, "failed");
  assert.match(run.error!, /has no Model 'gpt-9'; choose one of: default, opus, haiku/);
});

test("acp: presets need no subagents.json, and a task picks one with acp", () => {
  const config = parseConfig({ agents: { reviewer: { acp: "claude" } } });
  assert.equal(config.agents.reviewer!.acp, "claude");
  const role = resolveRole({ task: "Review", acp: "codex" }, new Map());
  assert.equal(role.acp, "codex");
  assert.equal(role.mode, "inspect", "no mode and no template runs read-only");
  assert.throws(() => parseConfig({ agents: { reviewer: { acp: "nope" } } }), /'nope' is not defined under acp/);
});

test("acp: model names are the agent's own, and Pi's provider/id form matches by its id", async () => {
  const { configChoices } = await import("../src/acp.ts");
  const { parseRequest } = await import("../src/tool.ts");
  const offered = [{ id: "model", category: "model", options: [{ value: "haiku" }, { value: "claude-haiku-4-5-20251001" }, { value: "opus" }] }];
  assert.deepEqual(configChoices(offered, { model: "anthropic/claude-haiku-4-5" }, "claude"), [{ configId: "model", value: "claude-haiku-4-5-20251001" }]);
  assert.doesNotThrow(() => parseRequest({ action: "run", tasks: [{ task: "x", acp: "claude", model: "haiku" }] }));
  assert.throws(() => parseRequest({ action: "run", tasks: [{ task: "x", model: "haiku" }] }), /an acp task takes the agent's own name/);
});

test("acp: different calls announced as a bare 'Terminal' are not a loop, and the transcript names each command", async t => {
  const { plan, manager } = await setup(t, { mode: "terminal" });
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  const run = manager.status(id!);
  assert.equal(run.state, "completed", run.error);
  assert.equal(run.toolUses, 12);
  const calls = transcript(run.sessionPath!).flatMap(message => message.role === "assistant" ? message.content.filter((part: { type: string }) => part.type === "toolCall") : []);
  assert.deepEqual(calls.map(call => [call.name, call.arguments]), Array.from({ length: 12 }, (_, i) => [`cat file${i}.txt`, { command: `cat file${i}.txt` }]));
});

test("acp: calls whose input is never sent are not a loop", async t => {
  const { plan, manager } = await setup(t, { mode: "bare" });
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  assert.equal(manager.status(id!).state, "completed", manager.status(id!).error);
});

test("acp: the same command over and over still trips the run guard", async t => {
  const { plan, manager } = await setup(t, { mode: "loop" });
  const [id] = await manager.launch([plan]);
  await manager.settled(id!);
  assert.match(manager.status(id!).watchdog ?? "", /same tool call repeated 10 times/);
});
