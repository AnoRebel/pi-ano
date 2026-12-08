import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupFile, configPath, loadConfig, saveConfig } from "../src/config";

interface Sample {
  enabled: boolean;
  width: number;
}

const parseSample = (raw: unknown): Sample => {
  if (raw === undefined) return { enabled: false, width: 20 };
  if (typeof raw !== "object" || raw === null) throw new Error("expected an object");
  const value = raw as Record<string, unknown>;
  if (typeof value.enabled !== "boolean") throw new Error("enabled must be a boolean");
  if (typeof value.width !== "number") throw new Error("width must be a number");
  return { enabled: value.enabled, width: value.width };
};

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-config-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("loadConfig", () => {
  test("returns parser defaults when the file is missing", () => {
    expect(loadConfig("sample", parseSample)).toEqual({ enabled: false, width: 20 });
  });

  test("reads a valid file", () => {
    const path = configPath("sample");
    saveConfig("sample", { enabled: true, width: 33 } satisfies Sample);
    expect(readFileSync(path, "utf8")).toContain('"width": 33');
    expect(loadConfig("sample", parseSample)).toEqual({ enabled: true, width: 33 });
  });

  test("refuses malformed JSON and leaves the file untouched", () => {
    const path = configPath("sample");
    saveConfig("sample", { enabled: true, width: 30 } satisfies Sample);
    writeFileSync(path, "{ not json");
    expect(() => loadConfig("sample", parseSample)).toThrow(/sample/);
    expect(readFileSync(path, "utf8")).toBe("{ not json");
  });

  test("reports a parser failure as a config error naming the package", () => {
    const path = configPath("sample");
    saveConfig("sample", { enabled: true, width: 30 } satisfies Sample);
    writeFileSync(path, JSON.stringify({ enabled: "yes", width: 30 }));
    expect(() => loadConfig("sample", parseSample)).toThrow(/sample/);
  });
});

describe("saveConfig", () => {
  test("backs up the previous content before replacing it", () => {
    const path = configPath("sample");
    saveConfig("sample", { enabled: false, width: 20 } satisfies Sample);
    saveConfig("sample", { enabled: true, width: 24 } satisfies Sample);

    expect(readFileSync(`${path}.bak`, "utf8")).toContain('"enabled": false');
    expect(readFileSync(path, "utf8")).toContain('"enabled": true');
  });

  test("backupFile returns the backup path it writes", () => {
    const path = configPath("sample");
    saveConfig("sample", { enabled: true, width: 24 } satisfies Sample);

    expect(backupFile(path)).toBe(`${path}.bak`);
    expect(readFileSync(`${path}.bak`, "utf8")).toContain('"enabled": true');
  });

  test("leaves no temporary files behind", () => {
    saveConfig("sample", { enabled: true, width: 24 } satisfies Sample);
    const files = readdirSync(join(dir, "pi-ano"));
    expect(files).toEqual(["sample.json"]);
  });
});

describe("configPath", () => {
  test("lives under the agent directory in a pi-ano folder", () => {
    expect(configPath("sample")).toBe(join(dir, "pi-ano", "sample.json"));
  });

  test("rejects a package name that could escape the directory", () => {
    expect(() => configPath("../escape")).toThrow();
    expect(() => configPath("nested/name")).toThrow();
  });
});
