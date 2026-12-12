import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isPianoSource, OPTIONAL_PACKAGES, PIANO_PACKAGES, sourceOf, stripVersion } from "./migrate.js";

export interface InstallResult {
  ok: boolean;
  installed: string[];
  failed: string[];
  /** pi-ano entries from another source that this install removed. */
  replaced: string[];
  backup?: string;
}

export interface InstallOptions {
  root: string;
  agentDir: string;
  run: (command: string[]) => number;
  stamp?: () => string;
}

interface Candidate {
  name: string;
  source: string;
}

const PRE_REVERT = "-pre-revert.json";

/** The old local permissions extension, relative to the agent dir. */
export const LEGACY_EXTENSION = join("extensions", "permissions");
/** Where migrate parks that extension; it shares the stamp of the settings backup taken in the same run. */
export const extensionBackup = (backupDir: string, stamp: string): string => join(backupDir, `extension-permissions-${stamp}`);

const timestamp = (): string => new Date().toISOString().replace(/[:.]/g, "-");

/** Replaces a file via temp + rename so a crash never leaves it half-written. */
export function writeAtomic(path: string, text: string): void {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, path);
}

/** True when `root` is a pi-ano checkout (an npm install of the CLI has no packages/ tree). */
export const hasCheckout = (root: string): boolean => existsSync(join(root, "packages", "settings", "package.json"));

export function assertCheckout(root: string): void {
  if (!hasCheckout(root)) {
    throw new Error(
      `no pi-ano checkout at ${root} (packages/settings/package.json is missing); run the CLI from a clone or set PI_ANO_ROOT`,
    );
  }
}

function extensionPackages(root: string): Candidate[] {
  const packagesDir = join(root, "packages");
  const candidates: Candidate[] = [];
  for (const folder of readdirSync(packagesDir)) {
    const dir = join(packagesDir, folder);
    const manifestPath = join(dir, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    const pi = manifest.pi && typeof manifest.pi === "object" ? (manifest.pi as Record<string, unknown>) : {};
    const extensions = Array.isArray(pi.extensions) ? pi.extensions : [];
    if (extensions.length === 0) continue;
    candidates.push({ name: typeof manifest.name === "string" ? manifest.name : folder, source: dir });
  }
  return candidates;
}

function backupSettings(agentDir: string, stamp: string, suffix = ".json"): string | undefined {
  const settingsPath = join(agentDir, "settings.json");
  if (!existsSync(settingsPath)) return undefined;
  const backupDir = join(agentDir, "pi-ano", "backups");
  mkdirSync(backupDir, { recursive: true });
  const backup = join(backupDir, `settings-${stamp}${suffix}`);
  cpSync(settingsPath, backup);
  return backup;
}

/**
 * Removes pi-ano entries that point somewhere other than this install's sources (another clone, or
 * npm when installing from a checkout and vice versa), so each package is loaded once. Runs after
 * the settings backup, so revert undoes it.
 */
function dropOtherSources(agentDir: string, candidates: Candidate[]): string[] {
  const path = join(agentDir, "settings.json");
  if (!existsSync(path)) return [];
  const settings = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (!Array.isArray(settings.packages)) return [];
  const wanted = new Set(candidates.map((candidate) => candidate.source.replace(/\/+$/, "")));
  const replaced: string[] = [];
  settings.packages = settings.packages.filter((entry) => {
    const source = sourceOf(entry);
    if (!source || !isPianoSource(source) || wanted.has(stripVersion(source).replace(/\/+$/, ""))) return true;
    replaced.push(source);
    return false;
  });
  if (replaced.length > 0) writeAtomic(path, `${JSON.stringify(settings, null, 2)}\n`);
  return replaced;
}

function installAll(options: Omit<InstallOptions, "root">, candidates: Candidate[]): InstallResult {
  const backup = backupSettings(options.agentDir, options.stamp?.() ?? timestamp());
  const replaced = dropOtherSources(options.agentDir, candidates);
  const installed: string[] = [];
  const failed: string[] = [];
  for (const candidate of candidates) {
    if (options.run(["pi", "install", candidate.source]) === 0) installed.push(candidate.name);
    else failed.push(candidate.name);
  }
  return { ok: installed.length > 0 && failed.length === 0, installed, failed, replaced, ...(backup ? { backup } : {}) };
}

/** Installs every extension package of a checkout by path; throws outside a checkout. */
export function installLocal(options: InstallOptions): InstallResult {
  assertCheckout(options.root);
  return installAll(options, extensionPackages(options.root));
}

/** Installs the published extension packages from npm, for a CLI installed without a checkout. */
export function installPublished(options: Omit<InstallOptions, "root">): InstallResult {
  return installAll(
    options,
    [...PIANO_PACKAGES, ...OPTIONAL_PACKAGES].map((name) => ({ name: `@anorebel/pi-ano-${name}`, source: `npm:@anorebel/pi-ano-${name}` })),
  );
}

/**
 * Restores the newest install/migrate backup, snapshotting the current settings first. A legacy
 * permissions extension parked by the same migrate run is moved back unless one is already in place.
 */
export function revertInstall(agentDir: string, stamp: () => string = timestamp): { restored: string; snapshot?: string; extension?: string } {
  const backupDir = join(agentDir, "pi-ano", "backups");
  const backups = existsSync(backupDir)
    ? readdirSync(backupDir)
        .filter((file) => file.startsWith("settings-") && file.endsWith(".json") && !file.endsWith(PRE_REVERT))
        .sort()
    : [];
  const newest = backups.at(-1);
  if (!newest) throw new Error("no settings backup to restore");
  const source = join(backupDir, newest);
  const snapshot = backupSettings(agentDir, stamp(), PRE_REVERT);
  writeAtomic(join(agentDir, "settings.json"), readFileSync(source, "utf8"));
  const parked = extensionBackup(backupDir, newest.slice("settings-".length, -".json".length));
  const extension = join(agentDir, LEGACY_EXTENSION);
  const restoreExtension = existsSync(parked) && !existsSync(extension);
  if (restoreExtension) {
    mkdirSync(join(agentDir, "extensions"), { recursive: true });
    renameSync(parked, extension);
  }
  return { restored: source, ...(snapshot ? { snapshot } : {}), ...(restoreExtension ? { extension } : {}) };
}
