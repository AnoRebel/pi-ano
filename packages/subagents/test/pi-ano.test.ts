import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import register, { RUNS_EVENT, RUNS_REQUEST } from "../src/index.ts";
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
  assert.deepEqual(h.commands, ["council", "subagents"]);
  const { skillPaths } = h.hooks.get("resources_discover")!({}, {}) as { skillPaths: string[] };
  assert.equal(skillPaths.length, 1);
  assert(existsSync(path.join(skillPaths[0]!, "subagents", "SKILL.md")));
  h.start("s2");
  assert.equal(h.tools.length, 1, "a later session does not register twice");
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
  assert.deepEqual(h.emitted.at(-1), { name: RUNS_EVENT, data: { version: 1, sessionId: "s1", runs: [], hint: "ctrl+alt+s fleet" } });
  h.bus.get(RUNS_REQUEST)!({ version: 1, sessionId: "s1" });
  assert.equal(h.emitted.length, 2);
  h.bus.get(RUNS_REQUEST)!({ version: 2, sessionId: "s1" });
  assert.equal(h.emitted.length, 2, "unknown request versions are ignored");
});

// Approximate tokens as chars/4 (Pi's own estimate). The model sees the tool's name, description and
// parameter schema on every request, and the skill's name and description in the system prompt.
const tokens = (text: string) => Math.ceil(text.length / 4);
test("token footprint stays under its ceiling", () => {
  const tool = tokens(JSON.stringify({ name: "subagent", description: DESCRIPTION, parameters: Parameters }));
  const skill = readFileSync(new URL("../skills/subagents/SKILL.md", import.meta.url), "utf8");
  const listing = tokens(/^name: .*$/m.exec(skill)![0] + /^description: .*$/m.exec(skill)![0]);
  console.log(`subagent tool ≈ ${tool} tokens, skill listing ≈ ${listing} tokens, skill body ≈ ${tokens(skill)} tokens (read on demand)`);
  // Measured: tool ≈ 709 (616 before council, mission, schedule, detach and context:"fork"; 951 before chains,
  // workflows, wait, merge and worktrees: the flat schema is cheaper than a union of closed branches), listing ≈ 74.
  // Guidance for the new actions lives in the skill body, read on demand. A little headroom, no more.
  assert(tool <= 730, `tool definition ≈ ${tool} tokens`);
  assert(listing <= 80, `skill listing ≈ ${listing} tokens`);
});
