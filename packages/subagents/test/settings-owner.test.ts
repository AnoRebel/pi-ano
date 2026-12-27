import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { failureText } from "../src/failure.ts";
import { presentWake } from "../src/tool.ts";
import { createSubagentsOwner } from "../src/settings.ts";
import type { RunRecord } from "../src/types.ts";

const failed = { id: "r1", agent: "scout", state: "failed", error: "boom", metadataPath: "/tmp/r1/meta.json", task: "t" } as unknown as RunRecord;

test("failureOutput off keeps the sub-agent's text out of the failure block and the wake-up", () => {
  const on = failureText(failed, "I was halfway through", true);
  assert.match(on, /Partial output before the failure:\n  I was halfway through/);
  const off = failureText(failed, "I was halfway through", false);
  assert(!off.includes("halfway") && !off.includes("Partial output"), off);
  assert.match(off, /did not finish/, "the reason, paths and resume hint stay");
  assert(!presentWake(failed, "finished", [failed], false).includes("Partial output"));
});

test("the Subagents hub tab saves one key to subagents.json and keeps the others", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sub-owner-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  try {
    mkdirSync(path.join(dir, "pi-ano"), { recursive: true });
    const file = path.join(dir, "pi-ano", "subagents.json");
    writeFileSync(file, JSON.stringify({ maxConcurrent: 2 }));
    const owner = createSubagentsOwner();
    const rows = owner.rows() as Array<{ id: string; value: unknown; reload?: boolean }>;
    assert.deepEqual(rows.map(row => row.id), ["subagents:failureOutput", "subagents:mentions", "subagents:backgroundKey", "subagents:clearAfterMinutes", "subagents:btw.model", "subagents:btw.thinking", "subagents:goal.audit", "subagents:goal.auditModel", "subagents:goal.auditThinking"]);
    assert(rows.slice(0, 4).every(row => row.reload), "each applies after /reload");
    assert(rows.slice(4).every(row => !row.reload), "the side question model and the goal audit settings are read when used");
    assert.equal(rows[0]!.value, true, "on by default");
    owner.set("subagents:failureOutput", false);
    owner.set("subagents:backgroundKey", "off");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { maxConcurrent: 2, failureOutput: false, backgroundKey: "off" });
    assert.throws(() => owner.set("subagents:backgroundKey", "ctrl+x"));
    owner.set("subagents:btw.model", "cheap/small");
    owner.set("subagents:btw.thinking", "low");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).btw, { model: "cheap/small", thinking: "low" });
    owner.set("subagents:btw.model", "");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).btw, { thinking: "low" }, "Off follows the main model");
    assert.throws(() => owner.set("subagents:btw.model", "no-slash"));
    owner.set("subagents:btw.thinking", "");
    assert.equal(JSON.parse(readFileSync(file, "utf8")).btw, undefined);
    writeFileSync(file, "{ broken");
    assert.equal((owner.rows() as Array<{ kind: string }>)[0]!.kind, "readonly", "a broken file is never overwritten");
    assert.throws(() => owner.set("subagents:mentions", false));
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous;
  }
});
