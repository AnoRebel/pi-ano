import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export class ConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ConfigError";
  }
}

const SAFE_PACKAGE = /^[a-z0-9][a-z0-9._-]*$/i;

export function agentDir(): string {
  const override = process.env.PI_CODING_AGENT_DIR?.trim();
  return override ? override : join(homedir(), ".pi", "agent");
}

export function configPath(pkg: string): string {
  if (!SAFE_PACKAGE.test(pkg) || pkg.includes("..")) {
    throw new ConfigError(`invalid config package name: ${pkg}`);
  }
  return join(agentDir(), "pi-ano", `${pkg}.json`);
}

/**
 * Reads <agent dir>/pi-ano/<pkg>.json.
 * A missing file is not an error: the parser receives undefined so it can return defaults.
 * Malformed JSON or a failed parse is an error and the file is left untouched.
 */
export function loadConfig<T>(pkg: string, parse: (raw: unknown) => T): T {
  const path = configPath(pkg);
  if (!existsSync(path)) return parse(undefined);

  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (cause) {
    throw new ConfigError(`cannot read ${pkg} config at ${path}`, { cause });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new ConfigError(`invalid JSON in ${pkg} config at ${path}`, { cause });
  }

  try {
    return parse(parsed);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new ConfigError(`invalid ${pkg} config at ${path}: ${reason}`, { cause });
  }
}

/** Copies a config file to `<path>.bak` and returns the backup path. */
export function backupFile(path: string): string {
  const backup = `${path}.bak`;
  copyFileSync(path, backup);
  return backup;
}

/** Writes atomically, after backing up an existing file. */
export function saveConfig<T>(pkg: string, value: T): void {
  const path = configPath(pkg);
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) backupFile(path);

  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}
