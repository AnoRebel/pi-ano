import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fakeNpmBin } from "../../../tests/harness/fake-npm";
import { difitManifest, feedbackAddonDir, feedbackAddonStatus, findNpm, installFeedbackAddon, removeFeedbackAddon, vendorDifitManifest } from "../src/feedback-addon";

let agent: string, bin: string;
beforeEach(() => { agent = mkdtempSync(join(tmpdir(), "pi-ano-addon-")); bin = fakeNpmBin(); });
afterEach(() => { rmSync(agent, { recursive: true, force: true }); rmSync(bin, { recursive: true, force: true }); });
const env = (extra: Record<string, string> = {}) => ({ ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, ...extra });

test("installs pi-feedback into the add-on folder with npm, without peers or install scripts", async () => {
  expect(vendorDifitManifest(agent)).toBeUndefined();
  expect((await feedbackAddonStatus(agent)).installed).toBe(false);
  const lines: string[] = [];
  const manifest = await installFeedbackAddon({ agentDir: agent, env: env(), onLine: (line) => lines.push(line) });
  expect(manifest).toBe(join(feedbackAddonDir(agent), "node_modules", "difit", "package.json"));
  expect(lines).toContain("added 323 packages in 1s");
  const args = readFileSync(join(bin, "npm.log"), "utf8");
  expect(args).toContain(`install --prefix ${feedbackAddonDir(agent)} --omit=dev --no-audit --no-fund --legacy-peer-deps --ignore-scripts pi-feedback@^0.1`);
  const status = await feedbackAddonStatus(agent);
  expect(status.installed).toBe(true);
  expect(status.bytes).toBeGreaterThan(0);
  expect(await removeFeedbackAddon(agent)).toBe(true);
  expect(existsSync(feedbackAddonDir(agent))).toBe(false);
  expect(await removeFeedbackAddon(agent)).toBe(false);
});

test("a failed npm run rejects with npm's own output and leaves no difit", async () => {
  await expect(installFeedbackAddon({ agentDir: agent, env: env({ FAKE_NPM_FAIL: "1" }) })).rejects.toThrow(/exited with 1[\s\S]*404 Not Found/);
  expect(vendorDifitManifest(agent)).toBeUndefined();
});

test("a missing npm is a clear error, and an abort kills npm", async () => {
  expect(findNpm({ PATH: agent })).toBeUndefined();
  await expect(installFeedbackAddon({ agentDir: agent, env: { PATH: agent } })).rejects.toThrow(/npm was not found on PATH/);
  const controller = new AbortController();
  const running = installFeedbackAddon({ agentDir: agent, env: env({ FAKE_NPM_SLEEP: "5" }), signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await expect(running).rejects.toThrow(/cancelled/);
});

test("difit resolves through pi-feedback first, then directly", () => {
  const root = join(agent, "local");
  mkdirSync(join(root, "node_modules", "difit"), { recursive: true });
  writeFileSync(join(root, "node_modules", "difit", "package.json"), "{}");
  expect(difitManifest(join(root, "index.js"))).toBe(join(root, "node_modules", "difit", "package.json"));
  const nested = join(agent, "nested");
  mkdirSync(join(nested, "node_modules", "difit"), { recursive: true });
  mkdirSync(join(nested, "node_modules", "pi-feedback", "node_modules", "difit"), { recursive: true });
  writeFileSync(join(nested, "node_modules", "difit", "package.json"), "{}");
  writeFileSync(join(nested, "node_modules", "pi-feedback", "package.json"), "{}");
  writeFileSync(join(nested, "node_modules", "pi-feedback", "node_modules", "difit", "package.json"), "{}");
  expect(difitManifest(join(nested, "index.js"))).toBe(join(nested, "node_modules", "pi-feedback", "node_modules", "difit", "package.json"));
  expect(difitManifest(join(agent, "elsewhere", "index.js"))).toBeUndefined();
});
