import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runDoctor } from "../src/doctor";

const writePackage = (root: string, folder: string, manifest: Record<string, unknown>, dist = true): void => {
  const dir = join(root, "packages", folder);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@test/${folder}`, version: "0.0.0", ...manifest }, null, 2));
  writeFileSync(join(dir, "src", "index.ts"), 'import { join } from "node:path";\nexport const x = join("a", "b");\n');
  if (dist) {
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist", "index.js"), "export const x = 1;\n");
  }
};

let root: string;
let agentDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pi-ano-doctor-root-"));
  agentDir = mkdtempSync(join(tmpdir(), "pi-ano-doctor-agent-"));
  writePackage(root, "shared", { private: true });
  writePackage(root, "ui", {
    license: "MIT",
    files: ["dist"],
    keywords: ["pi-package"],
    pi: { extensions: ["./dist/index.js"] },
    peerDependencies: { "@earendil-works/pi-tui": "*" },
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
});

describe("runDoctor", () => {
  test("passes a healthy workspace on a supported host", () => {
    const report = runDoctor({ root, agentDir, hostVersion: "1.8.0" });
    expect(report.ok).toBe(true);
    expect(report.checks.every((check) => check.ok)).toBe(true);
  });

  test("fails below the Pi 1.7 floor", () => {
    const report = runDoctor({ root, agentDir, hostVersion: "1.6.4" });
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.id === "host-version")?.ok).toBe(false);
  });

  test("accepts an unknown host version and says the probe decides", () => {
    const report = runDoctor({ root, agentDir });
    const check = report.checks.find((item) => item.id === "host-version");
    expect(check?.ok).toBe(true);
    expect(check?.detail).toContain("unknown");
  });

  test("fails on a duplicate package source", () => {
    writeFileSync(
      join(agentDir, "settings.json"),
      JSON.stringify({ packages: ["/a/ui", { source: "/a/ui", extensions: [] }] }),
    );
    const report = runDoctor({ root, agentDir, hostVersion: "1.8.0" });
    expect(report.checks.find((check) => check.id === "settings")?.ok).toBe(false);
  });

  test("fails on local package paths that do not exist, and accepts existing and remote ones", () => {
    mkdirSync(join(agentDir, "pkgs", "ui"), { recursive: true });
    const gone = join(root, "packages", "settings");
    writeFileSync(
      join(agentDir, "settings.json"),
      JSON.stringify({ packages: ["./pkgs/ui", join(agentDir, "pkgs", "ui", "/"), "npm:x", "git:github.com/a/b", "https://example.com/p.git", { source: gone }, "./pkgs/old"] }),
    );
    const check = runDoctor({ root, agentDir, hostVersion: "1.8.0" }).checks.find((c) => c.id === "settings");
    expect(check?.ok).toBe(false);
    expect(check?.detail).toBe(`package paths that do not exist: ${gone}, ./pkgs/old (pi-ano migrate replaces renamed pi-ano packages)`);
  });

  test("passes when every local package path exists", () => {
    mkdirSync(join(agentDir, "pkgs", "ui"), { recursive: true });
    writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ packages: ["./pkgs/ui", "npm:x"] }));
    expect(runDoctor({ root, agentDir, hostVersion: "1.8.0" }).checks.find((c) => c.id === "settings")?.ok).toBe(true);
  });

  test("fails on duplicate status keys in the powerline layout", () => {
    writeFileSync(
      join(agentDir, "settings.json"),
      JSON.stringify({ powerline: { customItems: [{ statusKey: "guard" }, { statusKey: "guard" }] } }),
    );
    const report = runDoctor({ root, agentDir, hostVersion: "1.8.0" });
    expect(report.checks.find((check) => check.id === "settings")?.ok).toBe(false);
  });

  test("fails on an unreadable package config", () => {
    mkdirSync(join(agentDir, "pi-ano"), { recursive: true });
    writeFileSync(join(agentDir, "pi-ano", "ui.json"), "{ not json");
    const report = runDoctor({ root, agentDir, hostVersion: "1.8.0" });
    expect(report.checks.find((check) => check.id === "configs")?.ok).toBe(false);
  });

  test("fails when the workspace itself is not packaging-clean", () => {
    writePackage(root, "bad", { license: "MIT", files: ["dist"], pi: { extensions: ["./src/index.ts"] } });
    const report = runDoctor({ root, agentDir, hostVersion: "1.8.0" });
    expect(report.checks.find((check) => check.id === "workspace")?.ok).toBe(false);
  });
});

describe("installLocal", () => {
  beforeEach(() => {
    // installLocal refuses roots that are not a pi-ano checkout.
    mkdirSync(join(root, "packages", "settings"), { recursive: true });
    writeFileSync(join(root, "packages", "settings", "package.json"), JSON.stringify({ name: "@test/settings" }));
  });
  const loadInstall = async () => (await import("../src/install")).installLocal;

  test("installs only packages that declare pi extensions and backs up settings", async () => {
    const settings = { packages: ["keep-me"] };
    const settingsPath = join(agentDir, "settings.json");
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2));

    const calls: string[][] = [];
    const install = await loadInstall();
    const result = install({ root, agentDir, run: (cmd) => (calls.push(cmd), 0) });

    expect(result.installed).toEqual(["@test/ui"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe("pi");
    expect(calls[0]?.[1]).toBe("install");
    expect(calls[0]?.[2]).toBe(join(root, "packages", "ui"));
    expect(typeof result.backup).toBe("string");
    expect(readFileSync(result.backup!, "utf8")).toBe(readFileSync(settingsPath, "utf8"));
  });

  test("reports a failed install without claiming success", async () => {
    const install = await loadInstall();
    const result = install({ root, agentDir, run: () => 1 });
    expect(result.ok).toBe(false);
    expect(result.failed).toEqual(["@test/ui"]);
  });

  test("revert restores the newest settings backup", async () => {
    const settingsPath = join(agentDir, "settings.json");
    writeFileSync(settingsPath, JSON.stringify({ packages: ["original"] }, null, 2));
    const { installLocal, revertInstall } = await import("../src/install");
    const installed = installLocal({ root, agentDir, run: () => 0, stamp: () => "2026-01-01T00-00-00-000Z" });

    writeFileSync(settingsPath, JSON.stringify({ packages: ["changed"] }, null, 2));
    const restored = revertInstall(agentDir);
    expect(restored.restored).toBe(installed.backup!);
    expect(JSON.parse(readFileSync(settingsPath, "utf8"))).toEqual({ packages: ["original"] });
  });
});

test("revert ignores backups that are not settings files", async () => {
  mkdirSync(join(root, "packages", "settings"), { recursive: true });
  writeFileSync(join(root, "packages", "settings", "package.json"), JSON.stringify({ name: "@test/settings" }));
  const settingsPath = join(agentDir, "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ packages: ["original"] }, null, 2));
  const { installLocal, revertInstall } = await import("../src/install");
  installLocal({ root, agentDir, run: () => 0, stamp: () => "2026-01-01T00-00-00-000Z" });
  writeFileSync(join(agentDir, "pi-ano", "backups", "ui-before-palette.json"), JSON.stringify({ side: "left" }));
  writeFileSync(settingsPath, JSON.stringify({ packages: ["changed"] }, null, 2));
  revertInstall(agentDir);
  expect(JSON.parse(readFileSync(settingsPath, "utf8"))).toEqual({ packages: ["original"] });
});
