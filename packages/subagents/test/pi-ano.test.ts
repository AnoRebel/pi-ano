import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import register, { PROMPTS, RUNS_EVENT, RUNS_REQUEST } from "../src/index.ts";
import { DESCRIPTION, Parameters } from "../src/tool.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
function host(extra: Record<string, unknown> = {}) {
  const tools: ToolDefinition[] = [];
  const commands: string[] = [];
  const hooks = new Map<string, Handler>();
  const bus = new Map<string, (data: unknown) => void>();
  const emitted: { name: string; data: unknown }[] = [];
  const api = {
    registerTool: (tool: ToolDefinition) => tools.push(tool),
    registerCommand: (name: string) => commands.push(name),
    registerMessageRenderer() {},
    on: (event: string, handler: Handler) => { hooks.set(event, handler); return () => {}; },
    events: { on: (name: string, handler: (data: unknown) => void) => { bus.set(name, handler); return () => {}; }, emit: (name: string, data: unknown) => emitted.push({ name, data }) },
    ...extra,
  } as unknown as ExtensionAPI;
  register(api);
  const start = (sessionId = "s1") => hooks.get("session_start")!({}, { mode: "print", sessionManager: { getSessionId: () => sessionId }, ui: {} });
  return { tools, commands, hooks, bus, emitted, start };
}

test("nothing is registered at load; at session_start the tool, command and skill arrive when pi-subagents is absent", () => {
  const h = host({ getCommands: () => [], getAllTools: () => [] });
  assert.deepEqual(h.tools, []);
  assert.deepEqual(h.hooks.get("resources_discover")!({}, {}), {});
  h.start();
  assert.deepEqual(h.tools.map(tool => tool.name), ["subagent"]);
  assert.deepEqual(h.commands, ["btw", "side", "btw:new", "btw:ask", "btw:tangent", "btw:inject", "btw:summarize", "btw:clear", "goal", "goal-direct", "goal:list", "goal:status", "goal:focus", "goal:pause", "goal:resume", "goal:tweak", "goal:clear", "council", "subagents"]);
  const { skillPaths, promptPaths } = h.hooks.get("resources_discover")!({}, {}) as { skillPaths: string[]; promptPaths: string[] };
  assert.equal(skillPaths.length, 1);
  assert(existsSync(path.join(skillPaths[0]!, "subagents", "SKILL.md")));
  assert.deepEqual(promptPaths, [PROMPTS], "prompt shortcuts come with the tool");
  h.start("s2");
  assert.equal(h.tools.length, 1, "a later session does not register twice");
});

test("prompt shortcuts: upstream's names (no /council: that is a command here), each with a description; prompts:false turns them off", async t => {
  const names = readdirSync(PROMPTS).filter(file => file.endsWith(".md")).map(file => file.slice(0, -3)).sort();
  assert.deepEqual(names, ["gather-context-and-clarify", "parallel-cleanup", "parallel-research", "parallel-review", "review-loop"]);
  for (const name of names) {
    const text = readFileSync(path.join(PROMPTS, `${name}.md`), "utf8");
    assert.match(text, /^---\ndescription: .+\n(argument-hint: .+\n)?---\n/, name);
    assert.match(text, /`subagent`/, `${name} drives this package's tool`);
    assert.match(text, /\$@/, `${name} takes the invocation's arguments`);
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "pi-ano-subagents-prompts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const before = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => { if (before === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = before; });
  mkdirSync(path.join(dir, "pi-ano"));
  writeFileSync(path.join(dir, "pi-ano", "subagents.json"), JSON.stringify({ prompts: false }));
  const h = host({ getCommands: () => [], getAllTools: () => [] });
  h.start();
  const offered = h.hooks.get("resources_discover")!({}, {}) as { skillPaths: string[]; promptPaths?: string[] };
  assert.equal(offered.skillPaths.length, 1);
  assert.equal(offered.promptPaths, undefined);
});

test("with pi-subagents loaded this package registers no tool, command or skill", () => {
  for (const extra of [
    { getCommands: () => [{ name: "subagents-doctor" }], getAllTools: () => [] },
    { getCommands: () => [], getAllTools: () => [{ name: "subagents_enable" }] },
  ]) {
    const h = host(extra);
    h.start();
    assert.deepEqual(h.tools, []);
    assert.deepEqual(h.commands, []);
    assert.deepEqual(h.hooks.get("resources_discover")!({}, {}), {});
    assert.deepEqual(h.emitted, [], "the panel is not told about a source that is not running");
  }
  const before = process.env.PI_SUBAGENT_CHILD;
  process.env.PI_SUBAGENT_CHILD = "1";
  try {
    const child = host({ getCommands: () => [], getAllTools: () => [] });
    child.start();
    assert.deepEqual(child.tools, [], "a pi-subagents child never gets a second delegation tool");
  } finally {
    if (before === undefined) delete process.env.PI_SUBAGENT_CHILD; else process.env.PI_SUBAGENT_CHILD = before;
  }
});

test("the SUBAGENTS panel can ask for runs before the first run and is told at session_start", () => {
  const h = host({ getCommands: () => [], getAllTools: () => [] });
  h.start("s1");
  const runs = () => h.emitted.filter(event => event.name === RUNS_EVENT);
  assert.deepEqual(runs().at(-1), { name: RUNS_EVENT, data: { version: 1, sessionId: "s1", runs: [], hint: "ctrl+alt+s fleet" } });
  h.bus.get(RUNS_REQUEST)!({ version: 1, sessionId: "s1" });
  assert.equal(runs().length, 2);
  h.bus.get(RUNS_REQUEST)!({ version: 2, sessionId: "s1" });
  assert.equal(runs().length, 2, "unknown request versions are ignored");
});

// Approximate tokens as chars/4 (Pi's own estimate). The model sees the tool's name, description and
// parameter schema on every request, and the skill's name and description in the system prompt.
const tokens = (text: string) => Math.ceil(text.length / 4);
test("token footprint stays under its ceiling", () => {
  const tool = tokens(JSON.stringify({ name: "subagent", description: DESCRIPTION, parameters: Parameters }));
  const skill = readFileSync(new URL("../skills/subagents/SKILL.md", import.meta.url), "utf8");
  const listing = tokens(/^name: .*$/m.exec(skill)![0] + /^description: .*$/m.exec(skill)![0]);
  console.log(`subagent tool ≈ ${tool} tokens, skill listing ≈ ${listing} tokens, skill body ≈ ${tokens(skill)} tokens (read on demand)`);
  // Measured: tool ≈ 791 (711 before council purpose/repair, attest and status verify; 616 before council, mission,
  // schedule, detach and context:"fork"; 951 before chains, workflows, wait, merge and worktrees: the flat schema is
  // cheaper than a union of closed branches), listing ≈ 72.
  // Guidance for the new actions lives in the skill body, read on demand. A little headroom, no more.
  assert(tool <= 810, `tool definition ≈ ${tool} tokens`);
  assert(listing <= 80, `skill listing ≈ ${listing} tokens`);
});

test("with another extension's editor, Down/Left reach the roster through a terminal-input hook that is released on shutdown", async () => {
  const h = host({ getCommands: () => [], getAllTools: () => [] });
  let terminal: ((data: string) => { consume?: boolean } | undefined) | undefined;
  let setEditor = 0;
  const ui = {
    getEditorComponent: () => () => ({}), // pi-queue-steer-factory, say
    setEditorComponent: () => { setEditor++; },
    onTerminalInput: (handler: typeof terminal) => { terminal = handler; return () => { if (terminal === handler) terminal = undefined; }; },
    getEditorText: () => "",
    setWidget() {}, notify() {},
  };
  const ctx = { mode: "tui", cwd: os.tmpdir(), hasUI: true, sessionManager: { getSessionId: () => "s1", getEntries: () => [] }, ui };
  await h.hooks.get("session_start")!({}, ctx);
  assert.equal(setEditor, 0, "another extension's editor is never replaced");
  assert(terminal, "the fallback hook is installed");
  assert.equal(terminal!("\x1b[B"), undefined, "with no live runs the key goes on to Pi");
  await h.hooks.get("session_shutdown")!({ reason: "quit" }, ctx);
  assert.equal(terminal, undefined, "released on shutdown");
});
