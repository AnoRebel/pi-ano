import { spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";

/**
 * The optional browser review add-on behind pringled's /feedback: pi-feedback's pinned difit (~195 MB
 * with mermaid, react, express…). It is installed into a pi-ano-managed folder, never as a Pi extension
 * (pi-feedback would register a second /feedback).
 */
export const FEEDBACK_ADDON_SPEC = "pi-feedback@^0.1";
export const FEEDBACK_ADDON_SIZE = "~195 MB";
export const feedbackAddonDir = (agentDir: string): string => join(agentDir, "pi-ano", "vendor", "feedback");
/**
 * --legacy-peer-deps: pi-feedback peers on Pi itself, which npm 7+ would otherwise install (~400 MB).
 * --ignore-scripts: the only install scripts in the tree are @parcel/watcher's build-from-source (a no-op
 * unless npm_config_build_from_source is set; its prebuilt binary is an optional dependency) and a
 * peer-only protobufjs postinstall, so nothing needs to run.
 */
export const feedbackInstallArgs = (agentDir: string): string[] =>
  ["install", "--prefix", feedbackAddonDir(agentDir), "--omit=dev", "--no-audit", "--no-fund", "--legacy-peer-deps", "--ignore-scripts", FEEDBACK_ADDON_SPEC];

/** difit's package.json as seen from `from` (a file path or URL): through pi-feedback first, then directly. */
export function difitManifest(from: string): string | undefined {
  const local = createRequire(from);
  try { return createRequire(local.resolve("pi-feedback/package.json")).resolve("difit/package.json"); } catch { /* try difit directly */ }
  try { return local.resolve("difit/package.json"); } catch { return undefined; }
}

/**
 * The add-on's difit, or undefined when it is not installed. Checked on disk, not through require: Bun
 * caches a failed resolution, so an install in this process would stay invisible until a restart.
 */
export function vendorDifitManifest(agentDir: string): string | undefined {
  const modules = join(feedbackAddonDir(agentDir), "node_modules");
  return [join(modules, "pi-feedback", "node_modules", "difit", "package.json"), join(modules, "difit", "package.json")].find((file) => existsSync(file));
}

export function findNpm(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const names = process.platform === "win32" ? ["npm.exe", "npm"] : ["npm"];
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    for (const name of dir ? names : []) {
      const file = join(dir, name);
      try { accessSync(file, constants.X_OK); return file; } catch { /* next */ }
    }
  }
  return undefined;
}

/** Bytes on disk under `path` (0 when missing); symlinks are not followed. */
export async function diskSize(path: string): Promise<number> {
  const info = await lstat(path).catch(() => undefined);
  if (!info) return 0;
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of await readdir(path).catch(() => [] as string[])) total += await diskSize(join(path, entry));
  return total;
}

export const formatBytes = (bytes: number): string =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${Math.round(bytes / 1024)} KB`;

export interface FeedbackAddonStatus { installed: boolean; path: string; bytes: number }

export async function feedbackAddonStatus(agentDir: string): Promise<FeedbackAddonStatus> {
  const path = feedbackAddonDir(agentDir);
  const installed = vendorDifitManifest(agentDir) !== undefined;
  return { installed, path, bytes: installed ? await diskSize(path) : 0 };
}

export interface FeedbackInstallOptions {
  agentDir: string;
  signal?: AbortSignal;
  /** Each non-empty output line from npm. */
  onLine?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
}

/** Runs npm (found on PATH, no shell) into the add-on folder; rejects with npm's last lines on failure. */
export async function installFeedbackAddon(options: FeedbackInstallOptions): Promise<string> {
  const env = options.env ?? process.env;
  const npm = findNpm(env);
  if (!npm) throw new Error("npm was not found on PATH; install Node.js (which ships npm) and try again");
  if (options.signal?.aborted) throw new Error("install cancelled");
  await mkdir(feedbackAddonDir(options.agentDir), { recursive: true });
  const tail: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(npm, feedbackInstallArgs(options.agentDir), { env, shell: false, stdio: ["ignore", "pipe", "pipe"], signal: options.signal });
    const read = (data: Buffer) => {
      for (const line of data.toString().split(/\r?\n/)) {
        if (!line.trim()) continue;
        tail.push(line); if (tail.length > 20) tail.shift();
        options.onLine?.(line);
      }
    };
    child.stdout?.on("data", read); child.stderr?.on("data", read);
    child.once("error", (error) => reject(options.signal?.aborted ? new Error("install cancelled") : error));
    child.once("close", (code) => {
      if (options.signal?.aborted) reject(new Error("install cancelled"));
      else if (code === 0) resolve();
      else reject(new Error(`npm exited with ${code}${tail.length ? `:\n${tail.slice(-5).join("\n")}` : ""}`));
    });
  });
  const manifest = vendorDifitManifest(options.agentDir);
  if (!manifest) throw new Error(`npm finished but difit is not in ${feedbackAddonDir(options.agentDir)}`);
  return manifest;
}

export async function removeFeedbackAddon(agentDir: string): Promise<boolean> {
  const path = feedbackAddonDir(agentDir);
  const existed = (await lstat(path).catch(() => undefined)) !== undefined;
  await rm(path, { recursive: true, force: true });
  return existed;
}
