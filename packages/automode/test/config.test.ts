import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GATE_CONFIG, loadGateConfig, parseGateConfig, saveGateConfig } from "../src/config";
import { migrateLegacyPermissions } from "../src/migrate";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-automode-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

test("defaults are off, ask-risky and session-scoped", () => {
  expect(DEFAULT_GATE_CONFIG).toMatchObject({
    version: 1,
    enabled: false,
    mode: "ask-risk",
    rules: [],
    threshold: 0.65,
  });
});

test("a partial config merges over the defaults", () => {
  const config = parseGateConfig({ enabled: true, mode: "strict", threshold: 0.9 });
  expect(config.enabled).toBe(true);
  expect(config.mode).toBe("strict");
  expect(config.threshold).toBe(0.9);
});

test("invalid values are refused", () => {
  expect(() => parseGateConfig({ mode: "yolo" })).toThrow(/automode/i);
  expect(() => parseGateConfig({ threshold: 2 })).toThrow(/automode/i);
  expect(() => parseGateConfig({ rules: [{ kind: "allow", match: "command" }] })).toThrow(/automode/i);
  expect(() => parseGateConfig({ rules: [] })).not.toThrow();
});

test("save and load round-trip through the agent config directory", () => {
  saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, rules: [{ kind: "allow", match: "command", pattern: "git status" }] });
  const loaded = loadGateConfig();
  expect(loaded.enabled).toBe(true);
  expect(loaded.rules).toEqual([{ kind: "allow", match: "command", pattern: "git status" }]);
});

test("migration imports allow/deny rules and reports dropped ones", () => {
  const result = migrateLegacyPermissions({
    version: 1,
    rememberScope: "project",
    mode: "destructive",
    typingIdleMs: 200,
    rules: [
      { id: "a", action: "allow", tool: "bash", exact: "git status" },
      { id: "b", action: "deny", tool: "read", path: "secrets/**" },
      { id: "c", action: "ask", tool: "bash" },
      { id: "d", action: "allow", tool: "mcp" },
    ],
  });
  expect(result.config.enabled).toBe(true);
  expect(result.config).not.toHaveProperty("rememberScope");
  expect(result.config.mode).toBe("ask-risk");
  expect(result.config.rules).toEqual([
    { kind: "allow", match: "command", pattern: "git status" },
    { kind: "deny", match: "path", pattern: "secrets/**" },
  ]);
  expect(result.imported).toEqual(["a", "b"]);
  expect(result.dropped).toEqual(["c", "d"]);
});

test("an unusable legacy config keeps the defaults and reports it", () => {
  const result = migrateLegacyPermissions({ version: 99, rules: "nope" });
  expect(result.config).toEqual(DEFAULT_GATE_CONFIG);
  expect(result.dropped).toContain("legacy config");
});

test("an invalid glob is reported when the config loads, not on the first tool call", () => {
  expect(() => parseGateConfig({ rules: [{ kind: "deny", match: "command", pattern: "rm [" }] })).toThrow(/rules\[0\]/);
});

test("rememberScope is retired: an old config still loads, with a warning, and the key is not kept", () => {
  for (const scope of ["session", "project", "global", "bogus"]) {
    const warnings: string[] = [];
    const config = parseGateConfig({ enabled: true, rememberScope: scope }, (message) => warnings.push(message));
    expect(config.enabled).toBe(true);
    expect(config).not.toHaveProperty("rememberScope");
    expect(warnings.join(" ")).toContain("rememberScope");
  }
  const quiet: string[] = [];
  parseGateConfig({ enabled: true }, (message) => quiet.push(message));
  expect(quiet).toEqual([]);
});

test("a stored rememberScope is removed from the file once, keeping the other fields", () => {
  const path = join(dir, "pi-ano", "automode.json");
  mkdirSync(join(dir, "pi-ano"), { recursive: true });
  writeFileSync(path, JSON.stringify({ enabled: true, mode: "strict", rememberScope: "project", custom: 1 }));
  const first: string[] = [];
  expect(loadGateConfig((message) => first.push(message))).toMatchObject({ enabled: true, mode: "strict" });
  expect(first.join(" ")).toContain("Removed the retired rememberScope");
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ enabled: true, mode: "strict", custom: 1 });
  expect(JSON.parse(readFileSync(`${path}.bak`, "utf8"))).toHaveProperty("rememberScope", "project");
  const second: string[] = [];
  loadGateConfig((message) => second.push(message));
  expect(second).toEqual([]);
});
