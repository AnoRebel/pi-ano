import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { checkRepo } from "@anorebel/pi-ano-shared";

export interface DoctorCheck {
  id: string;
  ok: boolean;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

export interface DoctorOptions {
  root: string;
  agentDir: string;
  hostVersion?: string;
}

const FLOOR = [1, 7, 0] as const;

function parseVersion(version: string): number[] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

function meetsFloor(version: string): boolean | undefined {
  const parsed = parseVersion(version);
  if (!parsed) return undefined;
  for (let index = 0; index < FLOOR.length; index += 1) {
    const part = parsed[index] ?? 0;
    if (part !== FLOOR[index]) return part > (FLOOR[index] ?? 0);
  }
  return true;
}

function readJson(path: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) as unknown };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, error: `cannot read ${path}: ${reason}` };
  }
}

const object = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

function packageSources(packages: unknown): string[] {
  if (!Array.isArray(packages)) return [];
  return packages
    .map((entry) => (typeof entry === "string" ? entry : typeof object(entry).source === "string" ? object(entry).source as string : ""))
    .filter((source) => source.length > 0);
}

function duplicates(values: string[]): string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

export function runDoctor(options: DoctorOptions): DoctorReport {
  const checks: DoctorCheck[] = [];

  const issues = checkRepo(options.root);
  checks.push({
    id: "workspace",
    ok: issues.length === 0,
    detail: !existsSync(join(options.root, "packages"))
      ? "not a checkout (installed from npm): workspace packaging check skipped"
      : issues.length > 0
        ? issues.map((issue) => `${issue.pkg}: ${issue.issue}`).join("; ")
        : "packages are packaging-clean",
  });

  const version = options.hostVersion?.trim();
  if (!version) {
    checks.push({ id: "host-version", ok: true, detail: "host version unknown; capability probe decides fallbacks" });
  } else {
    const supported = meetsFloor(version);
    checks.push({
      id: "host-version",
      ok: supported === true,
      detail:
        supported === undefined
          ? `cannot parse host version ${version}`
          : supported
            ? `Pi ${version} meets the 1.7.0 floor`
            : `Pi ${version} is below the 1.7.0 floor`,
    });
  }

  const settingsPath = join(options.agentDir, "settings.json");
  if (!existsSync(settingsPath)) {
    checks.push({ id: "settings", ok: true, detail: "no settings.json yet" });
  } else {
    const parsed = readJson(settingsPath);
    if (!parsed.ok) {
      checks.push({ id: "settings", ok: false, detail: parsed.error });
    } else {
      const settings = object(parsed.value);
      const sources = packageSources(settings.packages);
      const powerline = object(settings.powerline);
      const statusKeys = Array.isArray(powerline.customItems)
        ? powerline.customItems.map((item) => object(item).statusKey).filter((key): key is string => typeof key === "string")
        : [];
      const problems: string[] = [];
      const duplicateSources = duplicates(sources);
      const duplicateKeys = duplicates(statusKeys);
      if (duplicateSources.length > 0) problems.push(`duplicate package sources: ${duplicateSources.join(", ")}`);
      if (duplicateKeys.length > 0) problems.push(`duplicate status keys: ${duplicateKeys.join(", ")}`);
      // Local paths only (npm:, git: and URLs are fetched by Pi); a missing one fails to load on start.
      const missing = sources.filter((source) => {
        if (!/^(\/|\.{1,2}\/|~(\/|$))/.test(source)) return false;
        const expanded = source.startsWith("~") ? join(homedir(), source.slice(1)) : source;
        return !existsSync(isAbsolute(expanded) ? expanded : resolve(dirname(settingsPath), expanded));
      });
      if (missing.length > 0) problems.push(`package paths that do not exist: ${missing.join(", ")} (pi-ano migrate replaces renamed pi-ano packages)`);
      checks.push({
        id: "settings",
        ok: problems.length === 0,
        detail: problems.length > 0 ? problems.join("; ") : `settings readable; ${sources.length} package source(s)`,
      });
    }
  }

  const configDir = join(options.agentDir, "pi-ano");
  if (!existsSync(configDir)) {
    checks.push({ id: "configs", ok: true, detail: "no pi-ano configs yet" });
  } else {
    const problems: string[] = [];
    for (const file of readdirSync(configDir).filter((name) => name.endsWith(".json"))) {
      const parsed = readJson(join(configDir, file));
      if (!parsed.ok) problems.push(parsed.error);
    }
    checks.push({ id: "configs", ok: problems.length === 0, detail: problems.length > 0 ? problems.join("; ") : "configs parse" });
  }

  return { ok: checks.every((check) => check.ok), checks };
}
