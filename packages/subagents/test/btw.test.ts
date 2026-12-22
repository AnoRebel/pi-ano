import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime, SessionManager, type ExtensionAPI, type ExtensionCommandContext, type ExtensionToolContext, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import register from "../src/index.ts";
import { BTW_NOTE, parseQuestion, sideModel, threadText } from "../src/btw.ts";
import { DEFAULT_CONFIG, parseConfig } from "../src/config.ts";
import { HumanState, stateLabel } from "../src/presentation.ts";
import { RunManager } from "../src/runs.ts";
import { DESCRIPTION } from "../src/tool.ts";
import type { RunRecord } from "../src/types.ts";
import { boot, MemoryStore, plan, temp, until, waitForAbort } from "./helpers.ts";

test("--save and the question parse; the side model falls back to the main one and says so", () => {
  assert.deepEqual(parseQuestion("  --save why is it slow? "), { text: "why is it slow?", save: true });
  assert.deepEqual(parseQuestion("why --save here --save"), { text: "why --save here", save: true });
  assert.deepEqual(parseQuestion("plain"), { text: "plain", save: false });
  assert.deepEqual(parseQuestion("--save"), { text: "", save: true });
  const main = { provider: "main", id: "big" }, cheap = { provider: "cheap", id: "small" };
  const registry = { find: (provider: string, id: string) => [main, cheap].find(model => model.provider === provider && model.id === id), hasConfiguredAuth: (model: { id: string }) => model.id !== "nokey" };
  const ctx = { model: main, modelRegistry: registry } as never;
  assert.equal(sideModel(ctx, "cheap/small", "off").model, "cheap/small");
  const unknown = sideModel(ctx, "cheap/missing", "off");
  assert.equal(unknown.model, undefined, "the run then uses the main model");
  assert.match(unknown.warning!, /not a known model; using the main model/);
  assert.match(sideModel({ model: undefined, modelRegistry: registry } as never, undefined, "off").error!, /No model for \/btw/);
  assert.deepEqual(parseConfig({ btw: { model: "cheap/small", thinking: "low" } }).btw, { model: "cheap/small", thinking: "low" });
  assert.throws(() => parseConfig({ btw: { model: "alias" } }), /exact provider\/id/);
  assert.throws(() => parseConfig({ btw: { tools: [] } }), /tools/);
  assert.equal(threadText({ id: "x", mode: "btw", exchanges: [{ question: "a?", answer: "A." }, { question: "b?" }] }), "Q: a?\n\nA: A.\n\n---\n\nQ: b?");
});

test("side runs read as btw, take no slot or workspace claim, and keep the roster entry once answered", async () => {
  const state = new HumanState();
  const base = { owner: "o", mode: "edit", cwd: "/w", workspace: "/w", model: "m/x", thinking: "off", startedAt: "", elapsedMs: 0, metadataPath: "/m" } as const;
  const scout = { ...base, id: "a", agent: "scout", task: "Map", state: "running" } as RunRecord;
  const side = { ...base, id: "b", agent: "btw", task: "what is x?", state: "completed", side: true } as RunRecord;
  const second = { ...side, id: "c" };
  state.remember([scout, side, second]);
  assert.deepEqual([state.name(scout), state.name(side), state.name(second)], ["Scout 1", "btw", "btw 2"]);
  assert.equal(state.title(side), "btw · what is x?");
  assert.equal(stateLabel(side), "Answered");
  assert.deepEqual(state.visible([scout, side]).map(run => run.id), ["a"]);
  state.keep = "b";
  assert.deepEqual(state.visible([scout, side]).map(run => run.id), ["a", "b"], "the current thread stays listed");

  const manager = new RunManager({ owner: "o", config: { ...DEFAULT_CONFIG, maxConcurrent: 1 }, store: new MemoryStore(), notify: async () => {} } as never);
  const busy = plan(waitForAbort, { mode: "edit" });
  const [worker] = await manager.launch([busy]);
  const [sideId] = await manager.launch([plan(undefined, { mode: "edit" })], undefined, { side: true });
  assert.equal(manager.status(sideId!).side, true);
  assert.equal(manager.activeCount, 1, "the side run takes none of the agent's slots");
  await manager.settled(sideId!);
  await manager.stop(worker!);
  await manager.shutdown();
});

test("/btw never wakes the agent, continues its thread, --save shows a note outside the context, inject sends one message", async t => {
  const root = await temp(t), agentDir = path.join(root, "agent"), cwd = path.join(root, "repo");
  await mkdir(agentDir); await mkdir(cwd);
  await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));
  const runtime = await ModelRuntime.create({ authPath: path.join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false });
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const seen: string[] = [];
  let calls = 0;
  runtime.registerProvider("fixture", {
    api: "openai-completions", baseUrl: "http://invalid.test", apiKey: "fake-only",
    models: [{ id: "test", name: "Fixture", reasoning: false, input: ["text"], cost, contextWindow: 64000, maxTokens: 2048 }],
    streamSimple(model, context) {
      seen.push(JSON.stringify(context.messages));
      const failing = JSON.stringify(context.messages.at(-1)).includes("FAIL");
      const message: AssistantMessage = {
        role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: [{ type: "text", text: `Side answer ${++calls}` }],
        usage: { input: 5, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 8, cost }, stopReason: failing ? "error" : "stop", timestamp: Date.now(),
        ...(failing ? { errorMessage: "fixture refused: bad request" } : {}),
      };
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        stream.push(failing ? { type: "error", reason: "error", error: message } : { type: "done", reason: "stop", message });
        stream.end();
      });
      return stream;
    },
  });
  const previousDir = process.env.PI_CODING_AGENT_DIR;
  const hooks = new Map<string, (...args: unknown[]) => unknown>();
  const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
  const wakes: unknown[] = [], users: { content: string; options?: unknown }[] = [], entries: { type: string; data: unknown }[] = [], notes: string[] = [], views: unknown[] = [];
  const renderers = new Map<string, unknown>();
  let tool!: ToolDefinition;
  try {
    process.env.PI_CODING_AGENT_DIR = agentDir;
    boot(register, {
      registerTool: (value: ToolDefinition) => { tool = value; },
      registerCommand: (name: string, command: Parameters<ExtensionAPI["registerCommand"]>[1]) => commands.set(name, command),
      registerEntryRenderer: (type: string, renderer: unknown) => renderers.set(type, renderer),
      on: (name: string, handler: (...args: unknown[]) => unknown) => { hooks.set(name, handler); return () => {}; },
      getThinkingLevel: () => "off",
      appendEntry: (type: string, data: unknown) => entries.push({ type, data }),
      sendMessage: (message: unknown) => wakes.push(message),
      sendUserMessage: (content: string, options?: unknown) => users.push({ content, options }),
    } as unknown as ExtensionAPI);
    // Zero tokens for the main agent: the one tool and its description are unchanged, and nothing edits prompts or context.
    assert.equal(tool.name, "subagent");
    assert.equal(tool.description, DESCRIPTION);
    for (const hook of ["before_agent_start", "context", "context_with_system"]) assert(!hooks.has(hook), `no ${hook} hook`);
    for (const name of ["btw", "side", "btw:new", "btw:ask", "btw:tangent", "btw:inject", "btw:summarize", "btw:clear"]) assert(commands.get(name)?.description, `/${name} explains itself`);
    assert(renderers.has(BTW_NOTE));

    const sessionManager = SessionManager.inMemory(cwd);
    sessionManager.appendMessage({ role: "user", content: [{ type: "text", text: "MAIN_CONVERSATION" }], timestamp: Date.now() });
    const fixture = runtime.getPhysicalModel("fixture", "test")!;
    const ctx = {
      cwd, mode: "tui", hasUI: true, isProjectTrusted: () => true, isIdle: () => false, modelRegistry: new ModelRegistry(runtime), model: fixture,
      scopedModels: [], sessionManager,
      ui: { setWidget() {}, notify: (message: string) => notes.push(message), custom: (...args: unknown[]) => { views.push(args); return Promise.resolve(); } },
    } as unknown as ExtensionCommandContext;
    const command = (name: string, args: string) => commands.get(name)!.handler(args, ctx);
    const tools = (input: unknown) => tool.execute("call", input, undefined, undefined, ctx as unknown as ExtensionToolContext);

    await command("btw", "");
    assert.match(notes.at(-1)!, /^Usage: \/btw <question>/, "no thread: a one-line hint");
    await command("btw:inject", "");
    assert.match(notes.at(-1)!, /Nothing to send: there is no side thread/);

    await command("btw", "--save what does MAIN_CONVERSATION mean?");
    await until(() => notes.some(note => note.startsWith("btw answered")));
    assert(notes.some(note => /^btw: asking · Esc returns to your input/.test(note)), "started");
    assert(views.length >= 1, "the viewer opens at once");
    assert(seen[0]!.includes("MAIN_CONVERSATION"), "/btw starts from the conversation (fork)");
    await until(() => entries.some(entry => entry.type === BTW_NOTE));
    assert.deepEqual(entries.find(entry => entry.type === BTW_NOTE)!.data, { question: "what does MAIN_CONVERSATION mean?", answer: "Side answer 1" },
      "--save is a custom entry: shown in the chat, never in the agent's context");

    const listed = await tools({ action: "status" });
    assert.deepEqual((listed.details as { runs: unknown[] }).runs, [], "the agent's tool does not see side runs");
    assert.deepEqual((await tools({ action: "wait" })).details, { runs: [], note: "Nothing is running." });

    const answered = notes.length;
    await command("btw", "and the second?");
    await until(() => notes.slice(answered).some(note => note.startsWith("btw answered")));
    assert(notes.slice(answered).some(note => note === "btw: continuing with your message"), "continued");
    assert.equal(calls, 2);
    assert(seen[1]!.includes("Side answer 1") && seen[1]!.includes("and the second?"), "the same conversation continues");
    const runs = (entries.filter(entry => entry.type === "pi-ano-subagents:run").map(entry => entry.data as RunRecord));
    assert.equal(new Set(runs.map(run => run.id)).size, 1, "one run for the thread");
    assert(runs.every(run => run.side));

    assert.deepEqual(wakes, [], "no wake-up, question or result ever reached the agent");
    await command("btw:inject", "use this");
    assert.equal(users.length, 1, "exactly one visible message");
    assert.match(users[0]!.content, /^Here is a side conversation I had \(\/btw\)\. use this\n\nQ: what does MAIN_CONVERSATION mean\?\n\nA: Side answer 1\n\n---\n\nQ: and the second\?\n\nA: Side answer 2$/);
    assert.deepEqual(users[0]!.options, { deliverAs: "followUp" }, "queued while the agent works");
    await command("btw:inject", "");
    assert.match(notes.at(-1)!, /Nothing to send/, "inject closes the thread");
    assert.equal(users.length, 1);
    await command("btw:new", "FAIL please");
    await until(() => notes.some(note => note.startsWith("btw failed:")));
    assert.match(notes.find(note => note.startsWith("btw failed:"))!, /fixture refused: bad request · \/btw <text> tries again in this thread/, "the reason and what to do next");
    assert.deepEqual(wakes, [], "a failed side run does not wake the agent either");
  } finally {
    await (hooks.get("session_shutdown") as (() => Promise<void>) | undefined)?.();
    if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previousDir;
  }
});
