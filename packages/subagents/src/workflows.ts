import { randomUUID } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as pi from "@earendil-works/pi-coding-agent";
import { parseTask } from "./tool.ts";
import { NAME, type SkippedTemplate } from "./templates.ts";
import { errorText, type RunRecord, type Task, type Usage } from "./types.ts";
import { keys, object, text } from "./validation.ts";
import { measuredUsage } from "./usage.ts";

/** Workflows that ship with the package; a user or project workflow of the same name wins. */
export const BUILTIN_WORKFLOWS = fileURLToPath(new URL("../workflows", import.meta.url));
const MAX_BYTES = 65536;
/** Each prior report is clipped to this many characters in the next step's brief; the full report stays on disk. */
const HANDOFF_CHARS = 16000;

export interface Workflow { name: string; description: string; tasks: Task[]; source: string }
export interface WorkflowFolders { global: string; project?: string }

/** Markdown with YAML frontmatter: name, description and tasks (each a subagent task with an optional step). */
export function parseWorkflow(contents: string, source: string): Workflow {
  if (Buffer.byteLength(contents) > MAX_BYTES) throw new Error(`Workflow too large: ${source}`);
  let raw: unknown;
  try { raw = pi.parseFrontmatter(contents).frontmatter; }
  catch (error) { throw new Error(`Invalid YAML frontmatter: ${source}: ${errorText(error)}`, { cause: error }); }
  const data = object(raw, source);
  keys(data, ["name", "description", "tasks"], source);
  const name = text(data.name, "workflow name", 64);
  if (!NAME.test(name)) throw new Error(`Invalid workflow name: ${name}`);
  if (path.basename(source, ".md") !== name) throw new Error(`Workflow name must match filename: ${source}`);
  if (!Array.isArray(data.tasks) || data.tasks.length < 1 || data.tasks.length > 16) throw new Error(`Workflow '${name}' needs 1–16 tasks`);
  const tasks = data.tasks.map(task => parseTask(task, true));
  steps(tasks);
  return { name, description: text(data.description, "description", 512), tasks, source };
}

export function workflowFolders(agentDir: string, cwd: string, trusted: boolean): WorkflowFolders {
  return { global: path.join(agentDir, "subagent-workflows"), ...(trusted ? { project: path.join(cwd, ".pi", "subagent-workflows") } : {}) };
}

/** Built-in, then global, then trusted project workflows; later folders win by name. */
export async function loadWorkflows(agentDir: string, cwd: string, trusted: boolean) {
  const folders = workflowFolders(agentDir, cwd, trusted);
  const workflows = new Map<string, Workflow>();
  const skipped: SkippedTemplate[] = [];
  for (const root of [BUILTIN_WORKFLOWS, folders.global, ...(folders.project ? [folders.project] : [])]) {
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") skipped.push({ source: root, error: errorText(error).slice(0, 512) });
      continue;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const source = path.join(root, entry.name);
      try {
        if ((await stat(source)).size > MAX_BYTES) throw new Error(`Workflow too large: ${source}`);
        const workflow = parseWorkflow(await readFile(source, "utf8"), source);
        workflows.set(workflow.name, workflow);
      } catch (error) {
        skipped.push({ source, error: errorText(error).slice(0, 512) });
        workflows.delete(entry.name.slice(0, -3)); // A broken override never falls back to another file.
      }
    }
  }
  return { workflows, skipped, folders };
}

/** Groups tasks into ordered steps. A task without `step` runs after the one before it. */
export function steps(tasks: Task[]): Task[][] {
  const groups = new Map<number, Task[]>();
  let previous = 0;
  for (const task of tasks) {
    const step = task.step ?? previous + 1;
    previous = step;
    const { step: _step, ...rest } = task;
    groups.set(step, [...groups.get(step) ?? [], rest]);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => a - b).map(([, group]) => group);
  if (ordered.some(group => group.length > 4)) throw new Error("A chain step runs at most 4 tasks in parallel");
  return ordered;
}

/** Fills {input} and {previous}; a later step without {previous} gets the prior reports appended. */
export function fill(task: string, input: string | undefined, previous: string | undefined): string {
  let result = task.replaceAll("{input}", input ?? "");
  if (previous === undefined) return result.replaceAll("{previous}", "");
  if (result.includes("{previous}")) result = result.replaceAll("{previous}", previous);
  else result = `${result}\n\n## Previous step\n\n${previous}`;
  return result.slice(0, 32768);
}

export interface ChainRecord {
  id: string; name: string; state: "running" | "completed" | "failed" | "cancelled" | "interrupted";
  step: number; steps: number; runs: string[]; reportPaths?: string[]; error?: string;
  startedAt: string; endedAt?: string; usage?: Usage;
}
export interface ChainDeps {
  /** Prepares and launches one step; its runs are collected here, not announced. */
  launch(tasks: Task[], group: string, signal: AbortSignal): Promise<string[]>;
  settled(id: string): Promise<RunRecord>;
  stop(id: string): Promise<void>;
  read(file: string): Promise<string>;
  changed(): void;
  /** The chain settled; called once. */
  finished(chain: ChainRecord): void;
}

/** Runs steps in order, each step's tasks in parallel, handing each step's reports to the next. */
export class Chain {
  readonly record: ChainRecord;
  readonly done: Promise<ChainRecord>;
  /** Settles once the first step launched, or rejects with why it could not; that failure sends no wake-up. */
  readonly started: Promise<void>;
  private begin!: (error?: unknown) => void;
  /** A wait collects this chain's result; no wake-up of its own. */
  quiet = false;
  private readonly controller = new AbortController();
  private live: string[] = [];
  private readonly plan: Task[][];
  private readonly input?: string;
  private readonly deps: ChainDeps;
  constructor(name: string, tasks: Task[], deps: ChainDeps, input?: string) {
    this.plan = steps(tasks);
    this.deps = deps;
    this.input = input;
    this.record = { id: randomUUID(), name, state: "running", step: 0, steps: this.plan.length, runs: [], startedAt: new Date().toISOString() };
    this.started = new Promise<void>((resolve, reject) => { this.begin = error => error === undefined ? resolve() : reject(error); });
    this.started.catch(() => {});
    this.done = Promise.resolve().then(() => this.execute());
  }
  snapshot(): ChainRecord { return structuredClone(this.record); }
  async stop(reason = "Stopped by agent", state: ChainRecord["state"] = "cancelled", stopRuns = true): Promise<void> {
    if (this.record.state !== "running") return;
    this.record.state = state;
    this.record.error = reason;
    this.controller.abort(new Error(reason));
    if (stopRuns) await Promise.allSettled(this.live.map(id => this.deps.stop(id)));
  }
  private async execute(): Promise<ChainRecord> {
    let previous: string | undefined;
    try {
      for (const [index, group] of this.plan.entries()) {
        this.controller.signal.throwIfAborted();
        this.record.step = index + 1;
        const tasks = group.map(task => ({ ...task, task: fill(task.task, this.input, previous) }));
        this.live = await this.deps.launch(tasks, this.record.id, this.controller.signal);
        this.record.runs.push(...this.live);
        this.begin();
        this.deps.changed();
        const results = await Promise.all(this.live.map(id => this.deps.settled(id)));
        this.live = [];
        this.add(results);
        const failed = results.find(result => result.state !== "completed");
        if (failed) throw new Error(`Step ${index + 1}: ${failed.agent} ${failed.state}${failed.error ? `: ${failed.error}` : ""} (run ${failed.id})`);
        this.record.reportPaths = results.map(result => result.reportPath!).filter(Boolean);
        previous = (await Promise.all(results.map(async result => {
          const report = await this.deps.read(result.reportPath!).catch(error => `[report unreadable: ${errorText(error)}]`);
          const clipped = report.length > HANDOFF_CHARS ? `${report.slice(0, HANDOFF_CHARS)}\n[clipped; full report: ${result.reportPath}]` : report;
          return `### ${result.agent}\n\n${clipped.trim()}`;
        }))).join("\n\n");
      }
      this.record.state = "completed";
    } catch (error) {
      if (this.record.state === "running") {
        this.record.state = "failed";
        this.record.error = errorText(error).slice(0, 2000);
      }
      if (this.live.length && this.record.state !== "interrupted") await Promise.allSettled(this.live.map(id => this.deps.stop(id)));
    }
    this.record.endedAt = new Date().toISOString();
    this.deps.changed();
    const launched = this.record.runs.length > 0;
    this.begin(launched ? undefined : new Error(this.record.error ?? "The chain did not start"));
    if (launched) try { this.deps.finished(this.snapshot()); } catch { /* Delivery never changes the chain's outcome. */ }
    return this.snapshot();
  }
  private add(results: RunRecord[]): void {
    for (const result of results) {
      const usage = measuredUsage(result.usage);
      if (!usage) continue;
      const total = this.record.usage ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
      for (const key of ["input", "output", "cacheRead", "cacheWrite", "cost"] as const) total[key] += usage[key];
    }
  }
}
