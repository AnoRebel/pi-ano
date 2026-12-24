import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAssistantMessageEventStream, type Api, type AssistantMessage, type Model, type TranscriptContext } from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime, SessionManager, type ExtensionAPI, type ExtensionToolContext, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { setSubagentCheck } from "@anorebel/pi-ano-shared";
import { FileArtifacts } from "../src/artifacts.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { Owner, type Wake } from "../src/owner.ts";
import { profilesIn, quietCall, type QuietHost } from "../src/quiet.ts";
import type { Profile, RunRecord } from "../src/types.ts";
import register from "../src/index.ts";
import { councilMembers, councilSteps } from "../src/council.ts";
import { planStep } from "../src/missions.ts";
import { customAgentsNote } from "../src/templates.ts";
import { boot, temp, until } from "./helpers.ts";

const automode = fileURLToPath(new URL("../../automode/dist/index.js", import.meta.url));

test("quietCall: only calls whose runs are all gated, read-only Pi sessions pass", async t => {
  const root = await temp(t);
  const custom: Profile = { name: "loader", description: "", mode: "inspect", prompt: "", source: "runtime", extensions: ["/x.js"] } as Profile;
  const runs: Record<string, Partial<RunRecord>> = {
    look: { model: "a/b", mode: "inspect", state: "completed" }, live: { model: "a/b", mode: "edit", state: "running" },
    done: { model: "a/b", mode: "edit", state: "completed" }, ext: { model: "acp/claude", mode: "inspect", state: "running" },
  };
  const host: QuietHost = { gated: () => true, run: id => runs[id] as RunRecord | undefined,
    profiles: profilesIn(path.join(root, "agent"), root, new Map([["loader", custom]]), () => ({ reviewer: { acp: "claude" } })) };
  const quiet = (input: Record<string, unknown>, over: Partial<QuietHost> = {}) => quietCall(input, { ...host, ...over }).catch(() => false);
  for (const input of [
    { action: "list" }, { action: "status", id: "x" }, { action: "wait" }, { action: "stop", id: "x" },
    { action: "run", tasks: [{ task: "t" }] }, { action: "run", tasks: [{ task: "t", template: "scout" }] },
    { tasks: [{ task: "nested" }] }, { action: "chain", tasks: [{ task: "a", step: 1 }, { task: "b", template: "scout" }] },
    { action: "steer", id: "live", message: "m" }, { action: "reply", id: "live", requestId: "r", message: "m" }, { action: "resume", id: "look" },
  ]) assert.equal(await quiet(input), true, JSON.stringify(input));
  for (const input of [
    { action: "run", tasks: [{ task: "t", mode: "edit" }] }, { action: "run", tasks: [{ task: "t", model: "edit" }] },
    { action: "run", tasks: [{ task: "t", template: "worker" }] }, { action: "run", tasks: [{ task: "t", template: "missing" }] },
    { action: "run", tasks: [{ task: "t", acp: "claude" }] }, { action: "run", tasks: [{ task: "t", template: "reviewer", mode: "inspect" }] },
    { action: "run", tasks: [{ task: "t", template: "loader" }] }, { action: "run", tasks: [{ task: "a" }, { task: "b", mode: "edit" }] },
    { action: "run", tasks: [] }, { action: "council", input: "x" }, { action: "schedule", op: "list" }, {},
    { action: "resume", id: "done" }, { action: "steer", id: "ext", message: "m" }, { action: "steer", id: "unknown", message: "m" },
  ]) assert.equal(await quiet(input), false, JSON.stringify(input));
  assert.equal(await quiet({ action: "run", tasks: [{ task: "t" }] }, { gated: () => false }), false, "ungated children ask");
});

test("custom agents: they count for approval by what they are, sit on councils, and planners are told about them", async t => {
  const root = await temp(t), agentDir = path.join(root, "agent"), templates = path.join(agentDir, "subagent-templates");
  assert.equal(await customAgentsNote(agentDir, root), "", "built-in agents need no note");
  await mkdir(templates, { recursive: true });
  const write = (name: string, mode: string, extra = "") => writeFile(path.join(templates, `${name}.md`), `---\nname: ${name}\ndescription: Knows ${name}\nmode: ${mode}\n${extra}---\nBe ${name}.\n`);
  await write("historian", "inspect", "memory: true\n"); await write("fixer", "edit"); await write("outsider", "inspect", "acp: claude\n");
  const host = (members: string[]): QuietHost => ({ gated: () => true, run: () => undefined, profiles: profilesIn(agentDir, root, new Map(), () => ({})),
    council: (question, options) => councilSteps(question, councilMembers(members, []), undefined, options.purpose && { purpose: options.purpose }).flatMap(step => step.tasks) });
  const run = (template: string) => quietCall({ action: "run", tasks: [{ task: "t", template }] }, host([]));
  assert.deepEqual([await run("historian"), await run("fixer"), await run("outsider")], [true, false, false]);
  assert.equal(await quietCall({ action: "council", input: "q" }, host(["historian", "a/b"])), true);
  assert.equal(await quietCall({ action: "council", input: "q", purpose: "validate", repair: true }, host(["historian", "a/b"])), true);
  assert.equal(await quietCall({ action: "council", input: "q" }, host(["historian", "fixer"])), false, "a member that can edit asks");
  assert.equal(await quietCall({ action: "council", input: "q" }, host(["outsider", "a/b"])), false);
  const note = await customAgentsNote(agentDir, root);
  assert.match(note, /- historian \(inspect\): Knows historian\n/);
  assert.match(note, /- fixer \(edit\)/);
  assert.doesNotMatch(note, /- worker/);
  assert.match(planStep("ship", note).tasks[0]!.task, /fixer \(edit\)[\s\S]*End your reply with the plan as a JSON list/);
});

test("a question asked while the agent works wakes it when it is about to stop, and not at all once answered", async t => {
  const root = await temp(t), agentDir = path.join(root, "agent"), cwd = path.join(root, "repo");
  await mkdir(agentDir); await mkdir(cwd);
  await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));
  const runtime = await ModelRuntime.create({ authPath: path.join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false });
  runtime.registerProvider("fixture", {
    api: "openai-completions", baseUrl: "http://invalid.test", apiKey: "fake-only",
    models: [{ id: "test", name: "Fixture", reasoning: false, input: ["text"], cost: zero, contextWindow: 64000, maxTokens: 2048 }],
    streamSimple(model, context) {
      const asking = !context.messages.some(message => message.role === "toolResult");
      const message: AssistantMessage = { role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: asking ? [{ type: "toolCall", id: "ask", name: "contact_agent", arguments: { message: "Which API?" } }] : [{ type: "text", text: "done" }],
        usage: { input: 5, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 8, cost: { ...zero } }, stopReason: asking ? "toolUse" : "stop", timestamp: Date.now() };
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: asking ? "toolUse" : "stop", message }); stream.end(); });
      return stream;
    },
  });
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const hooks = new Map<string, (event?: unknown) => unknown>(), notices: string[] = [];
  let tool!: ToolDefinition;
  try {
    boot(register, {
      registerTool: (value: ToolDefinition) => { tool = value; }, registerCommand() {},
      on: (name: string, handler: () => unknown) => { hooks.set(name, handler); return () => {}; },
      getThinkingLevel: () => "off", appendEntry() {}, sendMessage: (message: { content: string }) => { notices.push(message.content); },
      events: { on: () => () => {}, emit() {} },
    } as unknown as ExtensionAPI);
    const model = runtime.getPhysicalModel("fixture", "test")!;
    const ctx = { cwd, mode: "tui", isIdle: () => false, isProjectTrusted: () => true, modelRegistry: new ModelRegistry(runtime), model,
      scopedModels: [{ model, thinkingLevel: "off" }], sessionManager: SessionManager.inMemory(cwd), ui: { setWidget() {} } } as unknown as ExtensionToolContext;
    const execute = async (input: unknown) => (await tool.execute("call", input, undefined, undefined, ctx)).structuredContent as { runs: { id: string }[]; state: string; question: { id: string } };
    const ask = async () => {
      const { runs: [run] } = await execute({ action: "run", tasks: [{ task: "go" }] });
      let view = await execute({ action: "status", id: run!.id });
      for (let i = 0; i < 500 && !view.question; i++) { await new Promise(resolve => setTimeout(resolve, 5)); view = await execute({ action: "status", id: run!.id }); }
      return { id: run!.id, requestId: view.question.id };
    };
    const asked = () => notices.filter(text => text.startsWith("Sub-agent question")).length;
    const answered = await ask();
    await execute({ action: "reply", ...answered, message: "v2" });
    hooks.get("turn_end")!({ toolResults: [] });
    assert.equal(asked(), 0, "an answered question wakes nobody");
    const open = await ask();
    hooks.get("turn_end")!({ toolResults: [{}] });
    assert.equal(asked(), 0, "mid-work turns do not flush");
    // The wake-up is handed over just after the question shows in status.
    await until(() => { hooks.get("turn_end")!({ toolResults: [] }); return asked() > 0; });
    assert.equal(asked(), 1);
    hooks.get("agent_settled")!();
    assert.equal(asked(), 1, "sent once");
    await execute({ action: "reply", ...open, message: "v2" });
    await until(() => notices.some(text => text.startsWith("Sub-agent finished")));
  } finally {
    await hooks.get("session_shutdown")?.();
    if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before;
  }
});

const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
type Call = { name: string; arguments: Record<string, unknown> };

test("real child sessions under automode, no one to ask: messages, board, questions and read-only nesting work; secrets stay refused", { skip: !existsSync(automode) && "build automode first" }, async t => {
  const root = await temp(t), cwd = path.join(root, "repo"), agentDir = path.join(root, "agent");
  await mkdir(cwd); await mkdir(path.join(agentDir, "pi-ano"), { recursive: true });
  await writeFile(path.join(cwd, ".env"), "TOKEN=SECRET_VALUE\n");
  await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));
  await writeFile(path.join(agentDir, "pi-ano", "automode.json"), JSON.stringify({ version: 1, enabled: true, mode: "ask-risk" }));
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => { if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before; });

  const script: Record<string, Call[]> = {
    SENDER: [
      { name: "message", arguments: { text: "to the agent" } },
      { name: "message", arguments: { to: "listener", text: "hello sibling" } },
      { name: "board", arguments: { key: "fact", text: "board note" } },
      { name: "contact_agent", arguments: { message: "Which API?" } },
      { name: "subagent", arguments: { tasks: [{ task: "NESTED look" }] } },
      { name: "read", arguments: { path: ".env" } },
    ],
    LISTENER: [{ name: "contact_agent", arguments: { message: "wait for the sender" } }, { name: "board", arguments: { key: "fact" } }],
    NESTED: [],
  };
  const seen: Record<string, string> = {};
  const runtime = await ModelRuntime.create({ authPath: path.join(agentDir, "auth.json"), modelsPath: null, modelsStorePath: path.join(agentDir, "catalog.json"), refreshOnCreate: false });
  const registry = new ModelRegistry(runtime);
  registry.registerProvider("fixture", {
    api: "openai-completions", baseUrl: "http://invalid.test", apiKey: "fixture-not-a-secret",
    models: [{ id: "test", name: "Fixture", reasoning: false, input: ["text"], cost: zero, contextWindow: 64000, maxTokens: 2048 }],
    streamSimple: (model: Model<Api>, context: TranscriptContext) => {
      const text = JSON.stringify(context.messages);
      const first = JSON.stringify(context.messages.find(message => message.role === "user"));
      const who = Object.keys(script).find(name => first.includes(name))!;
      seen[who] = text;
      const next = script[who]![context.messages.filter(message => message.role === "toolResult").length];
      const message: AssistantMessage = { role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: next ? [{ type: "toolCall", id: `${who}-${next.name}-${Math.random()}`, ...next }] : [{ type: "text", text: `${who} report` }],
        usage: { input: 5, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 8, cost: { ...zero } }, stopReason: next ? "toolUse" : "stop", timestamp: Date.now() };
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: next ? "toolUse" : "stop", message }); stream.end(); });
      return stream;
    },
  } as never);
  const own = new Owner({ owner: "root", config: { ...DEFAULT_CONFIG }, store: new FileArtifacts(path.join(root, "runs")), admitted: 0, agentDir,
    link: { registry, agentModel: "fixture/test", thinking: "off", scoped: [], extensions: [automode] }, unsafeCleanup() {}, assertLaunchable() {} });
  t.after(() => own.shutdown(false));
  setSubagentCheck((input, base) => quietCall(input, { gated: () => true, run: () => undefined, profiles: profilesIn(agentDir, base, new Map(), () => ({})) }));
  const wakes: Wake[] = [];
  own.attach({ changed() {}, recorded() {}, admissions() {}, deliver: wake => wakes.push(wake), runtimeAgents: new Map() });
  const [sender, listener] = await own.start([{ task: "SENDER go", name: "sender" }, { task: "LISTENER go", name: "listener" }], cwd);
  const answer = async (id: string, text: string) => {
    for (let i = 0; i < 1000; i++) {
      const run = own.manager.status(id);
      if (run.question) { await own.manager.reply(id, run.question.id, text); return; }
      if (run.endedAt) throw new Error(`run ended without asking: ${run.state} ${run.error ?? ""} ${seen.SENDER ?? ""}`);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error("no question arrived");
  };
  await answer(sender!, "Use the v2 API");
  const done = await own.manager.settledRecord(sender!);
  await answer(listener!, "go on");
  await own.manager.settledRecord(listener!);
  assert.equal(done.state, "completed", done.error);
  assert.deepEqual(wakes.flatMap(wake => wake.kind === "mail" ? [wake.mail.text] : []), ["to the agent"]);
  assert.match(seen.SENDER!, /Use the v2 API/);
  assert.match(seen.SENDER!, /NESTED report/);
  assert.match(seen.LISTENER!, /hello sibling/);
  assert.match(seen.LISTENER!, /board note/);
  assert.doesNotMatch(seen.SENDER!, /SECRET_VALUE/, "a child with no one to ask is refused the secret file");
  assert.match(seen.SENDER!, /non-interactive/);
});
