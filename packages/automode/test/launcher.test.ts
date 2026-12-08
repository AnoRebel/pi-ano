import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAutomode } from "../src/index";
import { evaluateHealth, GUARDED_TOOLS, runCheck, runLauncher } from "../src/launcher";

let agentDir: string;
let cwd: string;
let previous: string | undefined;

beforeAll(() => {
  agentDir = mkdtempSync(join(tmpdir(), "pi-ano-launcher-agent-"));
  cwd = mkdtempSync(join(tmpdir(), "pi-ano-launcher-ws-"));
  previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previous;
  rmSync(agentDir, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

const base = () => ({ cwd, agentDir, onFatal: () => {} });

test("--check verifies the real gate with only the guarded tools", async () => {
  const result = await runCheck({ ...base(), createGate: (onHealth) => createAutomode({ onHealth }) });
  expect(result.lines.join("\n")).toContain("automode gate verified");
  expect(result.code).toBe(0);
}, 30_000);

test("a gate that fails to load, skips its hook or never reports health fails the check", async () => {
  const broken = await runCheck({
    ...base(),
    createGate: () => () => {
      throw new Error("boom");
    },
  });
  expect(broken.code).toBe(1);
  expect(broken.lines.join("\n")).toContain("boom");

  const hookless = await runCheck({ ...base(), createGate: (onHealth) => (pi) => pi.on("session_start", () => onHealth({ initialized: true, enabled: true, guardedTools: [...GUARDED_TOOLS] })) });
  expect(hookless.code).toBe(1);
  expect(hookless.lines.join("\n")).toContain("tool_call");

  const silent = await runCheck({ ...base(), createGate: () => (pi) => pi.on("tool_call", () => undefined) });
  expect(silent.code).toBe(1);
  expect(silent.lines.join("\n")).toContain("health");
}, 30_000);

test("health reports are checked field by field; a disabled gate is healthy", () => {
  expect(evaluateHealth({ initialized: true, enabled: false, guardedTools: [...GUARDED_TOOLS] })).toEqual([]);
  expect(evaluateHealth({ initialized: true, enabled: true, guardedTools: ["read"] }).join()).toContain("bash");
  expect(evaluateHealth({ initialized: false, enabled: true, guardedTools: [...GUARDED_TOOLS] })).toHaveLength(1);
  expect(evaluateHealth(undefined)).toHaveLength(1);
});

test("help and bad arguments never load the gate", async () => {
  const out: string[] = [];
  const createGate = () => {
    throw new Error("must not load");
  };
  expect(await runLauncher(["--help"], { createGate, out: (line) => out.push(line), err: (line) => out.push(line) })).toBe(0);
  expect(await runLauncher(["--nope"], { createGate, out: (line) => out.push(line), err: (line) => out.push(line) })).toBe(2);
  expect(out.join("\n")).toContain("--check");
});
