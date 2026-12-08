import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sessionDefaults from "../src/session-defaults";

let dir: string;
const KEYS = ["PI_ANO_TEST_DEFAULT_A", "PI_ANO_TEST_DEFAULT_B", "PI_MEMORY_SNAPSHOT"];
const write = (value: unknown) => {
  mkdirSync(join(dir, "pi-ano"), { recursive: true });
  writeFileSync(join(dir, "pi-ano", "session-defaults.json"), typeof value === "string" ? value : JSON.stringify(value));
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-session-defaults-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  for (const key of KEYS) delete process.env[key];
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

test("ships no hardcoded env defaults", () => {
  sessionDefaults();
  expect(process.env.PI_MEMORY_SNAPSHOT).toBeUndefined();
});

test("applies the configured env without overriding variables already set", () => {
  write({ env: { PI_ANO_TEST_DEFAULT_A: "configured", PI_ANO_TEST_DEFAULT_B: "configured" } });
  process.env.PI_ANO_TEST_DEFAULT_B = "user";
  sessionDefaults();
  expect(process.env.PI_ANO_TEST_DEFAULT_A).toBe("configured");
  expect(process.env.PI_ANO_TEST_DEFAULT_B).toBe("user");
});

test("ignores a malformed config instead of breaking startup", () => {
  write({ env: { PI_ANO_TEST_DEFAULT_A: 1 } });
  expect(() => sessionDefaults()).not.toThrow();
  expect(process.env.PI_ANO_TEST_DEFAULT_A).toBeUndefined();
  write("{not json");
  expect(() => sessionDefaults()).not.toThrow();
});
