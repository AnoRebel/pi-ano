import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { migrateLegacyPermissions } from "@anorebel/pi-ano-automode/migrate";
import { migrateWebSearch } from "@anorebel/pi-ano-search/migrate";
import { extensionBackup, LEGACY_EXTENSION, writeAtomic } from "./install.js";

interface Source {
  pkg: "automode" | "search";
  /** Candidate legacy files, relative to the agent dir; the first that exists is used. */
  files: string[];
  convert: (raw: unknown) => { config: unknown; imported: string[]; dropped: string[] };
}

const SOURCES: Source[] = [
  {
    pkg: "automode",
    files: [join("permissions", "config.json")],
    convert: migrateLegacyPermissions,
  },
  { pkg: "search", files: ["web-search.json"], convert: migrateWebSearch },
];

export interface LegacyConversion {
  pkg: Source["pkg"];
  from: string;
  to: string;
  /** convert: will write `to`; exists: `to` is kept as is; unrecognized: the old file could not be read. */
  status: "convert" | "exists" | "unrecognized";
  imported: string[];
  dropped: string[];
  config?: unknown;
}

export interface LegacyPlan {
  conversions: LegacyConversion[];
  /** True when a recognised permissions config exists, so automode replaces the old extension. */
  disableExtension: boolean;
}

/** Reads legacy configs and plans their conversion; never writes. */
export function planLegacy(agentDir: string): LegacyPlan {
  const conversions: LegacyConversion[] = [];
  for (const source of SOURCES) {
    const file = source.files.map((name) => join(agentDir, name)).find((path) => existsSync(path));
    if (!file) continue;
    const to = join(agentDir, "pi-ano", `${source.pkg}.json`);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      conversions.push({ pkg: source.pkg, from: file, to, status: "unrecognized", imported: [], dropped: [] });
      continue;
    }
    const result = source.convert(raw);
    // The converters report an unusable file as a single dropped "legacy config".
    const recognized = !(result.imported.length === 0 && result.dropped.length === 1 && result.dropped[0] === "legacy config");
    const status = !recognized ? "unrecognized" : existsSync(to) ? "exists" : "convert";
    conversions.push({
      pkg: source.pkg,
      from: file,
      to,
      status,
      imported: recognized ? result.imported : [],
      dropped: recognized ? result.dropped : [],
      ...(status === "convert" ? { config: result.config } : {}),
    });
  }
  const disableExtension =
    existsSync(join(agentDir, LEGACY_EXTENSION)) && conversions.some((entry) => entry.pkg === "automode" && entry.status !== "unrecognized");
  return { conversions, disableExtension };
}

/**
 * Writes the planned configs (never over an existing one) and parks the legacy extension in the
 * backup dir under `stamp`, so `revert` of the matching settings backup can move it back.
 * Returns the parked extension path, if any. Legacy config files are left in place.
 */
export function applyLegacy(agentDir: string, plan: LegacyPlan, backupDir: string, stamp: string): string | undefined {
  for (const entry of plan.conversions) {
    if (entry.status !== "convert" || existsSync(entry.to)) continue;
    mkdirSync(join(agentDir, "pi-ano"), { recursive: true });
    writeAtomic(entry.to, `${JSON.stringify(entry.config, null, 2)}\n`);
  }
  if (!plan.disableExtension) return undefined;
  const source = join(agentDir, LEGACY_EXTENSION);
  if (!existsSync(source)) return undefined;
  const parked = extensionBackup(backupDir, stamp);
  mkdirSync(backupDir, { recursive: true });
  renameSync(source, parked);
  return parked;
}
