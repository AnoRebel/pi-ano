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

export interface Workflow { name: string; description: string; tasks: Task[]; source: string; gate?: Gate }
export interface WorkflowFolders { global: string; project?: string }

/** Markdown with YAML frontmatter: name, description and tasks (each a subagent task with an optional step). */
export function parseWorkflow(contents: string, source: string): Workflow {
  if (Buffer.byteLength(contents) > MAX_BYTES) throw new Error(`Workflow too large: ${source}`);
  let raw: unknown;
  try { raw = pi.parseFrontmatter(contents).frontmatter; }
  catch (error) { throw new Error(`Invalid YAML frontmatter: ${source}: ${errorText(error)}`, { cause: error }); }
  const data = object(raw, source);
  keys(data, ["name", "description", "tasks", "gate"], source);
  const name = text(data.name, "workflow name", 64);
  if (!NAME.test(name)) throw new Error(`Invalid workflow name: ${name}`);
  if (path.basename(source, ".md") !== name) throw new Error(`Workflow name must match filename: ${source}`);
  if (!Array.isArray(data.tasks) || data.tasks.length < 1 || data.tasks.length > 16) throw new Error(`Workflow '${name}' needs 1–16 tasks`);
  const tasks = data.tasks.map(task => parseTask(task, true));
  steps(tasks);
  return { name, description: text(data.description, "description", 512), tasks, source, ...(data.gate === undefined ? {} : { gate: parseGate(data.gate, `${name}.gate`) }) };
}

/** `gate: { template: reviewer, loops: 1 }`: the reviewing agent and how many reruns a failed review gets (0–3). */
export function parseGate(value: unknown, label: string): Gate {
  const gate = object(value, label);
  keys(gate, ["template", "loops"], label);
  const template = text(gate.template ?? "reviewer", `${label}.template`, 64);
  if (!NAME.test(template)) throw new Error(`${label}.template must be an agent name`);
  const loops = gate.loops ?? 1;
  if (!Number.isSafeInteger(loops) || (loops as number) < 0 || (loops as number) > 3) throw new Error(`${label}.loops must be 0–3`);
  return { template, loops: loops as number };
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
  /** The acceptance gate's last verdict. */
  verdict?: Verdict;
  /** The mission this chain drives. */
  mission?: string;
  /** Runs in this detached runner. */
  runner?: string;
}
export type Verdict = "pass" | "fail" | "unclear";
/** An agent that reviews the gated step and ends with `VERDICT: PASS` or `VERDICT: FAIL`; a fail reruns the step with its review, up to `loops` times. */
export interface Gate { template: string; loops: number }
/** One step: its tasks run in parallel. A plan step's report becomes the next steps; a gated step is reviewed after it. */
export interface Step { tasks: Task[]; kind?: "plan" | "gate"; gated?: boolean; filled?: boolean }
/** Everything needed to continue a chain in another process or after Pi restarts. */
export interface ChainState {
  version: 1;
  record: ChainRecord;
  plan: Step[];
  input?: string;
  base: string;
  /** Runs launched for each step, by position in the step. */
  stepRuns: string[][];
  /** Where each run's metadata is, so another runtime can adopt it. */
  metadata: Record<string, string>;
  previous?: string;
  /** Steps finished so far. */
  done?: number;
  gate?: Gate & { used: number };
  goal?: string;
  quiet?: boolean;
}
export interface ChainDeps {
  /** Prepares and launches one step; its runs are collected here, not announced. */
  launch(tasks: Task[], group: string, signal: AbortSignal): Promise<string[]>;
  settled(id: string): Promise<RunRecord>;
  stop(id: string): Promise<void>;
  read(file: string): Promise<string>;
  changed(): void;
  /** The chain settled; called once per execution. */
  finished(chain: ChainRecord): void;
  /** Persists the state after every step (for resume). */
  save?(state: ChainState): void;
  /** Resume support: a run of an interrupted step, if this runtime knows it, and continuing it from its transcript. */
  status?(id: string): RunRecord | undefined;
  resume?(id: string): Promise<void>;
}

export const MAX_PLAN = 12;
export const VERDICT = "End your reply with one line: `VERDICT: PASS` if the work meets the goal and its checks, or `VERDICT: FAIL` and what must change.";
export function verdict(report: string): Verdict {
  const all = [...report.matchAll(/VERDICT:\s*\**\s*(PASS|FAIL)\b/gi)];
  const last = all.at(-1)?.[1]?.toUpperCase();
  return last === "PASS" ? "pass" : last === "FAIL" ? "fail" : "unclear";
}
const gateBrief = (goal: string | undefined) =>
  `Acceptance review${goal ? ` against the goal: ${goal}` : ""}. Check the work reported below: read the changed files, rerun its checks where you can, and look for gaps. Errors under \`## LSP diagnostics\` fail it unless the work explains them. ${VERDICT}\n\n{previous}`;

/** A planner's report: the last ```json block holding [{ task, template?, mode? }]. */
export function parsePlan(report: string): Task[] {
  const blocks = [...report.matchAll(/```json\s*([\s\S]*?)```/g)];
  const raw = blocks.at(-1)?.[1] ?? report.slice(report.indexOf("["), report.lastIndexOf("]") + 1);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("The plan has no JSON list of steps"); }
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PLAN) throw new Error(`The plan must list 1–${MAX_PLAN} steps`);
  return value.map((item, index) => {
    const step = object(item, `plan[${index}]`);
    return parseTask({ ...(step.mode === undefined && step.template === undefined ? { template: "worker" } : {}), ...step });
  });
}

/** Runs steps in order, each step's tasks in parallel, handing each step's reports to the next. */
export class Chain {
  readonly record: ChainRecord;
  done: Promise<ChainRecord>;
  /** Settles once the first step launched, or rejects with why it could not; that failure sends no wake-up. */
  readonly started: Promise<void>;
  private begin!: (error?: unknown) => void;
  /** A wait collects this chain's result; no wake-up of its own. */
  quiet = false;
  private controller = new AbortController();
  private live: string[] = [];
  private readonly state: ChainState;
  private readonly deps: ChainDeps;
  /** Pause after the current step (missions). */
  private pausing = false;
  constructor(name: string, tasks: Task[] | Step[], deps: ChainDeps, input?: string,
    options: { gate?: Gate; base?: string; goal?: string; mission?: string; runner?: string; state?: ChainState; id?: string } = {}) {
    this.deps = deps;
    if (options.state) {
      this.state = structuredClone(options.state);
      this.record = this.state.record;
      if (this.record.state === "running") { this.record.state = "interrupted"; this.record.error ??= "Pi stopped while this chain was running"; }
      this.quiet = Boolean(this.state.quiet);
    } else {
      const plan: Step[] = isSteps(tasks) ? tasks : steps(tasks).map(group => ({ tasks: group }));
      if (options.gate && plan.length && !plan.some(step => step.kind === "plan")) plan.at(-1)!.gated = true;
      this.record = { id: options.id ?? randomUUID(), name, state: "running", step: 0, steps: plan.length, runs: [], startedAt: new Date().toISOString(),
        ...(options.mission ? { mission: options.mission } : {}) };
      this.state = { version: 1, record: this.record, plan, base: options.base ?? "", stepRuns: [], metadata: {},
        ...(input !== undefined ? { input } : {}), ...(options.gate ? { gate: { ...options.gate, used: 0 } } : {}), ...(options.goal ? { goal: options.goal } : {}) };
    }
    if (options.runner) this.record.runner = options.runner; else delete this.record.runner;
    this.started = new Promise<void>((resolve, reject) => { this.begin = error => error === undefined ? resolve() : reject(error); });
    this.started.catch(() => {});
    this.done = options.state ? Promise.resolve(this.snapshot()) : Promise.resolve().then(() => this.execute(false));
  }
  snapshot(): ChainRecord { return structuredClone(this.record); }
  /** The persisted form (for resume after a restart or in a detached runner). */
  saved(): ChainState { return structuredClone({ ...this.state, quiet: this.quiet }); }
  get resumable(): boolean { return this.record.state !== "running" && this.record.state !== "completed"; }
  async stop(reason = "Stopped by agent", state: ChainRecord["state"] = "cancelled", stopRuns = true): Promise<void> {
    if (this.record.state !== "running") return;
    this.record.state = state;
    this.record.error = reason;
    this.controller.abort(new Error(reason));
    if (stopRuns) await Promise.allSettled(this.live.map(id => this.deps.stop(id)));
  }
  /** Stops after the running step finishes; resume continues with the next one. */
  pause(): void { if (this.record.state === "running") this.pausing = true; }
  /** Continues an interrupted, paused or failed chain from its current step; settled runs of that step are kept. */
  resume(): Promise<ChainRecord> {
    if (!this.resumable) throw new Error(`This chain is ${this.record.state}; only an interrupted, paused, failed or stopped chain can resume`);
    this.record.state = "running";
    delete this.record.error; delete this.record.endedAt;
    this.controller = new AbortController();
    this.pausing = false;
    // A plan or review that failed is asked again; a rejected review gets one more retry.
    const current = this.state.plan[this.state.done ?? 0];
    if (current?.kind) {
      delete this.state.stepRuns[this.state.done ?? 0];
      if (current.kind === "gate" && this.state.gate && this.state.gate.used >= this.state.gate.loops) this.state.gate.loops++;
    }
    this.done = Promise.resolve().then(() => this.execute(true));
    return this.done;
  }
  private save(): void { try { this.deps.save?.(this.saved()); } catch { /* Persistence is for resume; it never changes the outcome. */ } }
  private async execute(resuming: boolean): Promise<ChainRecord> {
    const plan = this.state.plan;
    // A paused chain stopped after a finished step: continue with the next one.
    let index = resuming ? this.state.done ?? 0 : 0;
    try {
      for (; index < plan.length; index++) {
        this.controller.signal.throwIfAborted();
        const step = plan[index]!;
        this.record.step = index + 1;
        this.record.steps = plan.length;
        if (!step.filled) {
          step.tasks = step.tasks.map(task => ({ ...task, task: fill(task.task, this.state.input, this.state.previous) }));
          step.filled = true;
        }
        const results = resuming && this.state.stepRuns[index] ? await this.recover(index, step) : await this.launch(index, step);
        resuming = false;
        this.add(results);
        const failed = results.find(result => result.state !== "completed");
        if (failed) throw new Error(`Step ${index + 1}: ${failed.agent} ${failed.state}${failed.error ? `: ${failed.error}` : ""} (run ${failed.id})`);
        this.record.reportPaths = results.map(result => result.reportPath!).filter(Boolean);
        const reports = await Promise.all(results.map(async result => {
          const report = await this.deps.read(result.reportPath!).catch(error => `[report unreadable: ${errorText(error)}]`);
          return { agent: result.agent, path: result.reportPath!, report };
        }));
        const handoff = reports.map(({ agent, path: file, report }) =>
          `### ${agent}\n\n${(report.length > HANDOFF_CHARS ? `${report.slice(0, HANDOFF_CHARS)}\n[clipped; full report: ${file}]` : report).trim()}`).join("\n\n");
        this.expand(index, step, reports[0]?.report ?? "", handoff);
        this.state.done = index + 1;
        this.record.steps = plan.length;
        this.save();
        if (this.pausing && index + 1 < plan.length) { this.record.state = "interrupted"; this.record.error = "Paused"; break; }
      }
      if (this.record.state === "running") this.record.state = "completed";
    } catch (error) {
      if (this.record.state === "running") {
        this.record.state = "failed";
        this.record.error = errorText(error).slice(0, 2000);
      }
      if (this.live.length && this.record.state !== "interrupted") await Promise.allSettled(this.live.map(id => this.deps.stop(id)));
    }
    this.record.endedAt = new Date().toISOString();
    this.save();
    this.deps.changed();
    const launched = this.record.runs.length > 0;
    this.begin(launched ? undefined : new Error(this.record.error ?? "The chain did not start"));
    if (launched) try { this.deps.finished(this.snapshot()); } catch { /* Delivery never changes the chain's outcome. */ }
    return this.snapshot();
  }
  private async launch(index: number, step: Step): Promise<RunRecord[]> {
    this.live = await this.deps.launch(step.tasks, this.record.id, this.controller.signal);
    this.state.stepRuns[index] = [...this.live];
    this.record.runs.push(...this.live);
    this.begin();
    this.deps.changed();
    this.save();
    const results = await Promise.all(this.live.map(id => this.deps.settled(id)));
    for (const result of results) this.state.metadata[result.id] = result.metadataPath;
    this.live = [];
    return results;
  }
  /** An interrupted step: keep completed runs, continue resumable ones, launch the rest again. */
  private async recover(index: number, step: Step): Promise<RunRecord[]> {
    const ids = this.state.stepRuns[index]!;
    const results = await Promise.all(step.tasks.map(async (task, position) => {
      const id = ids[position];
      const known = id ? this.deps.status?.(id) : undefined;
      if (known?.state === "completed" && known.reportPath) return known;
      if (known?.resume?.eligible && this.deps.resume) {
        this.live.push(known.id);
        await this.deps.resume(known.id);
        return this.deps.settled(known.id);
      }
      const [fresh] = await this.deps.launch([task], this.record.id, this.controller.signal);
      ids[position] = fresh!;
      this.record.runs.push(fresh!);
      this.live.push(fresh!);
      this.save();
      return this.deps.settled(fresh!);
    }));
    this.begin();
    for (const result of results) this.state.metadata[result.id] = result.metadataPath;
    this.live = [];
    return results;
  }
  /** After a step: a plan becomes steps, a gated step gets its review, a failed review reruns the step with it. */
  private expand(index: number, step: Step, first: string, handoff: string): void {
    const plan = this.state.plan, gate = this.state.gate;
    if (step.kind === "plan") {
      const tasks = parsePlan(first);
      plan.splice(index + 1, 0, ...tasks.map(task => ({ tasks: [task], ...(gate ? { gated: true } : {}) })));
    } else if (step.kind === "gate") {
      const result = verdict(first);
      this.record.verdict = result;
      if (result !== "pass") {
        const work = plan.slice(0, index).reverse().find(item => item.gated);
        if (!gate || !work || gate.used >= gate.loops) {
          throw new Error(`Acceptance gate: ${result === "fail" ? "the reviewer did not accept the work" : "the review gave no verdict"}${gate?.loops ? ` after ${gate.loops} retr${gate.loops === 1 ? "y" : "ies"}` : ""}`);
        }
        gate.used++;
        plan.splice(index + 1, 0, {
          tasks: work.tasks.map(task => ({ ...task, task: `${task.task}\n\n## Review of your last attempt\n\nThe reviewer did not accept it. Fix what it found, rerun the checks, then report.\n\n${first.slice(0, HANDOFF_CHARS)}`.slice(0, 32768) })),
          gated: true, filled: true,
        });
        return; // The retry keeps the work step's own handoff.
      }
    } else if (step.gated && gate) {
      plan.splice(index + 1, 0, { tasks: [{ template: gate.template, task: gateBrief(this.state.goal) }], kind: "gate" });
    }
    this.state.previous = handoff;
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
function isSteps(value: Task[] | Step[]): value is Step[] { return value.length > 0 && Array.isArray((value[0] as Step).tasks); }
