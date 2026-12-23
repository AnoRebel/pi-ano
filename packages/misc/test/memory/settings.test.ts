import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MEMORY_CONFIG, loadMemoryConfig, parseMemoryConfig, saveMemoryConfig, type MemoryConfig } from "../../src/memory/config";
import { createReviewList } from "../../src/memory/review";
import { createMemoryOwner } from "../../src/memory/settings";
import { idOf, tempStore } from "./helpers";

beforeEach(() => { process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-ano-memory-cfg-")); });
afterEach(() => { delete process.env.PI_CODING_AGENT_DIR; });

test("config defaults are off and invalid values fall back", () => {
  expect(parseMemoryConfig(undefined)).toEqual(DEFAULT_MEMORY_CONFIG);
  expect(parseMemoryConfig(undefined).enabled).toBe(false);
  const c = parseMemoryConfig({ enabled: true, engine: "bogus", triggers: ["idle", "nope"], injectBudget: -1, model: "noslash", scope: "global" });
  expect([c.enabled, c.engine, c.triggers, c.injectBudget, c.model, c.scope]).toEqual([true, "current", ["idle"], 3000, undefined, "global"]);
  expect(() => parseMemoryConfig([])).toThrow();
  saveMemoryConfig({ ...c, model: "openai/gpt-5" });
  expect(loadMemoryConfig().model).toBe("openai/gpt-5");
});

function owner(writable = true) {
  const t = tempStore();
  let config: MemoryConfig = { ...DEFAULT_MEMORY_CONFIG, triggers: [...DEFAULT_MEMORY_CONFIG.triggers] };
  const calls: string[] = [];
  const o = createMemoryOwner({
    read: () => config, ...(writable ? { write: (next: MemoryConfig) => { config = next; } } : {}), store: t.store,
    sleepNow: () => { calls.push("sleep"); return "sleeping"; }, doctor: () => "doctor: clean", mine: () => "mine: 0",
  });
  return { o, t, calls, config: () => config };
}

test("the memory tab: every row kind, live set, presets and actions", async () => {
  const { o, t, calls, config } = owner();
  t.store.capture({ text: "captured note", session: "s" });
  t.store.promote(idOf(t.store.addCandidate({ text: "An approved durable observation about the build" })));
  const rows = o.rows();
  expect(o.tabs).toEqual(["memory"]);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  expect(byId["memory:enabled"]!.kind).toBe("toggle");
  expect(byId["memory:model"]!.kind).toBe("model");
  expect(byId["memory:command"]!.kind).toBe("text");
  expect(byId["memory:triggers"]!.kind).toBe("list");
  expect(byId["memory:captured"]!.value).toBe(1);
  expect(byId["memory:approved"]!.value).toBe(1);
  expect(byId["memory:review"]).toMatchObject({ kind: "handoff", command: "/sleep review" });
  expect(rows.some((r) => r.reload)).toBe(false);
  expect(byId["memory:command"]!.validate!("echo 'x")).toContain("unterminated");

  await o.set!("memory:enabled", true);
  await o.set!("memory:engine", "command");
  await o.set!("memory:preset", "codex exec -");
  expect(byId["memory:preset"]!.value).toBe("claude -p --model haiku");
  expect(config().command).toBe("codex exec -");
  expect(await o.set!("memory:preset", "custom")).toContain("Command");
  await o.set!("memory:command", "  my-cli --json  ");
  expect(config().command).toBe("my-cli --json");
  expect(o.rows().find((r) => r.id === "memory:preset")!.value).toBe("custom");
  await o.set!("memory:model", "anthropic/claude-haiku");
  await o.set!("memory:model", "");
  expect(config().model).toBeUndefined();
  await o.set!("memory:triggers", ["idle", "startup", "junk"]);
  expect(config().triggers).toEqual(["idle", "startup"]);
  await o.set!("memory:budget", 1500);
  expect(config().injectBudget).toBe(1500);
  expect(() => o.set!("memory:min-records", 0)).toThrow(/at least 1/);
  expect(() => o.set!("memory:scope", "everywhere")).toThrow();
  expect(await o.set!("memory:sleep-now", "run")).toBe("sleeping");
  expect(await o.set!("memory:doctor", "run")).toBe("doctor: clean");
  expect(calls).toEqual(["sleep"]);
});

test("without a writable config every setting is read-only, actions still work", async () => {
  const { o } = owner(false);
  const rows = o.rows();
  expect(rows.find((r) => r.id === "memory:enabled")!.kind).toBe("readonly");
  expect(rows.find((r) => r.id === "memory:triggers")!.value).toBe("settled");
  expect(() => o.set!("memory:enabled", true)).toThrow(/invalid/);
  expect(await o.set!("memory:mine", "run")).toBe("mine: 0");
});

test("the review list renders candidates and maps keys to verdicts", () => {
  const t = tempStore();
  const a = idOf(t.store.addCandidate({ text: "The user likes terse commit messages without any body", kind: "preference" }));
  const b = idOf(t.store.addCandidate({ text: "Integration tests require the local postgres container running" }));
  const actions: unknown[] = [];
  const theme = { fg: (_c: string, s: string) => s, bold: (s: string) => s };
  const list = createReviewList({ candidates: t.store.read().candidates, theme, now: t.at(), height: () => 24, requestRender() {}, done: (x) => actions.push(x) });
  const screen = list.render(100).join("\n");
  expect(screen).toContain("Memory review");
  expect(screen).toContain("1/2 provisional");
  expect(screen).toContain("promote with c only if you said it");
  list.handleInput!("c");
  list.handleInput!("\x1b[B");
  list.handleInput!("r");
  list.handleInput!("k");
  list.handleInput!("p");
  list.handleInput!("\x1b");
  expect(actions).toEqual([{ id: a, verb: "confirm" }, { id: b, verb: "refuse" }, { id: b, verb: "keep" }, { id: b, verb: "promote" }, undefined]);
  expect(list.render(10)[0]).toContain("Memory");
});
