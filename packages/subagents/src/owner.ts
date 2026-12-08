import path from "node:path";
import { randomUUID } from "node:crypto";
import { Mailbox, type Mail } from "./mail.ts";
import { readFile } from "node:fs/promises";
import type { ModelRegistry } from "@earendil-works/pi-coding-agent";
import { ProviderBridge } from "./models.ts";
import { RunManager } from "./runs.ts";
import { prepareNative, type Delegate } from "./session.ts";
import { loadTemplates, projectTrusted, resolveRole } from "./templates.ts";
import { TOOL_NAMES } from "./config.ts";
import { capabilityCeiling } from "./compat.ts";
import { parseTask } from "./tool.ts";
import { Chain, type ChainRecord } from "./workflows.ts";
import { canonicalDirectory, workspaceRoot } from "./workspace.ts";
import { planWorktree } from "./worktree.ts";
import type { ArtifactStore } from "./artifacts.ts";
import { errorText, type Config, type PreparedTask, type Profile, type RunRecord, type Task, type Thinking } from "./types.ts";

/** Bumped when the shape of `Owner` changes; a reloaded runtime adopts only its own version. */
export const PROTOCOL = 1;
const PARKED = Symbol.for("@anorebel/pi-ano-subagents/parked");
/** Owners whose Pi runtime reloaded while sub-agents were still working; the next runtime adopts them. */
export function parked(): Map<string, Owner> {
  const global = globalThis as typeof globalThis & { [PARKED]?: Map<string, Owner> };
  return global[PARKED] ??= new Map();
}

/** The parts of the owning runtime sub-agents still need after a reload replaces it. */
export interface Link {
  registry?: ModelRegistry;
  agentModel?: string;
  thinking: Thinking;
  scoped: string[];
  extensions: string[];
  bridge?: Promise<ProviderBridge>;
}
export type Wake = { kind: "run"; record: RunRecord; event: "question" | "finished"; finished: RunRecord[] } | { kind: "chain"; chain: ChainRecord } | { kind: "mail"; mail: Mail };
/** Bound by the live extension runtime; absent while parked. */
export interface Hooks {
  changed(): void;
  recorded(record: RunRecord): void;
  admissions(count: number): void;
  deliver(wake: Wake): void;
  runtimeAgents: ReadonlyMap<string, Profile>;
}
const HANDOFF_CHARS = 16000;

/**
 * One owning session's sub-agents: the run manager, chains and what preparation needs. It outlives a
 * /reload (parked on globalThis, then adopted), so nothing here may hold a Pi context or API object.
 */
export class Owner {
  readonly protocol = PROTOCOL;
  readonly manager: RunManager;
  readonly chains = new Map<string, Chain>();
  readonly mail: Mailbox;
  readonly link: Link;
  readonly owner: string;
  readonly config: Config;
  private readonly agentDir: string;
  private hooks?: Hooks;
  private queued: Wake[] = [];
  private readonly parents = new WeakMap<PreparedTask, { id?: string }>();
  constructor(options: { owner: string; config: Config; store: ArtifactStore; admitted: number; link: Link; agentDir: string; unsafeCleanup(record: RunRecord): void; assertLaunchable(): void }) {
    this.owner = options.owner; this.config = options.config; this.link = options.link; this.agentDir = options.agentDir;
    this.manager = new RunManager({
      owner: options.owner, config: options.config, store: options.store, admitted: options.admitted,
      changed: () => { this.mail.flush(); this.hooks?.changed(); },
      recorded: record => this.hooks?.recorded(record),
      recordAdmissions: count => this.hooks?.admissions(count),
      notify: async (record, event, finished) => this.deliver({ kind: "run", record, event, finished }),
      replan: record => this.replan(record),
      team: id => ({ send: (to, text) => this.mail.send(id, to, text), board: (key, text) => this.mail.board(id, key, text) }),
      unsafeCleanup: options.unsafeCleanup, assertLaunchable: options.assertLaunchable,
    });
    this.mail = new Mailbox({
      runs: () => this.manager.list(),
      toRun: (id, text) => this.manager.steer(id, text),
      toAgent: mail => this.deliver({ kind: "mail", mail }),
      trip: (id, reason) => this.manager.guard(id, reason),
    });
  }
  /** A live runtime takes over: its hooks, then anything that happened while parked. */
  attach(hooks: Hooks): void {
    this.hooks = hooks;
    hooks.admissions(this.manager.admittedTotal);
    for (const run of this.manager.list()) hooks.recorded(run);
    for (const wake of this.queued.splice(0)) hooks.deliver(wake);
  }
  detach(): void { this.hooks = undefined; }
  get live(): boolean { return this.manager.live().length > 0 || [...this.chains.values()].some(chain => chain.record.state === "running"); }
  private deliver(wake: Wake): void {
    if (!this.hooks) { this.queued.push(wake); return; }
    try { this.hooks.deliver(wake); }
    catch { this.queued.push(wake); } // The runtime went away mid-send: the next one delivers it.
  }

  /** Resolves templates, profiles, limits, worktrees and models for each task. Nothing launches here. */
  async prepare(tasks: Task[], base: string, signal?: AbortSignal, nested?: { depth: number; parent: RunRecord }): Promise<PreparedTask[]> {
    const bridge = await (this.link.bridge ??= ProviderBridge.create(() => {
      if (!this.link.registry) throw new Error("The owning model registry is not available");
      return this.link.registry;
    }).catch(error => { this.link.bridge = undefined; throw error; }));
    const depth = nested?.depth ?? 1;
    const ceiling = capabilityCeiling(this.owner);
    const targets = new Map<string, Promise<{ workspace: string; templates: Map<string, Profile>; broken: Map<string, string>; unreadable?: string }>>();
    return Promise.all(tasks.map(async task => {
      const cwd = await canonicalDirectory(path.resolve(base, task.cwd ?? "."));
      let target = targets.get(cwd);
      if (!target) {
        target = Promise.all([workspaceRoot(cwd, signal), loadTemplates(this.agentDir, cwd, projectTrusted(this.agentDir, cwd), { builtin: true, runtime: this.hooks?.runtimeAgents })])
          .then(([workspace, { templates, broken, unreadable }]) => ({ workspace, templates, broken, unreadable }));
        targets.set(cwd, target);
      }
      const { workspace, templates, broken, unreadable } = await target;
      let profile = resolveRole(task, templates, broken, unreadable, this.config.agents);
      if (nested?.parent.mode === "inspect" && profile.mode === "edit") throw new Error("An inspect sub-agent can start only inspect sub-agents");
      if (ceiling?.allowedAgents && !ceiling.allowedAgents.includes(task.template ?? "")) {
        throw new Error(`Agent '${task.template ?? "inline role"}' is outside the capability ceiling set by ${ceiling.sources.join(", ")}`);
      }
      if (ceiling?.allowedTools) profile = { ...profile, tools: (profile.tools ?? TOOL_NAMES).filter(tool => ceiling.allowedTools!.includes(tool)) };
      const model = task.model ?? profile.model ?? this.link.agentModel;
      if (model?.includes("/")) bridge.ensure(model.slice(0, model.indexOf("/")));
      let worktree, runCwd = cwd, runWorkspace = workspace;
      if (task.worktree) {
        if (profile.mode !== "edit") throw new Error("worktree applies only to edit tasks");
        worktree = await planWorktree(path.join(this.agentDir, "pi-ano", "subagents"), workspace, signal);
        runCwd = path.join(worktree.path, path.relative(workspace, cwd));
        runWorkspace = worktree.path;
      }
      const parent: { id?: string } = {};
      const plan = prepareNative({
        agentDir: this.agentDir, runtime: bridge.runtime, checkAuth: bridge.checkAuth, task, profile,
        cwd: runCwd, workspace: runWorkspace, settingsCwd: cwd, agentModel: this.link.agentModel, agentThinking: this.link.thinking,
        scopedModels: () => this.link.scoped, extensions: this.link.extensions,
        ...(depth < this.config.maxDepth ? { delegate: this.delegate(parent, depth) } : {}),
        ...(worktree ? { worktree } : {}),
      });
      this.parents.set(plan, parent);
      return plan;
    }));
  }

  async launch(plans: PreparedTask[], signal?: AbortSignal, meta: Parameters<RunManager["launch"]>[2] = {}): Promise<string[]> {
    const ids = await this.manager.launch(plans, signal, { group: randomUUID(), ...meta });
    ids.forEach((id, index) => { const parent = this.parents.get(plans[index]!); if (parent) parent.id = id; });
    return ids;
  }

  /** Prepares and launches in one step. */
  async start(tasks: Task[], base: string, signal?: AbortSignal, meta: Parameters<RunManager["launch"]>[2] = {}): Promise<string[]> {
    return this.launch(await this.prepare(tasks, base, signal), signal, meta);
  }

  /** A restored (interrupted) run is prepared again from its saved request to resume its transcript. */
  private async replan(record: RunRecord): Promise<PreparedTask> {
    if (!record.spec) throw new Error("This run has no saved request to resume from");
    const parent = record.parent ? this.manager.has(record.parent) ? this.manager.status(record.parent) : undefined : undefined;
    const [plan] = await this.prepare([{ ...record.spec, cwd: undefined, worktree: undefined }], record.cwd, undefined,
      parent ? { depth: record.depth ?? 2, parent } : undefined);
    return { ...plan!, ...(record.worktree ? { worktree: record.worktree } : {}) };
  }

  /** The nested `subagent` tool: blocking, quiet runs one level deeper; their reports come back as text. */
  private delegate(parent: { id?: string }, depth: number): Delegate {
    return async (raw, signal) => {
      if (!parent.id) throw new Error("The parent run is not admitted yet");
      const record = this.manager.status(parent.id);
      const tasks = raw.map(task => parseTask(task));
      const ids = await this.start(tasks, record.cwd, signal, { depth: depth + 1, parent: record.id, group: randomUUID(), quiet: true, nested: true });
      const stop = () => { for (const id of ids) void this.manager.stop(id, "Parent stopped").catch(() => {}); };
      signal?.addEventListener("abort", stop, { once: true });
      try {
        const settled = await Promise.all(ids.map(id => this.manager.settledRecord(id)));
        return (await Promise.all(settled.map(run => this.report(run)))).join("\n\n");
      } finally { signal?.removeEventListener("abort", stop); }
    };
  }

  /** A run's report for another agent to read: clipped, with its state and where the full text is. */
  async report(run: RunRecord): Promise<string> {
    const head = `### ${run.agent} · ${run.state} · run ${run.id}`;
    if (!run.reportPath) return `${head}\n${run.error ?? run.watchdog ?? "No report."}`;
    const text = await readFile(run.reportPath, "utf8").catch(error => `[report unreadable: ${errorText(error)}]`);
    return `${head}\n${text.length > HANDOFF_CHARS ? `${text.slice(0, HANDOFF_CHARS)}\n[clipped; full report: ${run.reportPath}]` : text.trim()}`;
  }

  /** Starts a chain; its steps are collected here and it wakes the agent once, when it settles. */
  chain(name: string, tasks: Task[], base: string, input?: string, quiet = false): Chain {
    for (const [id, old] of this.chains) if (old.record.state !== "running" && this.chains.size >= 16) this.chains.delete(id);
    const chain: Chain = new Chain(name, tasks, {
      launch: (step, group, signal) => this.start(step, base, signal, { group, quiet: true }),
      settled: id => this.manager.settledRecord(id),
      stop: id => this.manager.stop(id, "Chain stopped"),
      read: file => readFile(file, "utf8"),
      changed: () => { this.mail.flush(); this.hooks?.changed(); },
      finished: record => { if (!chain.quiet) this.deliver({ kind: "chain", chain: record }); },
    }, input);
    chain.quiet = quiet;
    this.chains.set(chain.record.id, chain);
    return chain;
  }

  /**
   * Blocks until the listed runs and chains settle, one asks a question, or the timeout passes.
   * Waited runs send no separate wake-up; ones still live afterwards get theirs back.
   */
  async wait(ids: string[], timeoutMs: number, signal?: AbortSignal): Promise<{ runs: RunRecord[]; chains: ChainRecord[]; timedOut: boolean; question: boolean }> {
    const chains = ids.filter(id => this.chains.has(id)).map(id => this.chains.get(id)!);
    const runIds = ids.filter(id => !this.chains.has(id));
    for (const id of runIds) this.manager.status(id); // Unknown IDs fail before anything is claimed.
    const claimed = runIds.filter(id => this.manager.claim(id, true));
    const quietChains = chains.filter(chain => chain.record.state === "running" && !chain.quiet);
    for (const chain of quietChains) chain.quiet = true;
    const asking = () => [...runIds, ...chains.flatMap(chain => chain.record.runs)].some(id => this.manager.has(id) && this.manager.status(id).state === "waiting_for_agent");
    let timer: ReturnType<typeof setTimeout> | undefined, poll: ReturnType<typeof setInterval> | undefined;
    let timedOut = false, question = false;
    try {
      await Promise.race([
        Promise.all([...runIds.map(id => this.manager.settledRecord(id)), ...chains.map(chain => chain.done)]),
        new Promise<void>(resolve => { timer = setTimeout(() => { timedOut = true; resolve(); }, timeoutMs); }),
        new Promise<void>(resolve => { poll = setInterval(() => { if (asking()) { question = true; resolve(); } }, 250); }),
        ...(signal ? [new Promise<never>((_resolve, reject) => {
          if (signal.aborted) reject(signal.reason);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        })] : []),
      ]);
    } finally {
      clearTimeout(timer); clearInterval(poll);
      for (const id of claimed) this.manager.claim(id, false);
      for (const chain of quietChains) if (chain.record.state === "running") chain.quiet = false;
    }
    return { runs: runIds.map(id => this.manager.status(id)), chains: chains.map(chain => chain.snapshot()), timedOut: timedOut && !question, question };
  }

  /** Pi is exiting or leaving this session: chains stop where they are and live runs end interrupted. */
  async shutdown(interrupt: boolean): Promise<void> {
    await Promise.allSettled([...this.chains.values()].map(chain => chain.stop("Pi stopped", interrupt ? "interrupted" : "cancelled", !interrupt)));
    await this.manager.shutdown(interrupt);
  }
}

export function liveIds(owner: Owner): string[] {
  return [...owner.manager.live().map(run => run.id), ...[...owner.chains.values()].filter(chain => chain.record.state === "running").map(chain => chain.record.id)];
}
