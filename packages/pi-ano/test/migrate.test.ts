import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyLegacy, planLegacy } from "../src/legacy";
import { enableLegacyAskTool, hadLegacyAskTool, isMigrationApplied, planMigration, RETIRED_PACKAGES } from "../src/migrate";

let root: string;
let agentDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pi-ano-migrate-root-"));
  agentDir = mkdtempSync(join(tmpdir(), "pi-ano-migrate-agent-"));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(root, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
});

test("the plan replaces duplicate providers and adds local packages", () => {
  const settings = {
    theme: "system",
    packages: ["npm:pi-lens", "npm:pi-atelier", { source: "npm:pi-web-access" }, "npm:pi-memory"],
  };
  const plan = planMigration({ root, settings });
  expect(plan.removed).toEqual(["npm:pi-atelier", "npm:pi-web-access"]);
  expect(plan.next.packages).toEqual(expect.arrayContaining([{ source: `${root}/packages/automode` }]));
  expect(plan.kept).toContain("npm:pi-lens");
  expect(plan.next.theme).toBe("system");
  expect(plan.warnings.join(" ")).toContain("docs/migration.md");
});

test("applying the plan is idempotent", () => {
  const settings = { packages: ["npm:pi-atelier"] };
  const first = planMigration({ root, settings });
  expect(isMigrationApplied(first.next)).toBe(true);
  const second = planMigration({ root, settings: first.next });
  expect(second.removed).toEqual([]);
  expect(second.added).toHaveLength(5);
});

test("the plan never drops unrelated packages", () => {
  const settings = { packages: ["npm:pi-lens", "npm:pi-memory", { source: "npm:pi-pigment", themes: [] }] };
  const plan = planMigration({ root, settings });
  expect(plan.removed).toEqual([]);
  expect(plan.next.packages).toHaveLength(3 + 5);
});

test("a missing packages array is created, not crashed", () => {
  const plan = planMigration({ root, settings: { theme: "dark" } });
  expect(plan.added).toHaveLength(5);
  expect(Array.isArray(plan.next.packages)).toBe(true);
});

test("applied settings still parse and keep their other keys", () => {
  const path = join(agentDir, "settings.json");
  writeFileSync(path, JSON.stringify({ theme: "dark", model: "x" }));
  const plan = planMigration({ root, settings: JSON.parse(readFileSync(path, "utf8")) });
  writeFileSync(path, JSON.stringify(plan.next));
  expect(JSON.parse(readFileSync(path, "utf8")).model).toBe("x");
});

test("versioned duplicate sources are still replaced, and ask is filtered out of automode while permissions is active", () => {
  const settings = { packages: ["npm:pi-ask-user@0.16.0", "npm:pi-polish@0.1.19"] };
  const plan = planMigration({ root, settings, skipAsk: true });
  expect(plan.removed).toEqual(["npm:pi-ask-user@0.16.0"]);
  expect(plan.added).toHaveLength(5);
  expect(plan.next.packages).toContainEqual({ source: `${root}/packages/automode`, extensions: ["-dist/ask/index.js"] });
  expect(planMigration({ root, settings }).next.packages).toContainEqual({ source: `${root}/packages/automode` });
});

test("npm:pi-subagents is replaced by the subagents package, with a warning naming what is not carried over", () => {
  const plan = planMigration({ root, settings: { packages: ["npm:pi-subagents@0.90.0", "npm:pi-lens"] } });
  expect(plan.removed).toEqual(["npm:pi-subagents@0.90.0"]);
  expect(plan.added).toContain(`${root}/packages/subagents`);
  expect(plan.warnings.join(" ")).toContain("Not carried over: external CLI runners");
  expect(plan.warnings.join(" ")).toContain("workflow scripts, prompt shortcuts");
  expect(planMigration({ root, settings: { packages: ["npm:pi-lens"] } }).warnings.join(" ")).not.toContain("pi-subagents");
});

test("a rerun from another clone replaces earlier pi-ano entries instead of duplicating them", () => {
  const settings = {
    packages: [
      "/opt/old-clone/pi-ano/packages/ask",
      { source: "/srv/elsewhere/packages/settings/" },
      "/home/user/src/pi-ano/packages/pi-ano",
      "npm:@anorebel/pi-ano-search@0.1.0",
      `${root}/packages/ui`,
      "/opt/unrelated/packages/tools",
      "npm:pi-lens",
    ],
  };
  const plan = planMigration({ root, settings });
  expect(plan.kept).toEqual(["/opt/unrelated/packages/tools", "npm:pi-lens"]);
  const sources = (plan.next.packages as unknown[]).map((entry) => (typeof entry === "string" ? entry : (entry as { source: string }).source));
  expect(new Set(sources).size).toBe(sources.length);
  expect(sources.filter((source) => /\/packages\/(ask|settings|automode)\/?$/.test(source))).toEqual([`${root}/packages/automode`]);
  const again = planMigration({ root, settings: plan.next });
  expect(again.next.packages).toEqual(plan.next.packages);
});

test("the meta package is not added as a Pi package and is not required for an applied migration", () => {
  const plan = planMigration({ root, settings: {} });
  expect(plan.added.some((source) => source.endsWith("/packages/pi-ano"))).toBe(false);
  expect(isMigrationApplied(plan.next)).toBe(true);
});

test("shipped migrate code carries no author-specific path", () => {
  const source = readFileSync(join(import.meta.dir, "..", "src", "migrate.ts"), "utf8");
  expect(source).not.toContain("/Code/pi-ano");
});

// --- legacy runtime configs and the local permissions extension -----------------

const legacyPermissions = { version: 1, mode: "strict", rules: [{ id: "a", action: "allow", tool: "bash", exact: "git status" }, { id: "b", action: "ask", tool: "bash" }] };
const writeJson = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};
const writeLegacyExtension = (): void => writeJson(join(agentDir, "extensions", "permissions", "index.ts"), "export default () => {}");

test("legacy permissions and web-search configs convert into missing pi-ano configs", () => {
  writeJson(join(agentDir, "permissions", "config.json"), legacyPermissions);
  writeJson(join(agentDir, "web-search.json"), { searchRouting: { providers: ["exa", "brave", "bing"] } });
  const plan = planLegacy(agentDir);
  expect(plan.conversions.map(({ pkg, status, imported, dropped }) => ({ pkg, status, imported, dropped }))).toEqual([
    { pkg: "automode", status: "convert", imported: ["a"], dropped: ["b"] },
    { pkg: "search", status: "convert", imported: ["exa", "brave"], dropped: ["bing"] },
  ]);
  expect(existsSync(join(agentDir, "pi-ano", "automode.json"))).toBe(false);

  applyLegacy(agentDir, plan, join(agentDir, "pi-ano", "backups"), "stamp");
  const automode = JSON.parse(readFileSync(join(agentDir, "pi-ano", "automode.json"), "utf8"));
  expect(automode).toMatchObject({ enabled: true, mode: "strict", rules: [{ kind: "allow", match: "command", pattern: "git status" }] });
  expect(JSON.parse(readFileSync(join(agentDir, "pi-ano", "search.json"), "utf8")).providers).toEqual(["exa", "brave"]);
  // The legacy files stay in place for rollback.
  expect(existsSync(join(agentDir, "web-search.json"))).toBe(true);
});

test("an existing pi-ano config is never overwritten", () => {
  writeJson(join(agentDir, "web-search.json"), { searchRouting: { providers: ["exa"] } });
  writeJson(join(agentDir, "pi-ano", "search.json"), { version: 1, providers: ["duckduckgo"] });
  const plan = planLegacy(agentDir);
  expect(plan.conversions).toMatchObject([{ pkg: "search", status: "exists" }]);
  applyLegacy(agentDir, plan, join(agentDir, "pi-ano", "backups"), "stamp");
  expect(JSON.parse(readFileSync(join(agentDir, "pi-ano", "search.json"), "utf8")).providers).toEqual(["duckduckgo"]);
});

test("an unrecognised or unreadable legacy file is reported and skipped", () => {
  writeFileSync(join(agentDir, "web-search.json"), "{broken");
  writeJson(join(agentDir, "permissions", "config.json"), { something: "else" });
  writeLegacyExtension();
  const plan = planLegacy(agentDir);
  expect(plan.conversions.map(({ pkg, status }) => [pkg, status])).toEqual([["automode", "unrecognized"], ["search", "unrecognized"]]);
  expect(plan.disableExtension).toBe(false);
  applyLegacy(agentDir, plan, join(agentDir, "pi-ano", "backups"), "stamp");
  expect(existsSync(join(agentDir, "pi-ano", "automode.json"))).toBe(false);
  expect(existsSync(join(agentDir, "extensions", "permissions", "index.ts"))).toBe(true);
});

test("converting the permissions config moves the legacy extension into the backups", () => {
  writeJson(join(agentDir, "permissions", "config.json"), legacyPermissions);
  writeLegacyExtension();
  const plan = planLegacy(agentDir);
  expect(plan.disableExtension).toBe(true);
  const backups = join(agentDir, "pi-ano", "backups");
  const moved = applyLegacy(agentDir, plan, backups, "stamp");
  expect(moved).toBe(join(backups, "extension-permissions-stamp"));
  expect(existsSync(join(agentDir, "extensions", "permissions"))).toBe(false);
  expect(existsSync(join(moved!, "index.ts"))).toBe(true);
});

test("nothing legacy means nothing to do", () => {
  expect(planLegacy(agentDir)).toEqual({ conversions: [], disableExtension: false });
});

test("ask_user_question users keep it: rpiv-ask-user-question or the old permissions extension", () => {
  expect(hadLegacyAskTool(agentDir, { packages: ["npm:pi-lens"] })).toBe(false);
  expect(hadLegacyAskTool(agentDir, { packages: [{ source: "npm:@juicesharp/rpiv-ask-user-question@1.2.0" }] })).toBe(true);
  mkdirSync(join(agentDir, "extensions", "permissions"), { recursive: true });
  expect(hadLegacyAskTool(agentDir, {})).toBe(true);
});

test("enabling the legacy ask tool keeps other keys and never overrides a choice", () => {
  const path = join(agentDir, "pi-ano", "ask.json");
  expect(enableLegacyAskTool(agentDir)).toBe(true);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ legacyTool: true });

  writeFileSync(path, JSON.stringify({ notify: "off" }));
  expect(enableLegacyAskTool(agentDir)).toBe(true);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ notify: "off", legacyTool: true });

  writeFileSync(path, JSON.stringify({ legacyTool: false }));
  expect(enableLegacyAskTool(agentDir)).toBe(false);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ legacyTool: false });

  writeFileSync(path, "{ broken");
  expect(enableLegacyAskTool(agentDir)).toBe(false);
});

test("a checkout path with a trailing slash gives clean package paths, and repairs double-slash entries", () => {
  const plan = planMigration({ root: "/home/user/pi-ano/", settings: { packages: [{ source: "/home/user/pi-ano//packages/ui" }] } });
  expect(plan.added).toContain("/home/user/pi-ano/packages/ui");
  expect(plan.added.some((source) => source.includes("//"))).toBe(false);
  expect(JSON.stringify(plan.next)).not.toContain("//packages");
});

test("entries for packages merged in 0.18 are replaced by the package they moved into", () => {
  const settings = { packages: ["npm:@anorebel/pi-ano-memory@0.7.0", "/old/clone/packages/settings", "npm:@anorebel/pi-ano-ask", "npm:pi-lens"] };
  const plan = planMigration({ root, settings });
  expect(plan.removed).toEqual(["npm:@anorebel/pi-ano-memory@0.7.0", "/old/clone/packages/settings", "npm:@anorebel/pi-ano-ask"]);
  expect(plan.kept).toEqual(["npm:pi-lens"]);
  expect(plan.added).toEqual(["automode", "search", "ui", "misc", "subagents"].map((name) => `${root}/packages/${name}`));
  expect(RETIRED_PACKAGES).toMatchObject({ memory: "misc", settings: "ui", ask: "automode" });
});
