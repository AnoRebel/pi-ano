import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime, SessionManager, type ExtensionAPI, type ExtensionCommandContext, type ExtensionToolContext, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { visibleWidth, type Component } from "@earendil-works/pi-tui";
import register from "../src/index.ts";
import { GOAL_ENTRY, goalLine, goalProgress, goalSteps, goalsRoot, goalTree, parseGoalPlan, planLines, type Goal, type GoalView } from "../src/goals.ts";
import { parseConfig } from "../src/config.ts";
import { createSubagentsOwner } from "../src/settings.ts";
import { DESCRIPTION } from "../src/tool.ts";
import type { ChainState } from "../src/workflows.ts";
import { boot, deferred, temp, until } from "./helpers.ts";

const theme = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as never;

test("plans parse, tasks are numbered steps, progress follows the mission, and the line and tree read well at 80 columns", () => {
  const plan = parseGoalPlan("Looked around.\n```json\n" + JSON.stringify({
    objective: "Add CSV export to the reports page", requirements: ["npm test passes", "  "],
    tasks: [{ title: "Find the report data", task: "Map src/reports", template: "scout" }, { task: "Implement export\nin src/export.ts" }],
  }) + "\n```");
  assert.equal(plan.objective, "Add CSV export to the reports page");
  assert.deepEqual(plan.requirements, ["npm test passes"]);
  assert.deepEqual(plan.tasks.map(task => [task.title, task.template]), [["Find the report data", "scout"], ["Implement export", "worker"]]);
  assert.throws(() => parseGoalPlan("no plan here"), /no JSON block/);
  assert.throws(() => parseGoalPlan("```json\n{\"tasks\": []}\n```"), /1–12 tasks/);
  assert.deepEqual(parseGoalPlan("```json\n{\"tasks\": []}\n```", true).tasks, [], "a tweak may leave nothing to do");
  assert.equal(parseGoalPlan("```json\n[{\"task\": \"a\"}]\n```").tasks.length, 1, "a bare list works too");

  const steps = goalSteps(plan.objective, plan.tasks);
  assert.match(steps[1]!.tasks[0]!.task, /^Goal task 2\/2: Implement export\n\nImplement export\nin src\/export\.ts\n\nThis task is one part of the goal: Add CSV export/);
  assert(steps.every(step => step.gated), "each task is reviewed");
  const goal = { tasks: plan.tasks.map(task => task.title) };
  const record = { id: "c", name: "goal", state: "running" as const, step: 1, steps: 2, runs: [], startedAt: new Date(Date.now() - 720_000).toISOString(), usage: { input: 40_000, output: 8_000, cacheRead: 0, cacheWrite: 0, cost: 0 } };
  const state = (done: number, plan: ChainState["plan"]): ChainState => ({ version: 1, record, plan, base: "/", stepRuns: [], metadata: {}, done });
  const review = { kind: "gate" as const, tasks: [{ template: "reviewer", task: "Acceptance review" }] };
  assert.deepEqual(goalProgress(goal, state(0, steps)), { ...goalProgress(goal, state(0, steps)), done: 0, current: 1, phase: "working" });
  const reviewing = goalProgress(goal, state(1, [steps[0]!, review, steps[1]!]));
  assert.deepEqual([reviewing.done, reviewing.current, reviewing.phase], [0, 1, "reviewing"]);
  const retry = { ...steps[0]!, tasks: [{ ...steps[0]!.tasks[0]!, task: `${steps[0]!.tasks[0]!.task}\n\n## Review of your last attempt\n\nfix it` }] };
  assert.equal(goalProgress(goal, state(2, [steps[0]!, review, retry, steps[1]!])).phase, "revising");
  const second = goalProgress(goal, state(2, [steps[0]!, review, steps[1]!]));
  assert.deepEqual([second.done, second.current], [1, 2]);
  assert.equal(goalProgress(goal, state(4, [steps[0]!, review, steps[1]!, review])).done, 2);

  const view: GoalView = { id: "g", title: "Add CSV export", progress: second, tasks: goal.tasks, requirements: plan.requirements, objective: plan.objective, tokens: 48_000, review: "Looks right.\nVERDICT: PASS" };
  assert.equal(goalLine(view, undefined, theme, 200), "◎ Goal: Add CSV export · 1/2 tasks · now: Implement export · 12m · 48k tok  alt+g details");
  assert(visibleWidth(goalLine(view, undefined, theme, 40)) <= 40);
  const narrow = goalLine({ ...view, title: "Add CSV export to the reports page, with documentation and tests" }, undefined, theme, 80);
  assert.match(narrow.replace(/\x1b\[[0-9;]*m/g, ""), /^◎ Goal: Add CSV export to t… · 1\/2 tasks · now: Implement export · 12m · 48k tok$/, "a long title gives way to the progress at 80 columns");
  assert(visibleWidth(narrow) <= 80);
  assert.match(goalLine(undefined, { label: "planning", idea: "CSV export", since: Date.now() - 5000 }, theme, 80), /^◎ Goal: planning… · CSV export · 5s$/);
  assert.match(goalLine({ ...view, progress: { ...second, state: "interrupted", error: "Paused" } }, undefined, theme, 200), /paused · \/goal:resume/);
  assert.match(goalLine({ ...view, audit: { state: "fail", at: "" } }, undefined, theme, 200), /audit failed · \/goal:resume fixes it/);
  const tree = goalTree(view, theme, 80);
  assert.deepEqual(tree.filter(line => /^ {3}[✓●○]/.test(line)), ["   ✓ 1. Find the report data", "   ● 2. Implement export"]);
  assert(tree.includes("  Requirements") && tree.some(line => line.includes("VERDICT: PASS")), "requirements and the latest review");
  assert(tree.every(line => visibleWidth(line) <= 80));
  const dialog = planLines({ ...plan, tasks: [...plan.tasks, { title: "A rather long task title that keeps going well past the column limit of a narrow terminal", task: "x ".repeat(200) }] }, theme, 80, { audit: true });
  assert(dialog.every(line => visibleWidth(line) <= 80), "readable at 80 columns");
  assert(dialog.includes("Final audit: on (goal.audit, in the Subagents settings)"));
  assert(dialog.some(line => line.trim() === "…"), "long briefs are cut to two lines");
});

test("goal settings: audit, its model and thinking parse and save from the Subagents tab", async t => {
  assert.deepEqual(parseConfig({ goal: { audit: true, auditModel: "cheap/small", auditThinking: "low" } }).goal, { audit: true, auditModel: "cheap/small", auditThinking: "low" });
  assert.throws(() => parseConfig({ goal: { audit: "yes" } }), /goal\.audit/);
  assert.throws(() => parseConfig({ goal: { model: "x/y" } }), /model/);
  const dir = await temp(t), previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  try {
    const owner = createSubagentsOwner();
    owner.set("subagents:goal.audit", true);
    owner.set("subagents:goal.auditModel", "cheap/small");
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, "pi-ano", "subagents.json"), "utf8")), { goal: { audit: true, auditModel: "cheap/small" } });
    assert.throws(() => owner.set("subagents:goal.audit", "on"));
    owner.set("subagents:goal.auditModel", "");
    assert.equal((owner.rows() as Array<{ id: string; value: unknown }>).find(row => row.id === "subagents:goal.audit")!.value, true);
  } finally { if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous; }
});

/** A model that plans, works, reviews and audits on cue; `hold` keeps a task's worker busy until released. */
function fixture(runtime: ModelRuntime, options: { audits?: string[] } = {}) {
  const seen: { kind: string; text: string }[] = [];
  const holds = new Map<string, Promise<void>>();
  let planned = 0;
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  const reply = (text: string, kind: string): string => {
    if (kind === "planner") {
      planned++;
      if (text.includes("are done or under way")) return "```json\n" + JSON.stringify({ objective: "Greet and say farewell", tasks: [{ title: "Add a farewell", task: "Print bye in bye.txt" }], requirements: ["hello.txt and bye.txt exist"] }) + "\n```";
      const tasks = [{ title: "Add a greeting", task: "Write hello.txt" }, { title: "Check the greeting", task: "cat hello.txt" }];
      if (text.includes("Revise a goal's plan")) tasks.push({ title: "Document the greeting", task: "Mention hello.txt in README" });
      return "Plan:\n```json\n" + JSON.stringify({ objective: "Greet the user", tasks, requirements: ["hello.txt exists"] }) + "\n```";
    }
    if (kind === "audit") return options.audits?.shift() ?? "All met.\nVERDICT: PASS";
    if (kind === "review") return "Checked.\nVERDICT: PASS";
    return `Done: ${/Goal task (\d+)/.exec(text)?.[1] ?? "?"}`;
  };
  runtime.registerProvider("fixture", {
    api: "openai-completions", baseUrl: "http://invalid.test", apiKey: "fake-only",
    models: [{ id: "test", name: "Fixture", reasoning: false, input: ["text"], cost, contextWindow: 64000, maxTokens: 2048 }],
    streamSimple(model, context) {
      const text = JSON.stringify(context.messages.at(-1));
      const kind = text.includes("Plan it for them") || text.includes("Revise a goal") ? "planner" : text.includes("Final audit of a goal") ? "audit"
        : text.includes("Acceptance review") ? "review" : "worker";
      seen.push({ kind, text });
      const stream = createAssistantMessageEventStream();
      const task = /Goal task (\d+)\//.exec(text)?.[1];
      void (async () => {
        if (kind === "worker" && task) await holds.get(task);
        if (kind === "planner") await holds.get("planner");
        const message: AssistantMessage = {
          role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [{ type: "text", text: reply(text, kind) }],
          usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0, totalTokens: 1200, cost }, stopReason: "stop", timestamp: Date.now(),
        };
        stream.push({ type: "start", partial: message });
        stream.push({ type: "done", reason: "stop", message });
        stream.end();
      })();
      return stream;
    },
  });
  return { seen, holds, planned: () => planned };
}

interface Harness {
  command(name: string, args?: string): Promise<void>;
  notes: string[]; entries: { type: string; data: unknown }[]; wakes: { details?: { kind?: string } }[];
  dialogs: string[][]; answers: string[]; inputs: string[];
  widget(width?: number): string[]; shortcut(): void; click(): unknown;
  tool: ToolDefinition; tools: string[]; hooks: Map<string, (...args: unknown[]) => unknown>;
  ctx: ExtensionCommandContext;
}
async function harness(agentDir: string, cwd: string, runtime: ModelRuntime, sessionManager: SessionManager): Promise<Harness> {
  const hooks = new Map<string, (...args: unknown[]) => unknown>();
  const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
  const shortcuts = new Map<string, { handler: (ctx: unknown) => unknown }>();
  const notes: string[] = [], entries: { type: string; data: unknown }[] = [], wakes: { details?: { kind?: string } }[] = [], dialogs: string[][] = [];
  const answers: string[] = [], inputs: string[] = [], tools: string[] = [];
  let tool!: ToolDefinition;
  let widget: Component | undefined;
  boot(register, {
    registerTool: (value: ToolDefinition) => { tool = value; tools.push(value.name); },
    registerCommand: (name: string, command: Parameters<ExtensionAPI["registerCommand"]>[1]) => commands.set(name, command),
    registerShortcut: (key: string, shortcut: { handler: (ctx: unknown) => unknown }) => shortcuts.set(key, shortcut),
    on: (name: string, handler: (...args: unknown[]) => unknown) => { hooks.set(name, handler); return () => {}; },
    getThinkingLevel: () => "off",
    appendEntry: (type: string, data: unknown) => { entries.push({ type, data }); sessionManager.appendCustomEntry(type, data); },
    sendMessage: (message: { details?: { kind?: string } }) => wakes.push(message),
    sendUserMessage: () => {},
  } as unknown as ExtensionAPI);
  const tui = { requestRender() {} };
  const ctx = {
    cwd, mode: "tui", hasUI: true, isProjectTrusted: () => true, isIdle: () => true, modelRegistry: new ModelRegistry(runtime), model: runtime.getPhysicalModel("fixture", "test")!,
    scopedModels: [], sessionManager,
    ui: {
      notify: (message: string) => notes.push(message),
      setWidget: (key: string, factory: ((tui: unknown, theme: unknown) => Component) | undefined) => { if (key.includes("goal")) widget = factory?.(tui, theme); },
      custom: async (factory: (...args: unknown[]) => Component & { handleInput(data: string): void }) => {
        let result: unknown;
        const component = factory(tui, theme, { matches: () => false }, (value: unknown) => { result = value; });
        dialogs.push(component.render(80));
        component.handleInput(answers.shift() ?? "\x1b");
        return result;
      },
      input: async () => inputs.shift(),
      confirm: async () => true,
      select: async () => undefined,
    },
  } as unknown as ExtensionCommandContext;
  await (hooks.get("session_start") as (event: unknown, ctx: unknown) => Promise<void>)({}, ctx);
  return {
    command: async (name, args = "") => { await commands.get(name)!.handler(args, ctx); },
    notes, entries, wakes, dialogs, answers, inputs, tool, tools, hooks, ctx,
    widget: (width = 120) => widget?.render(width) ?? [],
    shortcut: () => { void shortcuts.get("alt+g")!.handler(ctx); },
    click: () => (widget as unknown as { handleMouse(event: unknown): unknown }).handleMouse({ type: "click", button: "left", x: 3, y: 1 }),
  };
}
async function setup(t: Parameters<typeof temp>[0], config: unknown) {
  const root = await temp(t), agentDir = path.join(root, "agent"), cwd = path.join(root, "repo");
  await mkdir(path.join(agentDir, "pi-ano"), { recursive: true }); await mkdir(cwd);
  await writeFile(path.join(agentDir, "settings.json"), JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }));
  if (config) await writeFile(path.join(agentDir, "pi-ano", "subagents.json"), JSON.stringify(config));
  const runtime = await ModelRuntime.create({ authPath: path.join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false });
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  t.after(() => { if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous; });
  return { agentDir, cwd, runtime };
}
const goalFile = async (agentDir: string): Promise<Goal> => {
  const { readdir } = await import("node:fs/promises");
  const [name] = (await readdir(goalsRoot(agentDir))).filter(file => file.endsWith(".json"));
  return JSON.parse(await readFile(path.join(goalsRoot(agentDir), name!), "utf8")) as Goal;
};

test("/goal: plan → edit → start, pause, resume with a note, tweak, audit fail then pass; focus survives a restart; no tokens for the agent", async t => {
  const { agentDir, cwd, runtime } = await setup(t, { goal: { audit: true } });
  const model = fixture(runtime, { audits: ["hello.txt is missing its newline.\nVERDICT: FAIL add the newline"] });
  const sessionManager = SessionManager.inMemory(cwd);
  const h = await harness(agentDir, cwd, runtime, sessionManager);
  try {
    // Zero tokens: one tool with its description unchanged, no prompt or context hooks, no skill text added.
    assert.deepEqual(h.tools, ["subagent"]);
    assert.equal(h.tool.description, DESCRIPTION);
    for (const hook of ["before_agent_start", "context", "context_with_system", "before_provider_request"]) assert(!h.hooks.has(hook), `no ${hook} hook`);

    await h.command("goal", "");
    assert.match(h.notes.at(-1)!, /^Usage: \/goal <idea>/);
    let release = deferred<void>();
    model.holds.set("planner", release.promise);
    const third = deferred<void>();
    model.holds.set("3", third.promise);
    await h.command("goal", "greet the user");
    assert.match(h.notes.at(-1)!, /^Planning the goal… the input stays free/, "the command returns at once");
    await until(() => h.widget().some(line => line.startsWith("◎ Goal: planning… · greet the user")));
    release.resolve();

    h.answers.push("e", "\r");
    h.inputs.push("add a docs task");
    await until(() => h.notes.some(note => note.startsWith("Goal started")), 10000);
    assert.equal(h.dialogs.length, 2, "the plan, then the revised plan");
    assert(h.dialogs.every(lines => lines.every(line => visibleWidth(line) <= 80)), "the dialog fits 80 columns");
    assert(h.dialogs[0]!.some(line => line.includes("1. Add a greeting")) && h.dialogs[0]!.some(line => line.includes("hello.txt exists")));
    assert(h.dialogs[1]!.some(line => line.includes("3. Document the greeting")), "Edit sent the note to the planner");
    assert(h.dialogs[0]!.some(line => line.includes("▸ Start")) && h.dialogs[0]!.some(line => line.includes("esc cancel")));
    assert.equal(model.planned(), 2);
    assert.match(h.notes.find(note => note.startsWith("Goal started"))!, /3 tasks, each reviewed · alt\+g expands/);

    // Pause holds after the running step; the line and its tree say so.
    let goal = await goalFile(agentDir);
    assert.deepEqual(goal.tasks, ["Add a greeting", "Check the greeting", "Document the greeting"]);
    await until(() => h.widget().some(line => /2\/3 tasks · now: Document the greeting/.test(line)), 10000);
    await h.command("goal:pause");
    assert.match(h.notes.at(-1)!, /^Goal pauses after its current step \(task 3\/3: Document the greeting\)/);
    h.shortcut();
    assert(h.widget().some(line => line === "   ● 3. Document the greeting"), "the shortcut expands the tree");
    assert(h.widget().some(line => line === "   ✓ 1. Add a greeting") && h.widget().includes("  Requirements"));
    assert.deepEqual(h.click(), { handled: true }, "a click on the line toggles it too");
    assert.equal(h.widget().length, 1, "and collapses it");
    third.resolve();
    await until(() => h.notes.some(note => note.startsWith("Goal paused at task 3/3: Document the greeting (its review is next)")), 10000);
    await h.command("goal:resume");
    assert.match(h.notes.at(-1)!, /^Goal resumes at task 3\/3: Document the greeting \(its review\)/);
    await until(() => h.notes.some(note => note.startsWith("Goal audit failed")), 10000);
    assert(h.notes.some(note => note === "Goal: all 3 tasks done · auditing the result…"));
    goal = await goalFile(agentDir);
    assert.equal(goal.audit?.state, "fail");
    assert.match(goal.audit!.findings!, /missing its newline/);
    assert(h.widget().some(line => line.includes("audit failed · /goal:resume fixes it")));
    await h.command("goal:status");
    assert.match(h.notes.at(-1)!, /Audit \(fail, [^)]+\):\n {2}hello\.txt is missing its newline\.\n {2}VERDICT: FAIL add the newline/);

    // Resume after the failed audit adds a task that fixes the findings, with the person's note.
    release = deferred<void>();
    model.holds.set("4", release.promise);
    await h.command("goal:resume", "use LF endings");
    assert.match(h.notes.at(-1)!, /^Goal resumes at task 4\/4: Address the audit findings · with your note/);
    await until(() => model.seen.some(call => call.kind === "worker" && call.text.includes("Goal task 4/4")), 10000);
    const fix = model.seen.find(call => call.kind === "worker" && call.text.includes("Goal task 4/4"))!.text;
    assert(fix.includes("missing its newline") && fix.includes("Note from the person") && fix.includes("use LF endings"));

    // Tweak while task 4 runs: the goal pauses after it, the revision keeps tasks 1–4 and adds one.
    h.answers.push("\r");
    const tweak = h.command("goal:tweak", "also say farewell");
    await tweak;
    assert.match(h.notes.at(-1)!, /^Planning the change… the goal pauses after its current step meanwhile/);
    await until(() => h.dialogs.length === 3, 10000);
    assert(h.dialogs[2]!.some(line => line.includes("✓ 4. Address the audit findings")) && h.dialogs[2]!.some(line => line.includes("5. Add a farewell")));
    assert(h.dialogs[2]!.some(line => line.includes("▸ Apply")));
    release.resolve();
    await until(() => h.notes.some(note => note.startsWith("Plan updated: 5 tasks · the goal continues")), 10000);
    await until(() => h.notes.some(note => note.startsWith("Goal complete: Greet and say farewell · the audit passed")), 10000);
    goal = await goalFile(agentDir);
    assert.deepEqual(goal.tasks.at(-1), "Add a farewell");
    assert.deepEqual([goal.audit?.state, goal.archived?.reason], ["pass", "complete"]);
    assert(model.seen.some(call => call.kind === "worker" && call.text.includes("Goal task 5/5: Add a farewell")));
    assert(h.widget().some(line => line.includes("✓ complete")));

    // The agent got only the mission's own wake-ups: no planner or audit run reached it, nor its tool.
    assert(h.wakes.length >= 1 && h.wakes.every(wake => wake.details?.kind === "chain"), JSON.stringify(h.wakes.map(wake => wake.details)));
    const status = await h.tool.execute("call", { action: "status" }, undefined, undefined, h.ctx as unknown as ExtensionToolContext);
    const runs = (status.details as { runs: { agent: string }[] }).runs;
    assert(!runs.some(run => run.agent === "planner"), "the agent's tool does not list the person's planner or audit runs");
    assert(h.entries.some(entry => entry.type === GOAL_ENTRY && (entry.data as { focus?: string }).focus === goal.id));
  } finally {
    await (h.hooks.get("session_shutdown") as (() => Promise<void>) | undefined)?.();
  }

  // A restart: the saved focus comes back with the session.
  const again = await harness(agentDir, cwd, runtime, sessionManager);
  try {
    await again.command("goal", "");
    assert.match(again.notes.at(-1)!, /Greet and say farewell · archived \(complete\) · 5\/5 tasks/);
    await again.command("goal:clear");
    assert.match(again.notes.at(-1)!, /^Goal closed: Greet and say farewell \(complete\)/);
    await again.command("goal:status");
    assert.match(again.notes.at(-1)!, /^No goal in focus/);
  } finally {
    await (again.hooks.get("session_shutdown") as (() => Promise<void>) | undefined)?.();
  }
});

test("/goal --direct starts without the review; pause then resume continues; clear archives after confirming", async t => {
  const { agentDir, cwd, runtime } = await setup(t, undefined);
  const model = fixture(runtime);
  const h = await harness(agentDir, cwd, runtime, SessionManager.inMemory(cwd));
  try {
    const release = deferred<void>();
    model.holds.set("1", release.promise);
    await h.command("goal-direct", "Say hello in hello.txt");
    await until(() => h.notes.some(note => note.startsWith("Goal started")), 10000);
    assert.equal(h.dialogs.length, 0, "no dialog");
    assert.equal((await goalFile(agentDir)).objective, "Say hello in hello.txt", "the person's words are the objective");
    await h.command("goal:pause");
    assert.match(h.notes.at(-1)!, /^Goal pauses after its current step \(task 1\/2: Add a greeting\)/);
    assert(h.widget().some(line => line.includes("pausing after: Add a greeting")));
    await h.command("goal:resume");
    assert.match(h.notes.at(-1)!, /still finishing its current step before it pauses/);
    release.resolve();
    await until(() => h.notes.some(note => note.startsWith("Goal paused at task 1/2: Add a greeting (its review is next)")), 10000);
    assert(h.widget().some(line => line.includes("paused · /goal:resume")));
    await h.command("goal:list");
    assert.match(h.notes.at(-1)!, /◎ [a-f0-9]{8} Say hello in hello\.txt · paused · 0\/2 tasks/);
    const second = deferred<void>();
    model.holds.set("2", second.promise);
    await h.command("goal:resume");
    assert.match(h.notes.at(-1)!, /^Goal resumes at task 1\/2: Add a greeting \(its review\)/);
    await until(() => h.widget().some(line => line.includes("1/2 tasks · now: Check the greeting")), 10000);
    await until(() => h.notes.some(note => note.startsWith("Goal: task 1/2 done · now: Check the greeting")), 10000);
    const clearing = h.command("goal:clear");
    second.resolve();
    await clearing;
    assert.match(h.notes.at(-1)!, /^Goal archived: Say hello in hello\.txt · its mission was stopped/);
    assert.equal((await goalFile(agentDir)).archived?.reason, "cleared");
    assert.deepEqual(h.widget(), [], "the line goes away");
    await h.command("goal:pause");
    assert.match(h.notes.at(-1)!, /^No goal in focus/);
  } finally {
    await (h.hooks.get("session_shutdown") as (() => Promise<void>) | undefined)?.();
  }
});
