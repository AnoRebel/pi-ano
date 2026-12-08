import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuditLog } from "../src/audit";
import { createDecisionRelay } from "../src/relay";
import { modeLabel, publishStatus, PERMISSION_STATUS_KEY } from "../src/status";

test("the relay returns a decision only to the requesting session", () => {
  const relay = createDecisionRelay();
  relay.open("req-1", "session-a");
  const result = relay.decide("req-1", "session-a", { allow: true, note: "ok" });
  expect(result).toEqual({ ok: true, decision: { allow: true, note: "ok" } });
  expect(relay.pending()).toEqual([]);
});

test("a stale session decision is discarded", () => {
  const relay = createDecisionRelay();
  relay.open("req-1", "session-a");
  expect(relay.decide("req-1", "session-b", { allow: true })).toEqual({ ok: false, reason: "stale" });
  expect(relay.pending()).toHaveLength(1);
});

test("malformed and repeated decisions are refused", () => {
  const relay = createDecisionRelay();
  relay.open("req-1", "s");
  expect(relay.decide("req-1", "s", { allow: "yes" } as any)).toEqual({ ok: false, reason: "invalid" });
  expect(relay.decide("req-1", "s", { allow: true }).ok).toBe(true);
  expect(relay.decide("req-1", "s", { allow: true })).toEqual({ ok: false, reason: "already-decided" });
});

test("unknown ids are reported, not thrown", () => {
  const relay = createDecisionRelay();
  expect(relay.decide("missing", "s", { allow: true })).toEqual({ ok: false, reason: "unknown" });
});

test("the audit log appends JSONL, ignores malformed lines and rotates", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-ano-audit-"));
  const file = join(dir, "logs", "automode.jsonl");
  try {
    const log = createAuditLog(file, { maxEntries: 2 });
    log.append({ at: 1, tool: "bash", action: "allow", reason: "rule" });
    log.append({ at: 2, tool: "write", target: "/a", action: "deny", reason: "protected" });
    log.append({ at: 3, tool: "mcp", action: "ask", reason: "unresolved" });
    const entries = log.read();
    expect(entries.map((entry) => entry.at)).toEqual([2, 3]);
    writeFileSync(file, `${readFileSync(file, "utf8")}{broken\n`);
    expect(log.read().map((entry) => entry.at)).toEqual([2, 3]);
    log.append({ at: 4, tool: "bash", action: "ask", reason: "x" });
    expect(log.read().map((entry) => entry.at)).toEqual([3, 4]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("modes map to the existing badge labels and publish under the permissions key", () => {
  expect(modeLabel("strict")).toBe("Strict");
  expect(modeLabel("ask-risk")).toBe("Ask risky");
  expect(modeLabel("session-allow")).toBe("Allow all (session)");

  const calls: [string, string | undefined][] = [];
  const ui = { setStatus: (key: string, value: string | undefined) => calls.push([key, value]) };
  publishStatus(ui as any, "ask-risk");
  publishStatus(ui as any, undefined);
  expect(calls).toEqual([
    [PERMISSION_STATUS_KEY, "Ask risky"],
    [PERMISSION_STATUS_KEY, undefined],
  ]);
});
