import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installLocal, installPublished, revertInstall } from "../src/install";

let root: string;
let agentDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pi-ano-install-root-"));
  agentDir = mkdtempSync(join(tmpdir(), "pi-ano-install-agent-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
});

const writeExtension = (folder: string): void => {
  mkdirSync(join(root, "packages", folder), { recursive: true });
  writeFileSync(join(root, "packages", folder, "package.json"), JSON.stringify({ name: `@anorebel/pi-ano-${folder}`, pi: { extensions: ["./dist/index.js"] } }));
};
const backups = () => join(agentDir, "pi-ano", "backups");

test("local install refuses to run outside a pi-ano checkout", () => {
  const commands: string[][] = [];
  expect(() => installLocal({ root, agentDir, run: (cmd) => (commands.push(cmd), 0) })).toThrow("packages/ui/package.json");
  expect(commands).toEqual([]);
});

test("local install with zero candidates is a failure", () => {
  mkdirSync(join(root, "packages", "ui"), { recursive: true });
  writeFileSync(join(root, "packages", "ui", "package.json"), JSON.stringify({ name: "@anorebel/pi-ano-ui" }));
  const result = installLocal({ root, agentDir, run: () => 0 });
  expect(result.ok).toBe(false);
  expect(result.installed).toEqual([]);
});

test("local install installs each extension package from the checkout", () => {
  writeExtension("ui");
  writeExtension("automode");
  const commands: string[][] = [];
  const result = installLocal({ root, agentDir, run: (cmd) => (commands.push(cmd), 0) });
  expect(result.ok).toBe(true);
  expect(commands).toContainEqual(["pi", "install", join(root, "packages", "automode")]);
});

test("published install installs every extension package from npm", () => {
  const commands: string[][] = [];
  const result = installPublished({ agentDir, run: (cmd) => (commands.push(cmd), 0) });
  expect(result.ok).toBe(true);
  expect(commands.map((cmd) => cmd[2])).toEqual(["automode", "search", "ui", "misc", "subagents"].map((name) => `npm:@anorebel/pi-ano-${name}`));
  expect(commands.some((cmd) => cmd[2] === "npm:@anorebel/pi-ano")).toBe(false);
});

test("revert snapshots the current settings first and a second revert does not restore that snapshot", () => {
  mkdirSync(backups(), { recursive: true });
  writeFileSync(join(backups(), "settings-2026-01-01T00-00-00-000Z.json"), '{"v":"old"}\n');
  writeFileSync(join(agentDir, "settings.json"), '{"v":"current"}\n');

  revertInstall(agentDir);
  expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).v).toBe("old");
  const snapshot = readdirSync(backups()).find((file) => file.endsWith("-pre-revert.json"));
  expect(snapshot).toBeDefined();
  expect(JSON.parse(readFileSync(join(backups(), snapshot!), "utf8")).v).toBe("current");

  writeFileSync(join(agentDir, "settings.json"), '{"v":"edited"}\n');
  revertInstall(agentDir);
  expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).v).toBe("old");
  expect(readdirSync(agentDir).filter((file) => file.endsWith(".tmp"))).toEqual([]);
});

test("revert moves a legacy extension parked by the same migrate back into place", () => {
  mkdirSync(join(backups(), "extension-permissions-2026-02-02T00-00-00-000Z"), { recursive: true });
  writeFileSync(join(backups(), "extension-permissions-2026-02-02T00-00-00-000Z", "index.ts"), "legacy");
  writeFileSync(join(backups(), "settings-2026-02-02T00-00-00-000Z.json"), '{"v":"old"}\n');
  writeFileSync(join(agentDir, "settings.json"), '{"v":"current"}\n');

  const result = revertInstall(agentDir);
  expect(result.extension).toBe(join(agentDir, "extensions", "permissions"));
  expect(readFileSync(join(agentDir, "extensions", "permissions", "index.ts"), "utf8")).toBe("legacy");
  expect(readdirSync(backups()).some((file) => file.startsWith("extension-permissions-"))).toBe(false);
});

test("revert never clobbers a permissions extension that came back meanwhile", () => {
  mkdirSync(join(backups(), "extension-permissions-2026-02-02T00-00-00-000Z"), { recursive: true });
  writeFileSync(join(backups(), "settings-2026-02-02T00-00-00-000Z.json"), "{}\n");
  mkdirSync(join(agentDir, "extensions", "permissions"), { recursive: true });
  writeFileSync(join(agentDir, "extensions", "permissions", "index.ts"), "newer");

  const result = revertInstall(agentDir);
  expect(result.extension).toBeUndefined();
  expect(readFileSync(join(agentDir, "extensions", "permissions", "index.ts"), "utf8")).toBe("newer");
});

test("switching between npm and a checkout replaces the other source's pi-ano entries", () => {
  writeFileSync(
    join(agentDir, "settings.json"),
    JSON.stringify({
      packages: ["/old/clone/packages/ui", { source: "/old/clone/packages/settings/" }, "npm:other-extension", "npm:@anorebel/pi-ano-ui@0.0.9"],
      theme: "dark",
    }),
  );
  const result = installPublished({ agentDir, run: () => 0 });
  const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
  expect(settings.packages).toEqual(["npm:other-extension", "npm:@anorebel/pi-ano-ui@0.0.9"]);
  expect(settings.theme).toBe("dark");
  expect(result.replaced).toEqual(["/old/clone/packages/ui", "/old/clone/packages/settings/"]);

  writeExtension("settings");
  writeExtension("ui");
  const local = installLocal({ root, agentDir, run: () => 0 });
  expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).packages).toEqual(["npm:other-extension"]);
  expect(local.replaced).toEqual(["npm:@anorebel/pi-ano-ui@0.0.9"]);
});

test("installing from npm drops the names retired in 0.18 and installs automode before ui", () => {
  writeFileSync(
    join(agentDir, "settings.json"),
    JSON.stringify({ packages: ["npm:@anorebel/pi-ano-ask", { source: "npm:@anorebel/pi-ano-settings@0.17.0" }, "npm:@anorebel/pi-ano-ui", "npm:other"] }),
  );
  const commands: string[][] = [];
  const result = installPublished({ agentDir, run: (cmd) => (commands.push(cmd), 0) });
  expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).packages).toEqual(["npm:@anorebel/pi-ano-ui", "npm:other"]);
  expect(result.replaced).toEqual(["npm:@anorebel/pi-ano-ask", "npm:@anorebel/pi-ano-settings@0.17.0"]);
  const order = commands.map((cmd) => cmd[2]);
  expect(order.indexOf("npm:@anorebel/pi-ano-automode")).toBeLessThan(order.indexOf("npm:@anorebel/pi-ano-ui"));
});
