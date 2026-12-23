import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fakeNpmBin } from "../../../tests/harness/fake-npm";

const cli = join(import.meta.dir, "..", "src", "cli.ts");
const repo = resolve(import.meta.dir, "..", "..", "..");
let home: string;
let agentDir: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "pi-ano-cli-home-"));
  agentDir = mkdtempSync(join(tmpdir(), "pi-ano-cli-agent-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
});

const run = (args: string[], env: Record<string, string | undefined> = {}) => {
  const merged: Record<string, string> = { ...(process.env as Record<string, string>), HOME: home, PI_CODING_AGENT_DIR: agentDir };
  delete merged.PI_ANO_ROOT;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: home, env: merged, encoding: "utf8" });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
};

test("the default root is the checkout holding the CLI, not the working directory", () => {
  const result = run(["migrate"]);
  expect(result.code).toBe(0);
  expect(result.out).toContain(join(repo, "packages"));
});

test("migrate refuses a root without a pi-ano checkout", () => {
  const result = run(["migrate"], { PI_ANO_ROOT: home });
  expect(result.code).not.toBe(0);
  expect(result.out).toContain("packages/ui/package.json");
});

test("migrate --apply reports unreadable settings instead of crashing", () => {
  writeFileSync(join(agentDir, "settings.json"), "{broken");
  const result = run(["migrate", "--apply"]);
  expect(result.code).toBe(1);
  expect(result.out).toContain("cannot parse");
  expect(result.out).not.toContain("at JSON.parse");
  expect(readFileSync(join(agentDir, "settings.json"), "utf8")).toBe("{broken");
});

test("migrate --apply writes atomically and keeps a backup", () => {
  writeFileSync(join(agentDir, "settings.json"), '{"theme":"dark"}');
  const result = run(["migrate", "--apply"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).theme).toBe("dark");
  expect(readdirSync(agentDir).filter((file) => file.endsWith(".tmp"))).toEqual([]);
  expect(readdirSync(join(agentDir, "pi-ano", "backups"))).toHaveLength(1);
});

test("an empty PI_CODING_AGENT_DIR falls back to the home agent dir like the shared resolver", () => {
  const result = run(["migrate", "--apply"], { PI_CODING_AGENT_DIR: "" });
  expect(result.code).toBe(0);
  expect(existsSync(join(home, ".pi", "agent", "settings.json"))).toBe(true);
  expect(existsSync(join(home, "settings.json"))).toBe(false);
});

test("migrate converts legacy configs, parks the legacy permissions extension and revert brings it back", () => {
  mkdirSync(join(agentDir, "permissions"), { recursive: true });
  writeFileSync(join(agentDir, "permissions", "config.json"), JSON.stringify({ version: 1, rules: [{ id: "a", action: "deny", tool: "read", path: "secrets/**" }] }));
  writeFileSync(join(agentDir, "web-search.json"), JSON.stringify({ searchRouting: { providers: ["duckduckgo"] } }));
  mkdirSync(join(agentDir, "extensions", "permissions"), { recursive: true });
  writeFileSync(join(agentDir, "extensions", "permissions", "index.ts"), "legacy");

  const dry = run(["migrate"]);
  expect(dry.code).toBe(0);
  expect(dry.out).toContain("automode");
  expect(existsSync(join(agentDir, "pi-ano", "automode.json"))).toBe(false);
  expect(existsSync(join(agentDir, "extensions", "permissions", "index.ts"))).toBe(true);

  const applied = run(["migrate", "--apply"]);
  expect(applied.code).toBe(0);
  expect(JSON.parse(readFileSync(join(agentDir, "pi-ano", "automode.json"), "utf8")).rules).toEqual([{ kind: "deny", match: "path", pattern: "secrets/**" }]);
  expect(JSON.parse(readFileSync(join(agentDir, "pi-ano", "search.json"), "utf8")).providers).toEqual(["duckduckgo"]);
  expect(existsSync(join(agentDir, "extensions", "permissions"))).toBe(false);
  // With the legacy extension parked, ask is installed again: automode carries no filter excluding it.
  const entries: { source: string; extensions?: string[] }[] = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).packages;
  expect(entries.find((entry) => entry.source.endsWith("/packages/automode"))).toEqual({ source: expect.stringMatching(/\/packages\/automode$/) });

  const reverted = run(["revert"]);
  expect(reverted.code).toBe(0);
  expect(readFileSync(join(agentDir, "extensions", "permissions", "index.ts"), "utf8")).toBe("legacy");
  expect(existsSync(join(agentDir, "settings.json"))).toBe(true);
});

test("usage lists every command", () => {
  const result = run(["nope"]);
  expect(result.code).toBe(2);
  for (const command of ["doctor", "install", "migrate", "revert", "feedback", "--feedback"]) expect(result.out).toContain(command);
});

test("feedback install|status|remove manage the browser review add-on with npm from PATH", () => {
  const bin = fakeNpmBin();
  const env = { PATH: `${bin}${delimiter}${process.env.PATH}` };
  const vendor = join(agentDir, "pi-ano", "vendor", "feedback");
  try {
    expect(run(["feedback", "status"], env).out).toContain("not installed");
    const installed = run(["feedback", "install"], env);
    expect(installed.code).toBe(0);
    expect(installed.out).toContain("~195 MB");
    expect(installed.out).toContain("npm: added 323 packages");
    expect(readFileSync(join(bin, "npm.log"), "utf8")).toContain(`--prefix ${vendor} --omit=dev --no-audit --no-fund --legacy-peer-deps --ignore-scripts pi-feedback@^0.1`);
    expect(run(["feedback", "status"], env).out).toContain(`installed at ${vendor}`);
    expect(run(["feedback", "remove"], env).out).toContain(`removed ${vendor}`);
    expect(existsSync(vendor)).toBe(false);
    const failed = run(["feedback", "install"], { ...env, FAKE_NPM_FAIL: "1" });
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("404 Not Found");
    expect(run(["feedback", "nope"], env).code).toBe(2);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test("a published install leaves the add-on out unless --feedback is given", () => {
  const bin = fakeNpmBin();
  // No checkout at PI_ANO_ROOT: installs the published packages through the fake `pi`.
  const env = { PATH: `${bin}${delimiter}${process.env.PATH}`, PI_ANO_ROOT: home };
  try {
    const plain = run(["install"], env);
    expect(plain.code).toBe(0);
    expect(plain.out).toContain("pi-ano feedback install");
    expect(existsSync(join(bin, "npm.log"))).toBe(false);
    const withFeedback = run(["install", "--feedback"], env);
    expect(withFeedback.code).toBe(0);
    expect(withFeedback.out).toContain("feedback add-on installed");
    expect(existsSync(join(agentDir, "pi-ano", "vendor", "feedback", "node_modules", "difit", "package.json"))).toBe(true);
    expect(run(["install"], env).out).not.toContain("pi-ano feedback install");
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
