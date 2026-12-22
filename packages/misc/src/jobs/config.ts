import { existsSync, readFileSync } from "node:fs";
import { configPath, loadConfig, saveConfig, type SettingsOwner, type SettingsRow } from "@anorebel/pi-ano-shared";
import { duration, stateText, type Job } from "./store.ts";

export const SHORTCUTS = ["shift+down", "ctrl+alt+b", "off"] as const;
export const FOOTERS = ["all", "running", "off"] as const;

export interface JobsConfig {
  /** Jobs keep running after Pi quits; off: a session's jobs stop when it ends (not on /reload). */
  persist: boolean;
  logCapMb: number;
  retentionDays: number;
  footer: (typeof FOOTERS)[number];
  shortcut: (typeof SHORTCUTS)[number];
}
export const DEFAULT_JOBS: JobsConfig = { persist: true, logCapMb: 10, retentionDays: 7, footer: "all", shortcut: "shift+down" };

const LIMITS = { logCapMb: [1, 1024], retentionDays: [1, 365] } as const;

export function parseJobsConfig(raw: unknown): JobsConfig {
  if (raw === undefined) return { ...DEFAULT_JOBS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("must be an object");
  const value = raw as Record<string, unknown>;
  const config = { ...DEFAULT_JOBS };
  if (value.persist !== undefined) {
    if (typeof value.persist !== "boolean") throw new Error("persist must be true or false");
    config.persist = value.persist;
  }
  for (const key of ["logCapMb", "retentionDays"] as const) {
    if (value[key] === undefined) continue;
    const [min, max] = LIMITS[key];
    if (typeof value[key] !== "number" || !Number.isInteger(value[key]) || value[key] < min || value[key] > max) throw new Error(`${key} must be a whole number from ${min} to ${max}`);
    config[key] = value[key];
  }
  if (value.footer !== undefined) {
    if (!FOOTERS.includes(value.footer as never)) throw new Error(`footer must be one of ${FOOTERS.join(", ")}`);
    config.footer = value.footer as JobsConfig["footer"];
  }
  if (value.shortcut !== undefined) {
    if (!SHORTCUTS.includes(value.shortcut as never)) throw new Error(`shortcut must be one of ${SHORTCUTS.join(", ")}`);
    config.shortcut = value.shortcut as JobsConfig["shortcut"];
  }
  return config;
}

/** jobs.json, or the defaults and the reason when it is broken (a broken file is never overwritten). */
export function readJobsConfig(): { config: JobsConfig; error?: string } {
  try { return { config: loadConfig("jobs", parseJobsConfig) }; }
  catch (error) { return { config: { ...DEFAULT_JOBS }, error: error instanceof Error ? error.message : String(error) }; }
}

const raw = (): Record<string, unknown> => {
  const file = configPath("jobs");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown> : {};
};

export interface JobsView { jobs(): Job[]; kill(job: Job): Promise<unknown> }

/** The project's jobs (running ones can be stopped), then the settings saved to jobs.json. */
function jobRows(view: JobsView): SettingsRow[] {
  const all = view.jobs();
  const running = all.filter(job => job.state === "running");
  const finished = all.filter(job => job.state !== "running").reverse().slice(0, 8);
  return [
    { id: "background:summary", label: "This project", group: "Jobs", scope: "Owner", kind: "readonly",
      value: all.length ? `${running.length} running · ${all.length - running.length} finished` : "no jobs yet",
      help: "Background jobs the agent started here; /jobs opens the dock with their output.", changeHint: "Open /jobs for output, rerun and copy." },
    ...running.map((job): SettingsRow => ({ id: `background:job:${job.id}`, label: job.name, group: "Jobs", scope: "Owner", kind: "action", value: "stop",
      choices: [{ label: `Stop · running ${duration(job)}`, value: "stop" }], help: `${job.id} · ${job.command}` })),
    ...finished.map((job): SettingsRow => ({ id: `background:job:${job.id}`, label: job.name, group: "Jobs", scope: "Owner", kind: "readonly", value: stateText(job),
      help: `${job.id} · ${job.command}`, changeHint: "A finished job has nothing to change; /jobs reruns it." })),
  ];
}

/** Rows on the hub's Jobs tab: the project's jobs, then the settings, saved to jobs.json. */
export function createJobsSettingsOwner(changed: () => void, view?: JobsView): SettingsOwner {
  return {
    id: "background-jobs",
    title: "Background jobs",
    tabs: ["jobs"],
    confirm(id) {
      const job = view?.jobs().find(item => `background:job:${item.id}` === id);
      return job ? { title: `Stop ${job.name}?`, message: "Its whole process group is stopped; the log is kept." } : undefined;
    },
    rows: () => {
      const { config, error } = readJobsConfig();
      const jobs = view ? jobRows(view) : [];
      if (error) return [...jobs, { id: "background:broken", label: "Background job settings", group: "Background jobs", scope: "Owner", kind: "readonly", value: "unreadable",
        help: "jobs.json is invalid; the defaults apply.", changeHint: `Fix jobs.json first: ${error}` }];
      return [...jobs,
        { id: "background:persist", label: "Jobs keep running after Pi quits", group: "Background jobs", scope: "Owner", kind: "toggle", value: config.persist,
          help: "On: a job outlives Pi; the next session in this project picks it up and delivers its end. Off: a session's jobs stop when it ends (not on /reload)." },
        { id: "background:footer", label: "Footer shows", group: "Background jobs", scope: "Owner", kind: "choice", value: config.footer,
          choices: [{ label: "Running and finished", value: "all" }, { label: "Running only", value: "running" }, { label: "Nothing", value: "off" }],
          help: "The bg segment: running jobs and finished ones not seen in the dock yet. Display only." },
        { id: "background:shortcut", label: "Dock shortcut", group: "Background jobs", scope: "Owner", kind: "choice", value: config.shortcut, reload: true,
          choices: [{ label: "Shift+↓", value: "shift+down" }, { label: "Ctrl+Alt+B", value: "ctrl+alt+b" }, { label: "Off", value: "off", description: "Use /jobs" }],
          help: "Opens the jobs dock; /jobs always works." },
        { id: "background:logCapMb", label: "Log cap (MB)", group: "Background jobs", scope: "Owner", kind: "number", value: config.logCapMb, min: 1, max: 1024, integer: true,
          help: "A running job's log over this keeps its newest half. Checked while Pi runs." },
        { id: "background:retentionDays", label: "Keep finished jobs (days)", group: "Background jobs", scope: "Owner", kind: "number", value: config.retentionDays, min: 1, max: 365, integer: true,
          help: "Finished jobs older than this, and their logs, are removed when a session starts." },
      ] satisfies SettingsRow[];
    },
    async set(id, value) {
      if (id.startsWith("background:job:")) {
        const job = view?.jobs().find(item => `background:job:${item.id}` === id);
        if (!job || job.state !== "running") return "Already ended";
        await view!.kill(job);
        return `Stopped ${job.name}`;
      }
      if (readJobsConfig().error) throw new Error("jobs.json is invalid and is not overwritten; fix it first");
      const key = id.slice("background:".length);
      const next = { ...raw(), [key]: value };
      parseJobsConfig(next);
      saveConfig("jobs", next);
      changed();
      return key === "shortcut" ? "Saved to jobs.json · applies after /reload" : "Saved to jobs.json";
    },
  };
}
