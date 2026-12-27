import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime, SessionManager, type ExtensionAPI, type ExtensionToolContext, type Theme, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Check } from "typebox/value";
import register from "../src/index.ts";
import { OutputSchema } from "../src/tool.ts";
import type { RunRecord } from "../src/types.ts";
import { boot, temp, until } from "./helpers.ts";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text, bg: (_color: string, text: string) => text } as unknown as Theme;
const text = (result: { content: { type: string; text?: string }[] }) => result.content.map(block => block.text ?? "").join("\n");

test("wait shows cards, ctrl+b ends it early without stopping runs, failed runs explain themselves, and @mentions route to the run", async t => {
  let clock: (() => void) | undefined;
  const setInterval = globalThis.setInterval;
  t.mock.method(globalThis, "setInterval", ((fn: () => void, ms: number) => { if (ms === 1000) clock = fn; return setInterval(fn, ms); }) as typeof setInterval);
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
    streamSimple(model, context, options) {
      const turn = ++calls;
      seen.push(JSON.stringify(context.messages));
      const message = (content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"]): AssistantMessage => ({
        role: "assistant", api: model.api, provider: model.provider, model: model.id, content,
        usage: { input: 5, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 8, cost }, stopReason, timestamp: Date.now(),
      });
      const stream = createAssistantMessageEventStream();
      if (turn === 1) {
        // Says something, then looks around: the partial output a failure report quotes.
        const first = message([{ type: "text", text: "Halfway: the parser looks fine so far." }, { type: "toolCall", id: "ls", name: "ls", arguments: {} }], "toolUse");
        queueMicrotask(() => { stream.push({ type: "start", partial: first }); stream.push({ type: "done", reason: "toolUse", message: first }); stream.end(); });
      } else if (turn === 2) {
        // Works until stopped.
        const aborted = message([], "aborted");
        const end = () => { stream.push({ type: "error", reason: "aborted", error: aborted }); stream.end(); };
        if (options?.signal?.aborted) queueMicrotask(end); else options?.signal?.addEventListener("abort", end, { once: true });
        queueMicrotask(() => stream.push({ type: "start", partial: aborted }));
      } else {
        const done = message([{ type: "text", text: "Continued and finished." }], "stop");
        queueMicrotask(() => { stream.push({ type: "start", partial: done }); stream.push({ type: "done", reason: "stop", message: done }); stream.end(); });
      }
      return stream;
    },
  });
  const previousDir = process.env.PI_CODING_AGENT_DIR;
  const hooks = new Map<string, (event?: unknown, ctx?: unknown) => Promise<unknown>>(), notices: { content: string; details?: { isError?: boolean } }[] = [];
  const toasts: string[] = [], bus: [string, (data: unknown) => void][] = [], steering: ((event: unknown, ctx: unknown) => unknown)[] = [];
  let terminal: ((data: string) => { consume?: boolean } | undefined) | undefined;
  let tool!: ToolDefinition;
  try {
    process.env.PI_CODING_AGENT_DIR = agentDir;
    boot(register, {
      registerTool: (value: ToolDefinition) => { tool = value; }, registerCommand() {},
      on: (name: string, handler: () => Promise<void>) => { hooks.set(name, handler); if (name === "input") steering.push(handler); return () => {}; },
      events: { on: (name: string, handler: (data: unknown) => void) => { bus.push([name, handler]); return () => {}; }, emit: (name: string, data: unknown) => { for (const [on, handler] of bus) if (on === name) handler(data); } },
      getThinkingLevel: () => "off", appendEntry() {},
      sendMessage: (message: { content: string; details?: { isError?: boolean } }) => { notices.push(message); },
    } as unknown as ExtensionAPI);
    const ctx = { cwd, mode: "tui", hasUI: true, isProjectTrusted: () => true, modelRegistry: new ModelRegistry(runtime), scopedModels: [],
      sessionManager: SessionManager.inMemory(cwd),
      ui: { setWidget() {}, notify: (message: string) => { toasts.push(message); },
        onTerminalInput: (handler: typeof terminal) => { terminal = handler; return () => { if (terminal === handler) terminal = undefined; }; } },
    } as unknown as ExtensionToolContext;
    const updates: { details: { waiting?: string[]; hint?: string } }[] = [];
    const execute = (input: unknown, onUpdate?: (update: never) => void) => tool.execute("call", input as never, undefined, onUpdate, ctx);
    const launch = await execute({ action: "run", tasks: [{ mode: "inspect", name: "reviewer", task: "Check the parser", model: "fixture/test" }] });
    const { runs: [receipt] } = launch.structuredContent as { runs: { id: string }[] };
    const id = receipt!.id;
    await until(() => calls >= 2);

    // 1 + 3: a blocking wait reports progress for cards; ctrl+b (and only ctrl+b) ends it, the run keeps going.
    const waiting = execute({ action: "wait", ids: [id] }, update => { updates.push(update); });
    await until(() => Boolean(terminal));
    assert.deepEqual(updates[0]!.details.waiting, [id]);
    assert.equal(updates[0]!.details.hint, "(ctrl+b to stop waiting)");
    const card = tool.renderResult!(updates[0] as never, { expanded: false, isPartial: true }, theme,
      { outputPad: 1, isPartial: true, isError: false, state: {}, toolCallId: "call", invalidate() {} } as never).render(80);
    assert.match(card.join("\n"), /Reviewer 1 +Check the parser/, "the wait draws the card of the run it waits on");
    assert.equal(terminal!("x"), undefined, "other keys pass through");
    assert.deepEqual(terminal!("\x02"), { consume: true });
    const early = await waiting;
    assert.equal(terminal, undefined, "the key is released once the wait returns");
    assert(Check(OutputSchema, early.structuredContent));
    assert.match(text(early), /stopped the wait \(ctrl\+b\)\. Nothing was stopped/);
    assert.equal((early.structuredContent as { runs: { state: string }[] }).runs[0]!.state, "running");
    assert.notEqual(early.isError, true);

    // The newest row owns the live card: a second wait's row shows it, the first one shrinks to a line.
    const draw = (row: string) => tool.renderResult!(updates[0] as never, { expanded: false, isPartial: true }, theme,
      { outputPad: 1, isPartial: true, isError: false, state: {}, toolCallId: row, invalidate() {} } as never).render(80).join("\n");
    assert.doesNotMatch(draw("call-2"), /shown below/);
    assert.match(draw("call"), /▸ .*shown below/);
    assert.doesNotMatch(draw("call-2"), /shown below/);
    // A message from the person ends a wait too, and says to answer it.
    const spoken = execute({ action: "wait", ids: [id] });
    await until(() => Boolean(terminal));
    for (const handler of steering) await handler({ type: "input", text: "what is taking so long?", source: "interactive", streamingBehavior: "steer" }, ctx);
    assert.match(text(await spoken), /The person sent a message, so the wait ended: answer it first\. Nothing was stopped/);

    // 6: "@reviewer-1 ..." steers the live run instead of reaching the agent.
    const routed = await hooks.get("input")!({ type: "input", text: "@reviewer-1 also check the lexer", source: "interactive" }, ctx);
    assert.deepEqual(routed, { action: "handled" });
    assert.match(toasts.at(-1)!, /^Reviewer 1: steered/);
    assert.deepEqual(await hooks.get("input")!({ type: "input", text: "@nobody hello", source: "interactive" }, ctx), { action: "continue" });

    // 5: a stopped run reaches the agent as an error with its last words, the reason, the transcript and a resume hint.
    await execute({ action: "stop", id });
    await until(() => notices.some(notice => notice.content.includes("did not finish")));
    const wake = notices.find(notice => notice.content.includes("did not finish"))!;
    assert.equal(wake.details?.isError, true);
    const status = await execute({ action: "status", id });
    assert.equal(status.isError, true);
    assert(Check(OutputSchema, status.structuredContent));
    const report = text(status);
    assert.match(report, /did not finish: stopped by the user/);
    assert.match(report, /Partial output before the failure:\n {2}Halfway: the parser looks fine so far\./);
    assert.match(report, /Transcript: .+\.jsonl/);
    assert.match(report, new RegExp(`"action":"resume","id":"${id}"`));
    assert.equal((status.details as RunRecord).resume?.kind, "cancelled");

    // 4: arguments sent as a JSON string are repaired, and the result says so.
    const repaired = await execute(JSON.stringify({ action: "status", id, ids: null }));
    assert.match(text(repaired), /arguments were malformed and repaired \(parsed the arguments from a JSON string; dropped null ids\)/);
    assert.deepEqual(tool.prepareArguments!({ action: "wait", ids: id, timeoutMs: "5000" }), { action: "wait", ids: [id], timeoutMs: 5000 });

    // 6 again: a settled run takes the message as a resume with its context.
    await hooks.get("input")!({ type: "input", text: "@reviewer continue from where you stopped", source: "interactive" }, ctx);
    assert.match(toasts.at(-1)!, /^Reviewer 1: resumed with your message/);
    await until(() => notices.some(notice => notice.content.includes('"state":"completed"')));
    assert(seen.at(-1)!.includes("continue from where you stopped"), "the person's message reaches the resumed run");

    // 2: a detached launch's row keeps redrawing from the runner's status; Pi re-renders the row inside invalidate.
    let renders = 0;
    const rowContext = { outputPad: 1, isPartial: false, isError: false, state: {}, toolCallId: "detached-call",
      invalidate() { if (++renders > 50) throw new Error("redraw loop"); render(); } };
    const render = () => tool.renderResult!({ content: [], details: { runner: "dddddddd-0000-4000-8000-000000000000", runs: [{ task: "x" }], note: "Receipt" } } as never,
      { expanded: false, isPartial: false }, theme, rowContext as never).render(80);
    assert.match(render().join("\n"), /detached runner dddddddd/, "before the runner reports, the plain line");
    clock!();
    clock!();
    assert(renders >= 1 && renders <= 4, `the clock redraws the row once per tick (${renders})`);
  } finally {
    await hooks.get("session_shutdown")?.();
    if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previousDir;
  }
});
