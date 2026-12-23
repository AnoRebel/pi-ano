import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface MigrationPlan {
  next: Record<string, unknown>;
  removed: string[];
  added: string[];
  kept: string[];
  warnings: string[];
}

export interface MigrationOptions {
  root: string;
  settings: Record<string, unknown>;
  /** Permissions still owns ask_user_question, so installing ask would conflict. */
  skipAsk?: boolean;
}

/** Packages whose capability is now owned by pi-ano. */
export const REPLACED_SOURCES = [
  "npm:pi-atelier",
  "npm:pi-web-access",
  "npm:pi-ask-user",
  "npm:@juicesharp/rpiv-ask-user-question",
  "npm:pi-subagents",
];

/** What users of npm:pi-subagents lose when migrate swaps it for @anorebel/pi-ano-subagents. */
export const SUBAGENTS_WARNING =
  "npm:pi-subagents is replaced by @anorebel/pi-ano-subagents (built-in agents incl. researcher and evidence-auditor, chains, " +
  "saved workflows with acceptance gates, /council, missions, detached runs that outlive Pi, schedules, forked-context children, " +
  "worktree isolation, nesting, a run guard, a fleet view, workflow scripts, prompt shortcuts, LSP checks of edit runs and subagents:rpc:v1). Not carried over: " +
  "external CLI runners. " +
  "Roles become templates in ~/.pi/agent/subagent-templates/. Keep pi-subagents by re-adding it after migrate (pi-ano-subagents then stays inactive), or run pi-ano revert.";

/**
 * Workspace packages that declare a Pi extension entry, in load order: automode first, so its
 * permission gate sees each tool call before ui's tool cards do (as before the 0.18 merge).
 */
export const PIANO_PACKAGES = ["automode", "search", "ui", "misc", "subagents"];

/**
 * Packages folded into another one in 0.18, and where they went. Their settings entries are
 * replaced by the package they moved into; their config files are unchanged.
 */
export const RETIRED_PACKAGES: Readonly<Record<string, string>> = {
  settings: "ui",
  panels: "ui",
  clipboard: "ui",
  "prompt-stash": "ui",
  "diff-review": "ui",
  ask: "automode",
  pringled: "misc",
  memory: "misc",
};

/** Installed by `pi-ano install` but not added by `migrate`. None since memory moved into misc (off until enabled). */
export const OPTIONAL_PACKAGES: string[] = [];

/** The ask_user_question extension inside automode, excluded by a settings filter when skipped. */
export const ASK_EXTENSION = "dist/ask/index.js";

/** Every workspace dir an earlier migration may have pointed at, including the meta package. */
const KNOWN_DIRS = [...PIANO_PACKAGES, ...Object.keys(RETIRED_PACKAGES), ...OPTIONAL_PACKAGES, "pi-ano", "shared"];

/** Recognises pi-ano entries from any clone (including the paths being added) or from npm. */
export const isPianoSource = (source: string): boolean =>
  source.startsWith("npm:@anorebel/pi-ano") || KNOWN_DIRS.some((dir) => source.replace(/\/+$/, "").endsWith(`/packages/${dir}`));

/** An optional package (from npm or any clone): migrate leaves it where it is. */
const isOptionalSource = (source: string): boolean =>
  OPTIONAL_PACKAGES.some((dir) => stripVersion(source) === `npm:@anorebel/pi-ano-${dir}` || source.replace(/\/+$/, "").endsWith(`/packages/${dir}`));

export const stripVersion = (source: string): string => source.replace(/^npm:(@?[^@]+)@[^@]+$/, "npm:$1");

export const sourceOf = (entry: unknown): string | undefined => {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).source === "string") {
    return (entry as Record<string, unknown>).source as string;
  }
  return undefined;
};

/** Computes the next settings file; never writes. */
export function planMigration(options: MigrationOptions): MigrationPlan {
  const packages = Array.isArray(options.settings.packages) ? (options.settings.packages as unknown[]) : [];
  const removed: string[] = [];
  const kept: string[] = [];
  const added = PIANO_PACKAGES.map((name) => join(options.root, "packages", name));

  const keptPackages = packages.filter((entry) => {
    const source = sourceOf(entry);
    const base = source ? stripVersion(source) : undefined;
    if (base && REPLACED_SOURCES.includes(base)) {
      removed.push(source!);
      return false;
    }
    if (source && isOptionalSource(source)) {
      kept.push(source);
      return true;
    }
    if (source && isPianoSource(source)) {
      // An entry for the path being added again is not a removal, so a rerun reports nothing.
      if (!added.includes(source.replace(/\/+$/, ""))) removed.push(source);
      return false;
    }
    if (source) kept.push(source);
    return true;
  });

  const next = {
    ...options.settings,
    packages: [
      ...keptPackages,
      // Skipping ask keeps automode and filters out only its ask_user_question extension.
      ...added.map((source) => (options.skipAsk && source.endsWith("/packages/automode") ? { source, extensions: [`-${ASK_EXTENSION}`] } : { source })),
    ],
  };

  return {
    next,
    removed,
    added,
    kept,
    warnings: [
      "Only the automode and search configs are converted; set up the rest per docs/migration.md.",
      ...(removed.some((source) => stripVersion(source) === "npm:pi-subagents") ? [SUBAGENTS_WARNING] : []),
    ],
  };
}

export const isMigrationApplied = (settings: Record<string, unknown>): boolean => {
  const packages = Array.isArray(settings.packages) ? settings.packages : [];
  return PIANO_PACKAGES.every((name) =>
    packages.some((entry) => String(sourceOf(entry) ?? "").endsWith(`/packages/${name}`)),
  );
};

/** Packages that gave the model `ask_user_question`. */
export const LEGACY_ASK_SOURCES = ["npm:@juicesharp/rpiv-ask-user-question"];

/**
 * True when the user already relied on `ask_user_question`: rpiv-ask-user-question was installed
 * or the old permissions extension (which registers it) is present. Check before it is parked.
 */
export function hadLegacyAskTool(agentDir: string, settings: Record<string, unknown>): boolean {
  const packages = Array.isArray(settings.packages) ? (settings.packages as unknown[]) : [];
  return (
    existsSync(join(agentDir, "extensions", "permissions")) ||
    packages.some((entry) => {
      const source = sourceOf(entry);
      return !!source && LEGACY_ASK_SOURCES.includes(stripVersion(source));
    })
  );
}

/**
 * Sets `legacyTool: true` in `pi-ano/ask.json` so ask keeps registering `ask_user_question`.
 * Other keys are kept and a value the user already set is never changed. Returns whether it wrote.
 */
export function enableLegacyAskTool(agentDir: string): boolean {
  const path = join(agentDir, "pi-ano", "ask.json");
  let config: Record<string, unknown> = {};
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
      config = parsed as Record<string, unknown>;
    } catch {
      return false; // a broken file is the user's to fix; ask reports it at startup
    }
  }
  if (config.legacyTool !== undefined) return false;
  mkdirSync(join(agentDir, "pi-ano"), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ ...config, legacyTool: true }, null, 2)}\n`);
  renameSync(temp, path);
  return true;
}
