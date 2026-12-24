import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAssistantMessageEventStream, getCurrentTools,
  type AssistantMessage, type AssistantMessageEventStream, type Api, type Model, type TranscriptContext,
} from "@earendil-works/pi-ai";
import { ModelRuntime, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { childExtensions } from "../src/index.ts";
import { FileArtifacts } from "../src/artifacts.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { RunManager } from "../src/runs.ts";
import { prepareNative } from "../src/session.ts";
import { temp, testProfiles } from "./helpers.ts";

// automode's built extension; `bun run ci` builds before it tests.
const automode = fileURLToPath(new URL("../../automode/dist/index.js", import.meta.url));
const relayServer = fileURLToPath(new URL("../../automode/dist/relay-server.js", import.meta.url));

const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
function response(model: Model<Api>, content: AssistantMessage["content"], stopReason: "stop" | "toolUse" = "stop"): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  const message: AssistantMessage = {
    role: "assistant", api: model.api, provider: model.provider, model: model.id,
    content, usage: { input: 5, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 8, cost: { ...zero } },
    stopReason, timestamp: Date.now(),
  };
  queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: stopReason, message }); stream.end(); });
  return stream;
}

function bus() {
  const handlers = new Map<string, ((data: unknown) => void)[]>();
  return {
    on(name: string, handler: (data: unknown) => void) { handlers.set(name, [...handlers.get(name) ?? [], handler]); return () => {}; },
    emit(name: string, data: unknown) { for (const handler of handlers.get(name) ?? []) handler(data); },
  };
}

test("childExtensions: the owner's registered carriers plus the /automode extension, which goes along even without a carrier", () => {
  const key = Symbol.for("pi-subagents.required-child-extensions.v1");
  const root = globalThis as unknown as Record<symbol, unknown>;
  const before = root[key];
  const pi = { getCommands: () => [{ name: "automode", sourceInfo: { path: "/x/automode/dist/index.js" } }] } as unknown as ExtensionAPI;
  try {
    root[key] = undefined;
    assert.deepEqual(childExtensions(pi, "owner"), ["/x/automode/dist/index.js"], "print mode has no relay: the child still loads the gate");
    root[key] = { version: 1, bySession: new Map([["owner", [{ id: "automode-relay", path: "/x/run/child.ts" }]]]) };
    assert.deepEqual(childExtensions(pi, "owner"), ["/x/run/child.ts", "/x/automode/dist/index.js"]);
    assert.deepEqual(childExtensions(pi, "someone-else"), ["/x/automode/dist/index.js"]);
    assert.deepEqual(childExtensions({ getCommands: () => { throw new Error("not bound"); } } as unknown as ExtensionAPI, "owner"), ["/x/run/child.ts"]);
    root[key] = { version: 2, bySession: new Map() };
    assert.deepEqual(childExtensions(pi, "owner"), ["/x/automode/dist/index.js"], "an unknown registry version is ignored");
  } finally { root[key] = before; }
});

test("real SDK + automode relay: a child's approvals and ask_user_question reach the owning session", { skip: !existsSync(automode) && "build automode first" }, async t => {
  const root = await temp(t), cwd = path.join(root, "repo"), agentDir = path.join(root, "agent");
  await mkdir(cwd); await mkdir(agentDir);
  await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));
  const envBefore = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => { if (envBefore === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = envBefore; });

  // The owning session's automode relay, with a fake human.
  const { attachRelay } = await import(relayServer) as typeof import("../../automode/src/relay-server.ts");
  const decisions: string[] = [];
  const questions: unknown[] = [];
  const parent = { events: bus(), on() {}, registerTool() {} } as unknown as ExtensionAPI;
  const relay = attachRelay(parent, {
    agentDir,
    decide: async request => { decisions.push(request.tool); return request.tool === "bash" ? { allow: false, note: "OWNER_DENIED" } : { allow: true }; },
    ask: async request => { questions.push(request.input); return { content: [{ type: "text", text: "OWNER_ANSWERED_BLUE" }], details: { answers: [], cancelled: false } }; },
  });
  t.after(() => relay.dispose());
  await relay.start({ hasUI: true, sessionManager: { getSessionId: () => "owner-session" }, ui: { notify() {} } } as unknown as ExtensionContext);
  assert(relay.active(), "the owning relay opened its socket and registered its carrier");

  const extensions = childExtensions({ getCommands: () => [{ name: "automode", sourceInfo: { path: automode } }] } as unknown as ExtensionAPI, "owner-session");
  assert.equal(extensions.length, 2);

  let tools: string[] = [];
  let results: string[] = [];
  const runtime = await ModelRuntime.create({ authPath: path.join(agentDir, "auth.json"), modelsPath: null, modelsStorePath: path.join(agentDir, "catalog.json"), refreshOnCreate: false });
  runtime.registerProvider("fixture", {
    api: "openai-completions", baseUrl: "http://invalid.test", apiKey: "fixture-not-a-secret",
    models: [{ id: "test", name: "Fixture", reasoning: false, input: ["text"], cost: zero, contextWindow: 64000, maxTokens: 2048 }],
    streamSimple: (model: Model<Api>, context: TranscriptContext) => {
      const done = context.messages.filter(message => message.role === "toolResult");
      if (!done.length) {
        tools = getCurrentTools(context.messages).map(tool => tool.name).sort();
        return response(model, [
          { type: "toolCall", id: "q1", name: "ask_user_question", arguments: { questions: [{ question: "Colour?", header: "Colour", options: [{ label: "Blue", description: "b" }, { label: "Red", description: "r" }] }] } },
          { type: "toolCall", id: "b1", name: "bash", arguments: { command: "echo SHOULD_NOT_RUN" } },
        ], "toolUse");
      }
      results = done.map(message => JSON.stringify(message.content));
      return response(model, [{ type: "text", text: "Report with evidence." }]);
    },
  });
  const manager = new RunManager({ owner: "owner-session", config: { ...DEFAULT_CONFIG }, store: new FileArtifacts(path.join(root, "runs")) });
  t.after(() => manager.shutdown());
  const [id] = await manager.launch([prepareNative({
    agentDir, cwd, workspace: cwd, runtime, checkAuth: () => true, task: { mode: "edit", task: "Ask, then run a command" },
    profile: testProfiles().get("worker")!, agentModel: "fixture/test", agentThinking: "off", scopedModels: () => [], extensions,
  })]);
  await manager.settled(id!);
  assert.equal(manager.status(id!).state, "completed", manager.status(id!).error ?? "no error");
  assert(tools.includes("ask_user_question"), `child tools: ${tools.join(", ")}`);
  assert.equal(questions.length, 1, "the question was answered by the owning session");
  assert(decisions.includes("bash"), `approvals asked of the owner: ${decisions.join(", ")}`);
  assert.match(results.join("\n"), /OWNER_ANSWERED_BLUE/);
  assert.match(results.join("\n"), /OWNER_DENIED/);
  assert(!results.join("\n").includes("SHOULD_NOT_RUN\\n"), "the denied command never ran");
});
