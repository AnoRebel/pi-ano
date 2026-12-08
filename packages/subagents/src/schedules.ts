/**
 * Scheduled runs: saved jobs that a scheduler (a detached runner in scheduler mode) starts on an
 * interval ("30m", "6h", "1d", "2w") or a cron expression ("0 9 * * 1-5", local time), whether or
 * not Pi is open. Each fire starts its own detached runner; Pi picks the results up like any other
 * detached run. Missed fires are not replayed: the next one is planned from now.
 */
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { atomicWrite, listRunners, piCommand, readJson, startRunner, type Job } from "./detached.ts";

export interface Schedule {
  version: 1;
  id: string;
  label: string;
  project: string;
  every: string;
  paused: boolean;
  nextAt: string;
  lastAt?: string;
  lastRunner?: string;
  createdAt: string;
  job: Omit<Job, "version" | "id" | "createdAt" | "deadline" | "schedule">;
  history: { at: string; runner?: string; note?: string }[];
}

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
const FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]] as const;
export const schedulesRoot = (agentDir: string) => path.join(agentDir, "pi-ano", "subagents", "schedules");

/** "every" is an interval (5m–52w) or a five-field cron expression. */
export function parseEvery(every: string): { interval: number } | { cron: Set<number>[]; restricted: [boolean, boolean] } {
  const value = every.trim();
  const interval = /^(\d{1,4})\s*([mhdw])$/.exec(value);
  if (interval) {
    const ms = Number(interval[1]) * UNITS[interval[2]!]!;
    if (ms < 5 * 60_000 || ms > 52 * UNITS.w!) throw new Error("every must be between 5m and 52w");
    return { interval: ms };
  }
  const parts = value.split(/\s+/);
  if (parts.length !== 5) throw new Error(`every: '${every}' is neither an interval (30m, 6h, 1d, 2w) nor a cron expression (minute hour day month weekday)`);
  const cron = parts.map((part, index) => field(part, FIELDS[index]!));
  if (cron[4]!.has(7)) cron[4]!.add(0); // Sunday is 0 or 7.
  return { cron, restricted: [parts[2] !== "*", parts[4] !== "*"] };
}
function field(spec: string, [min, max]: readonly [number, number]): Set<number> {
  const values = new Set<number>();
  for (const item of spec.split(",")) {
    const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
    if (!match) throw new Error(`cron: cannot read '${item}'`);
    const start = match[1] === "*" ? min : Number(match[2]);
    const end = match[1] === "*" ? max : match[3] !== undefined ? Number(match[3]) : match[4] ? max : start;
    const step = match[4] ? Number(match[4]) : 1;
    if (start < min || end > max || start > end || step < 1) throw new Error(`cron: '${item}' is outside ${min}–${max}`);
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

/** The first fire strictly after `after`. */
export function nextFire(every: string, after: Date): Date {
  const parsed = parseEvery(every);
  if ("interval" in parsed) return new Date(after.getTime() + parsed.interval);
  const [minutes, hours, days, months, weekdays] = parsed.cron;
  const at = new Date(after.getTime());
  at.setSeconds(0, 0);
  for (let step = 0; step < 366 * 24 * 60; step++) {
    at.setMinutes(at.getMinutes() + 1);
    if (!minutes!.has(at.getMinutes()) || !hours!.has(at.getHours()) || !months!.has(at.getMonth() + 1)) continue;
    const day = days!.has(at.getDate()), weekday = weekdays!.has(at.getDay());
    // Cron's rule: with both day fields restricted, either matches.
    if (parsed.restricted[0] && parsed.restricted[1] ? day || weekday : day && weekday) return new Date(at);
  }
  throw new Error(`every: '${every}' never fires within a year`);
}

export function listSchedules(agentDir: string): Schedule[] {
  let names: string[];
  try { names = readdirSync(schedulesRoot(agentDir)); } catch { return []; }
  return names.filter(name => /^[a-f0-9-]{36}\.json$/.test(name))
    .map(name => readJson<Schedule>(path.join(schedulesRoot(agentDir), name)))
    .filter((schedule): schedule is Schedule => schedule?.version === 1)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
export function saveSchedule(agentDir: string, schedule: Schedule): void {
  atomicWrite(path.join(schedulesRoot(agentDir), `${schedule.id}.json`), schedule);
}
export function removeSchedule(agentDir: string, id: string): void {
  rmSync(path.join(schedulesRoot(agentDir), `${id}.json`), { force: true });
}
export function createSchedule(agentDir: string, input: Pick<Schedule, "label" | "project" | "every" | "job">, now = new Date()): Schedule {
  const schedule: Schedule = { version: 1, id: randomUUID(), ...input, paused: false, nextAt: nextFire(input.every, now).toISOString(), createdAt: now.toISOString(), history: [] };
  saveSchedule(agentDir, schedule);
  return schedule;
}

export const schedulerRunning = (agentDir: string) => listRunners(agentDir).some(runner => runner.job.kind === "scheduler" && runner.alive);

/** Fires one due schedule: claims the fire (so two schedulers never both start it), starts its runner, plans the next. */
export function fire(agentDir: string, schedule: Schedule, now = new Date(), start = startRunner): Schedule {
  const claims = path.join(schedulesRoot(agentDir), "fired");
  mkdirSync(claims, { recursive: true, mode: 0o700 });
  try { closeSync(openSync(path.join(claims, `${schedule.id}-${Date.parse(schedule.nextAt)}`), "wx", 0o600)); }
  catch { return schedule; } // Another scheduler fired it.
  const next: Schedule = { ...schedule, nextAt: nextFire(schedule.every, now).toISOString(), lastAt: now.toISOString() };
  const previous = schedule.lastRunner ? listRunners(agentDir).find(runner => runner.id === schedule.lastRunner) : undefined;
  let entry: Schedule["history"][number];
  if (previous?.alive) entry = { at: now.toISOString(), note: "skipped: the previous fire is still running" };
  else {
    const hours = Math.min(24, Math.max(1, Math.ceil(schedule.job.config.timeoutMs * 4 / 3_600_000)));
    const job: Job = { ...schedule.job, version: 1, id: randomUUID(), createdAt: now.toISOString(), deadline: new Date(now.getTime() + hours * 3_600_000).toISOString(), schedule: schedule.id };
    try { start(agentDir, job, piCommand(job.config)); next.lastRunner = job.id; entry = { at: now.toISOString(), runner: job.id }; }
    catch (error) { entry = { at: now.toISOString(), note: `failed to start: ${error instanceof Error ? error.message : String(error)}` }; }
  }
  next.history = [...schedule.history, entry].slice(-20);
  saveSchedule(agentDir, next);
  return next;
}

/** The scheduler's loop: fires due schedules until none is active or the signal aborts. */
export async function runScheduler(agentDir: string, signal: AbortSignal, beat: () => void, start = startRunner): Promise<void> {
  while (!signal.aborted) {
    beat();
    const active = listSchedules(agentDir).filter(schedule => !schedule.paused);
    if (!active.length) return;
    const now = new Date();
    for (const schedule of active) if (Date.parse(schedule.nextAt) <= now.getTime()) fire(agentDir, schedule, now, start);
    const soonest = Math.min(...listSchedules(agentDir).filter(schedule => !schedule.paused).map(schedule => Date.parse(schedule.nextAt)));
    const wait = Math.max(1000, Math.min(30_000, (Number.isFinite(soonest) ? soonest : Date.now() + 30_000) - Date.now()));
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, wait);
      signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }
}
