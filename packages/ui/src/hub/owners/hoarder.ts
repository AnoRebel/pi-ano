import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readdir, readFile, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SettingsOwner, SettingsRow } from "@anorebel/pi-ano-shared";
import { agentDir } from "@anorebel/pi-ano-shared";

/**
 * Session hoarder (@moyai/pi-session-hoarder) through its documented global config,
 * `<agent dir>/session-hoarder.json`. Hoarder stores each checkpoint as a whole gzip copy named
 * by its SHA-256 and its catalogs point only at the newest one, so superseded copies pile up;
 * pruning deletes only copies no catalog or receipt names, and none written in the last hour.
 */
const DIGEST = /[0-9a-f]{64}/g;
const GRACE_MS = 60 * 60 * 1000;
const INTERVALS = [
  { label: "Every 30 seconds (hoarder default)", value: 30_000 },
  { label: "Every 2 minutes", value: 120_000 },
  { label: "Every 10 minutes", value: 600_000 },
  { label: "Every 30 minutes", value: 1_800_000 },
] as const;

interface Usage { total: number; files: number; stale: number; staleBytes: number }
type Config = Record<string, unknown>;

export const hoarderConfigPath = (): string => join(agentDir(), "session-hoarder.json");

const readConfig = (): Config => {
  try {
    const value: unknown = JSON.parse(readFileSync(hoarderConfigPath(), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Config : {};
  } catch { return {}; }
};

const storageRoot = (config: Config): string => {
  const root = typeof config.storageRoot === "string" && config.storageRoot.trim() ? config.storageRoot.trim() : join(agentDir(), "session-hoarder");
  return root.startsWith("~/") ? join(homedir(), root.slice(2)) : root;
};

async function walk(dir: string, out: string[] = []): Promise<string[]> {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, out);
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

const digestOf = (path: string): string | undefined => path.split("/").pop()?.match(/^[0-9a-f]{64}/)?.[0];

/** Every digest named outside the object store: catalogs, receipts and any other metadata. */
async function referenced(root: string): Promise<Set<string>> {
  const names = new Set<string>();
  const objects = join(root, "objects"), tmp = join(root, "tmp");
  for (const path of await walk(root)) {
    if (path.startsWith(objects + "/") || path.startsWith(tmp + "/")) continue;
    try { for (const digest of (await readFile(path, "utf8")).match(DIGEST) ?? []) names.add(digest); } catch { /* unreadable: names nothing */ }
  }
  return names;
}

/** Old copies nothing names; `remove` deletes them. */
export async function scanHoarder(root: string, remove = false, now = Date.now()): Promise<Usage> {
  const keep = await referenced(root);
  const usage: Usage = { total: 0, files: 0, stale: 0, staleBytes: 0 };
  for (const path of await walk(root)) {
    let info;
    try { info = await stat(path); } catch { continue; }
    const digest = path.includes("/objects/") ? digestOf(path) : undefined;
    if (digest && !keep.has(digest) && now - info.mtimeMs > GRACE_MS) {
      usage.stale++; usage.staleBytes += info.size;
      if (remove) { try { await unlink(path); continue; } catch { /* counted below as still there */ } }
    }
    usage.total += info.size; usage.files++;
  }
  return usage;
}

const size = (bytes: number): string => bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : bytes >= 2 ** 20 ? `${(bytes / 2 ** 20).toFixed(0)} MB` : `${Math.ceil(bytes / 1024)} KB`;

/** Rows only when hoarder is installed (its package is in settings) or configured. */
export function createHoarderOwner(installed: () => boolean): SettingsOwner & { start(): void } {
  let usage: Usage | undefined, error: string | undefined, scanning: Promise<void> | undefined, freed = 0;
  const measure = (remove = false): Promise<void> => {
    scanning ??= scanHoarder(storageRoot(readConfig()), remove)
      .then((result) => { if (remove) freed = result.staleBytes; usage = remove ? { ...result, stale: 0, staleBytes: 0 } : result; error = undefined; })
      .catch((cause) => { error = cause instanceof Error ? cause.message : String(cause); })
      .finally(() => { scanning = undefined; });
    return scanning;
  };
  const write = (patch: Config): void => {
    const path = hoarderConfigPath(), temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ ...readConfig(), ...patch }, null, 2)}\n`);
    renameSync(temp, path);
  };
  const group = "Session backups (session hoarder)";
  return {
    id: "session-hoarder",
    title: "Session hoarder",
    tabs: ["sessions"],
    start() { if (installed() || existsSync(hoarderConfigPath())) void measure(); },
    rows(): SettingsRow[] {
      if (!installed()) return [];
      const config = readConfig(), root = storageRoot(config);
      const debounce = typeof config.debounceMs === "number" ? config.debounceMs : 30_000;
      const choices = INTERVALS.some((c) => c.value === debounce) ? [...INTERVALS] : [...INTERVALS, { label: `Every ${Math.round(debounce / 1000)} seconds (custom)`, value: debounce }];
      const measured = usage ? `${size(usage.total)} in ${usage.files} files` : error ? `could not measure: ${error}` : "measuring…";
      return [
        { id: "hoarder:enabled", label: "Back up sessions", group, scope: "User", kind: "toggle", reload: true, value: config.enabled !== false,
          help: "Keeps a second copy of every session, plus the full bash output Pi's session points to. Applies after /reload." },
        { id: "hoarder:interval", label: "Save a copy", group, scope: "User", kind: "choice", reload: true, value: debounce, choices,
          help: "Each save is a whole compressed copy of the session, so frequent saves use much more disk. Applies after /reload." },
        { id: "hoarder:location", label: "Location", group, scope: "User", kind: "readonly", value: root,
          help: "Where the copies are stored.", changeHint: `Set "storageRoot" in ${hoarderConfigPath()}.` },
        { id: "hoarder:size", label: "Size on disk", group, scope: "User", kind: "readonly", value: measured,
          help: "Everything under the location: current copies, superseded ones, bash output and the index." },
        { id: "hoarder:prune", label: "Prune old copies", group, scope: "User", kind: "action",
          value: usage ? (usage.stale ? `free ${size(usage.staleBytes)} (${usage.stale} copies)` : "nothing to prune") : "measuring…",
          help: "Deletes superseded copies that no session record or upload receipt points to, and none from the last hour. The current copy of every session stays." },
      ];
    },
    async set(id, value) {
      if (id === "hoarder:enabled" && typeof value === "boolean") { write({ enabled: value }); return "saved; applies after /reload"; }
      if (id === "hoarder:interval" && typeof value === "number") { write({ debounceMs: value }); return "saved; applies after /reload"; }
      if (id === "hoarder:prune") {
        await scanning; await measure(true);
        return error ? `prune failed: ${error}` : `freed ${size(freed)}`;
      }
      throw new Error("Invalid session hoarder setting");
    },
  };
}
