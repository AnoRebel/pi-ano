#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  agentDir as resolveAgentDir,
  FEEDBACK_ADDON_SIZE,
  feedbackAddonDir,
  feedbackAddonStatus,
  formatBytes,
  installFeedbackAddon,
  removeFeedbackAddon,
  vendorDifitManifest,
} from "@anorebel/pi-ano-shared";
import { runDoctor } from "./doctor.js";
import { applyLegacy, planLegacy } from "./legacy.js";
import { enableLegacyAskTool, hadLegacyAskTool, planMigration } from "./migrate.js";
import { assertCheckout, hasCheckout, installLocal, installPublished, revertInstall, writeAtomic } from "./install.js";

// dist/cli.js (or src/cli.ts) lives in <root>/packages/pi-ano/, so the checkout is three levels up.
const root = process.env.PI_ANO_ROOT?.trim() || fileURLToPath(new URL("../../../", import.meta.url));
const agentDir = resolveAgentDir();

function hostVersion(): string | undefined {
  const fromEnv = process.env.PI_CODING_AGENT_VERSION?.trim();
  if (fromEnv) return fromEnv;
  const result = spawnSync("pi", ["--version"], { encoding: "utf8" });
  const last = (result.stdout ?? "").trim().split(/\s+/).at(-1);
  return last || undefined;
}

function fail(cause: unknown): never {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exit(1);
}

/** The optional /feedback browser review add-on (pi-feedback's difit), outside Pi's package list. */
async function feedbackAddon(action: string | undefined): Promise<number> {
  const dir = feedbackAddonDir(agentDir);
  if (action === "install") {
    console.log(`installing the /feedback browser review add-on (${FEEDBACK_ADDON_SIZE}) into ${dir}`);
    try {
      await installFeedbackAddon({ agentDir, onLine: (line) => console.log(`  npm: ${line}`) });
    } catch (cause) {
      console.error(`feedback add-on install failed: ${cause instanceof Error ? cause.message : String(cause)}`);
      return 1;
    }
    console.log("feedback add-on installed; /feedback uses it without a reload");
    return 0;
  }
  if (action === "remove") {
    console.log((await removeFeedbackAddon(agentDir)) ? `removed ${dir}` : `feedback add-on not installed (${dir})`);
    return 0;
  }
  if (action === "status") {
    const status = await feedbackAddonStatus(agentDir);
    console.log(status.installed ? `feedback add-on installed at ${dir} · ${formatBytes(status.bytes)}` : `feedback add-on not installed (${dir})`);
    return 0;
  }
  console.error("usage: pi-ano feedback <install|remove|status>");
  return 2;
}

const command = process.argv[2] ?? "doctor";

if (command === "doctor") {
  const report = runDoctor({ root, agentDir, hostVersion: hostVersion() });
  for (const check of report.checks) {
    console.log(`${check.ok ? "ok  " : "FAIL"} ${check.id.padEnd(13)} ${check.detail}`);
  }
  console.log(report.ok ? "doctor: clean" : "doctor: problems found");
  process.exit(report.ok ? 0 : 1);
} else if (command === "install" || command === "install:local") {
  const run = (cmd: string[]): number => spawnSync(cmd[0] ?? "", cmd.slice(1), { stdio: "inherit" }).status ?? 1;
  let result;
  const published = command === "install" && !hasCheckout(root);
  try {
    // A plain `install` from an npm-installed CLI has no checkout, so it installs the published packages.
    result = published ? installPublished({ agentDir, run }) : installLocal({ root, agentDir, run });
  } catch (cause) {
    fail(cause);
  }
  for (const source of result.replaced) console.log(`replaced  ${source}`);
  for (const name of result.installed) console.log(`installed ${name}`);
  for (const name of result.failed) console.error(`failed    ${name}`);
  if (result.installed.length === 0 && result.failed.length === 0) console.error("nothing to install");
  if (result.backup) console.log(`settings backup: ${result.backup}`);
  if (process.argv.includes("--feedback")) process.exit(result.ok && (await feedbackAddon("install")) === 0 ? 0 : 1);
  // A checkout's pringled finds its dev copy of pi-feedback; a published install has no add-on until asked.
  if (published && !vendorDifitManifest(agentDir)) {
    console.log(`optional: /feedback's browser review add-on (${FEEDBACK_ADDON_SIZE}) is not installed; add it with \`pi-ano feedback install\``);
  }
  process.exit(result.ok ? 0 : 1);
} else if (command === "migrate") {
  try {
    assertCheckout(root);
  } catch (cause) {
    fail(cause);
  }
  const settingsPath = join(agentDir, "settings.json");
  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, "utf8")) as Record<string, unknown>;
    } catch (cause) {
      fail(`cannot parse ${settingsPath}: ${cause instanceof Error ? cause.message : String(cause)}; fix it and rerun`);
    }
  }
  const legacy = planLegacy(agentDir);
  // Checked before the permissions extension is parked: it registered ask_user_question.
  const askLegacy = hadLegacyAskTool(agentDir, settings);
  // The old permissions extension registers ask_user_question; ask is skipped only while it stays active.
  const permissionsActive = existsSync(join(agentDir, "extensions", "permissions", "index.ts")) && !legacy.disableExtension;
  const plan = planMigration({ root, settings, skipAsk: permissionsActive });
  console.log(`removed: ${plan.removed.length ? plan.removed.join(", ") : "none"}`);
  console.log(`added:   ${plan.added.length} local packages from ${join(root, "packages")}`);
  for (const entry of legacy.conversions) {
    const detail =
      entry.status === "convert"
        ? `${entry.from} -> ${entry.to} (imported: ${entry.imported.join(", ") || "none"}; dropped: ${entry.dropped.join(", ") || "none"})`
        : entry.status === "exists"
          ? `${entry.to} already exists; ${entry.from} not converted`
          : `${entry.from} not recognised; not converted`;
    console.log(`config:  ${entry.pkg}: ${detail}`);
  }
  if (legacy.disableExtension) console.log(`legacy:  ${join(agentDir, "extensions", "permissions")} is disabled (moved to backups; revert restores it)`);
  if (permissionsActive) console.log("warning: extensions/permissions stays active, so ask is not added");
  for (const warning of plan.warnings.slice(1)) console.log(`warning: ${warning}`);
  if (askLegacy) console.log("config:  ask: legacyTool on, so ask_user_question stays available");
  if (!process.argv.includes("--apply")) {
    console.log("dry run: pass --apply to write settings.json (a backup is kept)");
    process.exit(0);
  }
  mkdirSync(agentDir, { recursive: true });
  const backupDir = join(agentDir, "pi-ano", "backups");
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  // Always keep a backup, so revert can undo this run (and restore a parked extension) even without prior settings.
  const backup = join(backupDir, `settings-${stamp}.json`);
  if (existsSync(settingsPath)) copyFileSync(settingsPath, backup);
  else writeFileSync(backup, "{}\n");
  try {
    const parked = applyLegacy(agentDir, legacy, backupDir, stamp);
    if (parked) console.log(`moved legacy permissions extension to ${parked}`);
    if (askLegacy && enableLegacyAskTool(agentDir)) console.log(`set legacyTool in ${join(agentDir, "pi-ano", "ask.json")}`);
  } catch (cause) {
    fail(cause);
  }
  writeAtomic(settingsPath, `${JSON.stringify(plan.next, null, 2)}\n`);
  console.log(`wrote ${settingsPath}; backup in ${backupDir}`);
} else if (command === "revert") {
  try {
    const result = revertInstall(agentDir);
    if (result.snapshot) console.log(`previous settings saved to ${result.snapshot}`);
    console.log(`restored ${result.restored}`);
    if (result.extension) console.log(`restored legacy extension ${result.extension}`);
  } catch (cause) {
    fail(cause);
  }
} else if (command === "feedback") {
  process.exit(await feedbackAddon(process.argv[3]));
} else {
  console.error("usage: pi-ano <doctor|install [--feedback]|install:local [--feedback]|migrate [--apply]|revert|feedback <install|remove|status>>");
  process.exit(2);
}
