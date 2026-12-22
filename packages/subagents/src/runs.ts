// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ArtifactStore } from "./artifacts.ts";
import { MAX_RESUMES } from "./config.ts";
import { errorText, INTERRUPTED_PROMPT, isLive, PREVIEW_LINES, RESUME_PROMPT, STOPPED_PROMPT, type FailureKind, type ResumeFrom, type ResumeState, type SubAgent, type Config, type PreparedTask, type Question, type RunRecord, type TeamPort } from "./types.ts";
import { overlaps } from "./workspace.ts";
import { writeAttestation } from "./attest.ts";
import { text } from "./validation.ts";

function resumeState(attempts: number, eligible: boolean, kind?: FailureKind): ResumeState {
  return { eligible, attempts, maxAttempts: MAX_RESUMES, ...(kind ? { kind } : {}) };
}

interface WorkspaceClaim extends Pick<RunRecord, "mode" | "cwd" | "workspace"> { label: string }
const runClaim = ({ mode, cwd, workspace, id }: RunRecord): WorkspaceClaim => ({ mode, cwd, workspace, label: `run ${JSON.stringify(id)}` });
function describeClaim(claim: WorkspaceClaim): string {
  return `${claim.label} (${claim.mode}, cwd=${JSON.stringify(claim.cwd)}, workspace=${JSON.stringify(claim.workspace)})`;
}

interface PendingQuestion {
  question: Question;
  resolve(message: string): void;
  reject(error: Error): void;
}
interface Batch {
  pending: Set<Run>;
  finished: RunRecord[];
}
interface Run {
  batch: Batch;
  record: RunRecord;
  plan: PreparedTask;
  preview: string[];
  controller: AbortController;
  resuming?: AbortController;
  subAgent?: SubAgent;
  question?: PendingQuestion;
  submittedQuestionId?: string;
  work: Promise<void>;
  writes: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  stopping?: Promise<void>;
  aborting?: Promise<void>;
  notified: boolean;
  cleaned: boolean;
  pendingWrites: Set<AbortController>;
  finishing?: Promise<void>;
  /** A chain, a parent sub-agent or a wait collects this result; no wake-up of its own. */
  quiet?: boolean;
  /** Extra instruction appended to the resume prompt. */
  resumeMessage?: string;
  /** Restored from disk after Pi restarted; prepared again on resume. */
  restored?: boolean;
  guard?: Guard;
}
/** Run-guard state for one attempt. */
interface Guard { turns: number; last?: string; repeats: number; warned: boolean; active: number; seen: number; timer?: ReturnType<typeof setInterval> }
/** `side`: a /btw side question the person started; it takes no concurrency slot or workspace claim of the agent's. */
export interface LaunchMeta { depth?: number; parent?: string; group?: string; quiet?: boolean; nested?: boolean; side?: boolean }
export interface ManagerOptions {
  owner: string;
  config: Config;
  store: ArtifactStore;
  admitted?: number;
  recordAdmissions?(total: number): void;
  changed?(): void;
  notify?(record: RunRecord, kind: "question" | "finished", finished: RunRecord[]): Promise<void>;
  /** Every launch and settlement, for the session's record of runs. */
  recorded?(record: RunRecord): void;
  /** Prepares a restored run again from its saved request, for resume after a restart. */
  replan?(record: RunRecord): Promise<PreparedTask>;
  unsafeCleanup?(record: RunRecord): void;
  /** The mailbox port a run's session gets for messages and the board. */
  team?(id: string): TeamPort | undefined;
  assertLaunchable?(): void;
  cleanupMs?: number;
  validationMs?: number;
  /** Set in a detached runner: stamped on every record. */
  runner?: string;
}

/** Owns only this live agent. Files are evidence, never a source of launch authority. */
export class RunManager {
  private readonly runs = new Map<string, Run>();
  private admission: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly lifetime = new AbortController();
  private blocked?: string;
  private admitted: number;
  private readonly options: ManagerOptions;
  /** Set by shutdown(true): runs stopped by it end interrupted (resumable), not cancelled. */
  private interrupting = false;
  constructor(options: ManagerOptions) { this.options = options; this.admitted = options.admitted ?? 0; }
  /** Launches admitted so far, the session budget counter. */
  get admittedTotal(): number { return this.admitted; }
  /**
   * A wait collects this run: no separate wake-up while claimed. Claiming fails for a settled or
   * already collected run; releasing a settled run is a no-op, so its result is never announced twice.
   */
  claim(id: string, quiet: boolean): boolean {
    const run = this.owned(id);
    if (quiet && (run.quiet || !isLive(run.record.state))) return false;
    if (!quiet && !isLive(run.record.state)) return false;
    run.quiet = quiet;
    return true;
  }
  get closedForLaunch(): boolean { return this.closed; }

  list(): RunRecord[] { return [...this.runs.values()].map(run => this.snapshot(run)); }
  live(): RunRecord[] { return [...this.runs.values()].filter(run => isLive(run.record.state)).map(run => this.snapshot(run)); }
  status(id: string): RunRecord { return this.snapshot(this.owned(id)); }
  has(id: string): boolean { return this.runs.has(id); }
  preview(id: string): string[] { return this.owned(id).preview.slice(); }
  /** Nested runs do not take the agent's own concurrency slots (their parent already holds one). */
  get activeCount(): number { return this.liveRecords().filter(record => (record.depth ?? 1) <= 1 && !record.side).length; }

  /** Serialize allocation and admission across concurrent model tool calls. */
  private async serialized<T>(work: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.admission;
    this.admission = new Promise(resolve => { release = resolve; });
    await previous;
    try { return await work(); } finally { release(); }
  }

  async launch(plans: PreparedTask[], signal?: AbortSignal, meta: LaunchMeta = {}): Promise<string[]> {
    return this.serialized(async () => {
      signal?.throwIfAborted();
      this.assertLaunchable();
      if (plans.length < 1 || plans.length > 4) throw new Error("A batch needs 1–4 tasks");
      if (!meta.nested && !meta.side && this.activeCount + plans.length > this.options.config.maxConcurrent) throw new Error("Concurrent sub-agent limit reached; wait for existing results");
      if (this.admitted + plans.length > this.options.config.maxRuns) throw new Error("Session launch budget exhausted");
      // A side question is the person's own conversation, like the agent's: it neither claims nor waits for a workspace.
      const admitted = this.liveRecords().filter(record => !record.side).map(runClaim);
      for (const [index, plan] of plans.entries()) {
        if (meta.side) break;
        const claim: WorkspaceClaim = { mode: plan.mode, cwd: plan.cwd, workspace: plan.workspace, label: `tasks[${index}]` };
        await this.assertWorkspaceFree(claim, admitted);
        admitted.push(claim);
      }
      const validations = await Promise.allSettled(plans.map(plan => this.validate(plan, signal)));
      for (const [index, result] of validations.entries()) {
        if (result.status === "rejected") throw new Error(`tasks[${index}]: ${errorText(result.reason)}`);
      }
      const staged: Run[] = [];
      const batch: Batch = { pending: new Set(), finished: [] };
      try {
        for (const plan of plans) {
          const id = randomUUID();
          const record: RunRecord = {
            id, owner: this.options.owner, agent: plan.agent, mode: plan.mode, task: plan.task,
            cwd: plan.cwd, workspace: plan.workspace, model: plan.model, thinking: plan.thinking, state: "starting",
            startedAt: new Date().toISOString(), elapsedMs: 0, pid: process.pid,
            metadataPath: path.join(this.options.store.directory(id), "run.json"),
            ...(plan.spec ? { spec: plan.spec } : {}), depth: meta.depth ?? 1,
            ...(meta.parent ? { parent: meta.parent } : {}), ...(meta.group ? { group: meta.group } : {}),
            ...(plan.worktree ? { worktree: { ...plan.worktree } } : {}),
            ...(plan.forked ? { forked: plan.forked } : {}), ...(this.options.runner ? { runner: this.options.runner } : {}),
            ...(meta.side ? { side: true as const } : {}),
          };
          const run: Run = { batch, record, plan, preview: [], controller: new AbortController(), work: Promise.resolve(), writes: Promise.resolve(), notified: false, cleaned: false, pendingWrites: new Set(), quiet: meta.quiet };
          staged.push(run);
          await this.io(signal => this.options.store.create(record, signal));
        }
        signal?.throwIfAborted();
        if (this.closed) throw new Error("Agent shut down during admission");
        this.assertLaunchable(); // Cleanup can become uncertain during allocation I/O.
        this.options.recordAdmissions?.(this.admitted + plans.length);
      } catch (error) {
        await Promise.allSettled(staged.map(async run => {
          run.record.state = "failed";
          run.record.error = `Admission failed; sub-agent was not started: ${errorText(error)}`;
          run.record.endedAt = new Date().toISOString();
          await this.persist(run);
        }));
        throw error;
      }
      this.admitted += plans.length;
      for (const run of staged) {
        this.runs.set(run.record.id, run);
        batch.pending.add(run);
      }
      for (const run of staged) {
        this.arm(run);
        run.work = this.execute(run);
        this.record(run);
      }
      this.changed();
      return staged.map(run => run.record.id);
    });
  }

  /** Deadline plus the run guard (turns, tokens, cost, idle time, repeated tool calls). */
  private arm(run: Run): void {
    clearTimeout(run.timer);
    if (run.guard?.timer) clearInterval(run.guard.timer);
    const limits = { ...this.options.config.watchdog, ...run.plan.limits };
    const timeout = run.plan.limits?.timeoutMs ?? this.options.config.timeoutMs;
    run.timer = setTimeout(() => { void this.stop(run.record.id, `Run deadline exceeded (${Math.round(timeout / 1000)}s)`).catch(() => {}); }, timeout);
    const guard: Guard = { turns: 0, repeats: 0, warned: false, active: 0, seen: Date.now() };
    run.guard = guard;
    guard.timer = setInterval(() => {
      if (!isLive(run.record.state)) { clearInterval(guard.timer); return; }
      // Waiting on the agent or inside a long tool call is not idleness.
      if (run.record.state === "running" && !run.record.currentTool && Date.now() - guard.seen > limits.idleMs) {
        this.trip(run, `no activity for ${Math.round(limits.idleMs / 1000)}s`);
      }
    }, Math.min(15000, limits.idleMs));
    (guard.timer as { unref?: () => void }).unref?.();
  }
  private activity(run: Run, kind: "turn" | "tool", detail?: string): void {
    const guard = run.guard;
    if (!guard || !isLive(run.record.state)) return;
    guard.seen = Date.now();
    const limits = { ...this.options.config.watchdog, ...run.plan.limits };
    if (kind === "turn") {
      run.record.turns = ++guard.turns;
      if (limits.maxTurns && guard.turns >= limits.maxTurns) this.trip(run, `turn limit ${limits.maxTurns} reached`);
      return;
    }
    run.record.toolUses = (run.record.toolUses ?? 0) + 1;
    guard.repeats = detail && detail === guard.last ? guard.repeats + 1 : 1;
    guard.last = detail;
    if (guard.repeats >= limits.loopRepeats * 2) this.trip(run, `the same tool call repeated ${guard.repeats} times`);
    else if (guard.repeats >= limits.loopRepeats && !guard.warned && run.subAgent) {
      guard.warned = true;
      void run.subAgent.steer(`Run guard: you have made the same tool call ${guard.repeats} times in a row. Change approach, or report what blocks you.`).catch(() => {});
    }
  }
  private budget(run: Run): void {
    const usage = run.record.usage;
    if (!usage || !run.guard) return;
    const limits = { ...this.options.config.watchdog, ...run.plan.limits };
    const tokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
    if (limits.maxTokens && tokens >= limits.maxTokens) this.trip(run, `token budget ${limits.maxTokens} reached (${tokens})`);
    else if (limits.maxCostUsd && usage.cost >= limits.maxCostUsd) this.trip(run, `cost budget $${limits.maxCostUsd} reached ($${usage.cost.toFixed(2)})`);
  }
  /** The run guard stops a run for a reason found outside the manager (the mailbox's message budget). */
  guard(id: string, reason: string): void { this.trip(this.owned(id), reason); }
  /** Stops a run the guard caught and leaves a report saying why, with its last output. */
  private trip(run: Run, reason: string): void {
    if (run.record.watchdog || !isLive(run.record.state) || run.record.state === "cancelling") return;
    run.record.watchdog = reason;
    const report = [`# Stopped by the run guard`, "", `Reason: ${reason}.`, "", "## Last output", "", ...run.preview].join("\n");
    void this.io(signal => this.options.store.report(run.record.id, report, signal))
      .then(file => { run.record.reportPath ??= file; }, () => {})
      .finally(() => { void this.stop(run.record.id, `Run guard: ${reason}`).catch(() => {}); });
  }

  async resume(id: string, signal?: AbortSignal, message?: string): Promise<void> {
    return this.serialized(async () => {
      const run = this.owned(id);
      run.resumeMessage = message;
      this.assertResumable(run);
      this.assertLaunchable();
      if (run.restored) {
        if (!this.options.replan) throw new Error("This runtime cannot prepare restored runs again");
        run.plan = await this.options.replan(this.snapshot(run));
        run.restored = false;
      }
      run.resumeMessage = message;
      const pending = new AbortController();
      run.resuming = pending;
      const combined = AbortSignal.any([pending.signal, this.lifetime.signal, ...(signal ? [signal] : [])]);
      try { await this.resumeAttempt(run, combined); }
      finally { run.resuming = undefined; }
    });
  }

  private async resumeAttempt(run: Run, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await run.work;
    if (run.finishing) await run.finishing.catch(() => {});
    await run.writes;
    this.assertResumable(run);
    this.assertLaunchable();
    const record = run.record;
    if (!record.side && this.activeCount + 1 > this.options.config.maxConcurrent) throw new Error("Concurrent sub-agent limit reached; wait for existing results");
    if (!record.side) await this.assertWorkspaceFree(runClaim(record), this.liveRecords().filter(other => !other.side).map(runClaim));
    await this.validate(run.plan, signal);
    signal.throwIfAborted();
    this.assertLaunchable(); // Validation can yield to shutdown/stop.
    this.assertResumable(run);
    // Only the record and the controller swap precede the persist await, so a stop()
    // interleaving during it acts on the new attempt. Everything else resets once the
    // starting snapshot is durable, which keeps the rollback to two assignments.
    const priorRecord = this.snapshot(run);
    const priorController = run.controller;
    // A follow-up to a finished run continues its conversation without using a resume.
    const followUp = record.state === "completed";
    record.resume = resumeState((record.resume?.attempts ?? 0) + (followUp ? 0 : 1), false);
    record.state = "starting";
    record.startedAt = new Date().toISOString();
    record.endedAt = undefined;
    record.currentTool = undefined;
    record.question = undefined;
    record.reportPath = undefined;
    record.error = undefined;
    record.notificationError = undefined;
    record.toolErrors = undefined;
    record.contextUsage = undefined;
    record.watchdog = undefined;
    record.attestation = undefined;
    const interrupted = priorRecord.state === "interrupted", stopped = priorRecord.state === "cancelled";
    run.controller = new AbortController();
    try { await this.persist(run); }
    catch (error) {
      Object.assign(run.record, priorRecord);
      run.controller = priorController;
      await this.persist(run).catch(() => {});
      throw error;
    }
    run.batch.finished = run.batch.finished.filter(record => record.id !== run.record.id);
    run.batch = { pending: new Set([run]), finished: [] };
    run.submittedQuestionId = undefined;
    run.preview = [];
    run.question = undefined;
    run.subAgent = undefined;
    run.notified = false;
    run.cleaned = false;
    run.stopping = undefined;
    run.aborting = undefined;
    run.finishing = undefined;
    this.arm(run);
    run.work = this.execute(run, { sessionPath: record.sessionPath!, launchHead: record.launchHead, sessionId: record.sessionId },
      followUp ? run.resumeMessage! : [interrupted ? INTERRUPTED_PROMPT : stopped ? STOPPED_PROMPT : RESUME_PROMPT, run.resumeMessage].filter(Boolean).join("\n\n"));
    this.record(run);
    this.changed();
  }

  /**
   * Records from an earlier process (Pi exited or was killed). A record that was still live is
   * marked interrupted: nothing is running it any more. Each becomes a settled, inspectable run.
   */
  restore(records: RunRecord[], adopt = false): RunRecord[] {
    const restored: RunRecord[] = [];
    for (const saved of records) {
      if (this.runs.has(saved.id) || (saved.owner !== this.options.owner && !adopt)) continue;
      const record = structuredClone(saved);
      record.owner = this.options.owner;
      if (this.options.runner) record.runner = this.options.runner; else delete record.runner;
      if (isLive(record.state) && record.state !== "cleanup_unknown") {
        record.state = "interrupted";
        record.error ??= "Pi stopped while this run was live";
        record.endedAt ??= new Date().toISOString();
        record.currentTool = undefined;
        record.question = undefined;
        record.resume = resumeState(record.resume?.attempts ?? 0, Boolean(record.sessionPath && record.spec), "interrupted");
      }
      const run: Run = { batch: { pending: new Set(), finished: [] }, record, plan: undefined as unknown as PreparedTask, preview: [],
        controller: new AbortController(), work: Promise.resolve(), writes: Promise.resolve(), notified: true, cleaned: true,
        pendingWrites: new Set(), restored: true };
      this.runs.set(record.id, run);
      if (adopt && record.metadataPath !== path.join(this.options.store.directory(record.id), "run.json")) {
        // Evidence moves to this store; the transcript stays where it was written.
        record.metadataPath = path.join(this.options.store.directory(record.id), "run.json");
        void this.io(signal => this.options.store.create(this.snapshot(run), signal)).catch(() => {});
      } else void this.persist(run).catch(() => {});
      restored.push(this.snapshot(run));
    }
    if (restored.length) this.changed();
    return restored;
  }

  /** Resolves with the run's final record once it has settled and been published. */
  async settledRecord(id: string): Promise<RunRecord> {
    const run = this.owned(id);
    await run.work;
    await run.finishing;
    return this.snapshot(run);
  }

  /** Records a worktree merge or discard on the run. */
  async markWorktree(id: string, merged: "applied" | "discarded"): Promise<void> {
    const run = this.owned(id);
    if (!run.record.worktree) throw new Error("This run has no worktree");
    run.record.worktree.merged = merged;
    await this.persist(run);
    this.record(run);
    this.changed();
  }

  private record(run: Run): void { try { this.options.recorded?.(this.snapshot(run)); } catch { /* The session record is a convenience, not run authority. */ } }

  async steer(id: string, message: string): Promise<string> {
    const run = this.owned(id);
    if (run.record.state !== "running" || !run.subAgent) throw new Error("Steer requires a running sub-agent; use reply for its pending question");
    return run.subAgent.steer(text(message, "message", 8192));
  }

  async followUp(id: string, message: string): Promise<string> {
    const run = this.owned(id);
    if (run.record.state !== "running" || !run.subAgent) throw new Error("Follow-up requires a running sub-agent; use reply for its pending question");
    return run.subAgent.followUp(text(message, "message", 8192));
  }

  async reply(id: string, requestId: string, message: string): Promise<void> {
    const run = this.owned(id);
    if (run.record.state !== "waiting_for_agent" || !run.question || run.question.question.id !== requestId) {
      throw new Error("No matching pending question belongs to this run");
    }
    const answer = text(message, "message", 8192);
    const question = run.question;
    run.question = undefined;
    run.record.question = undefined;
    run.record.state = "running";
    try { await this.persist(run); }
    catch (error) {
      question.reject(new Error(`Cannot persist agent reply: ${errorText(error)}`));
      await this.stop(id, `Cannot persist agent reply: ${errorText(error)}`);
      throw error;
    }
    if (run.controller.signal.aborted) question.reject(new Error("Run cancelled while replying"));
    else question.resolve(answer);
    this.changed();
  }

  async stop(id: string, reason = "Stopped by agent"): Promise<void> {
    const run = this.owned(id);
    run.resuming?.abort(new Error(reason));
    if (!isLive(run.record.state) || run.record.state === "cleanup_unknown") return;
    if (run.stopping) return run.stopping;
    run.record.state = "cancelling";
    run.record.error = reason;
    run.controller.abort(new Error(reason));
    this.changed();
    run.stopping = this.awaitStopped(run);
    return run.stopping;
  }

  /** With `interrupt`, stopped runs end interrupted and stay resumable from their transcripts. */
  async shutdown(interrupt = false): Promise<void> {
    this.closed = true;
    this.interrupting = interrupt;
    for (const run of this.runs.values()) {
      run.batch.finished = [];
      run.batch.pending.clear();
    }
    this.lifetime.abort(new Error("Agent session ended or reloaded"));
    // An in-flight admission checks closed again before starting any sub-agent.
    // Do not let allocation I/O hold shutdown hostage.
    await Promise.all([...this.runs.values()].map(run => this.stop(run.record.id, "Agent session ended or reloaded")));
  }

  /** Used by tests/host lifecycle barriers, not exposed as a polling tool. */
  async settled(id: string): Promise<void> { await this.owned(id).work; }

  private owned(id: string): Run {
    const run = this.runs.get(id);
    if (!run) throw new Error("Unknown run ID for this agent runtime; prefixes, foreign runs, and retained resume are unsupported");
    return run;
  }
  private snapshot(run: Run): RunRecord {
    return structuredClone({ ...run.record, elapsedMs: Math.max(0, (run.record.endedAt ? Date.parse(run.record.endedAt) : Date.now()) - Date.parse(run.record.startedAt)) });
  }
  private changed(): void { try { this.options.changed?.(); } catch { /* UI never determines execution success. */ } }
  private assertLaunchable(): void {
    if (this.closed) throw new Error("This agent runtime is closed; no new runs can start");
    if (this.blocked) throw new Error(this.blocked);
    this.options.assertLaunchable?.();
  }
  private liveRecords(): RunRecord[] {
    return [...this.runs.values()].filter(run => isLive(run.record.state)).map(run => run.record);
  }
  private async assertWorkspaceFree(candidate: WorkspaceClaim, others: readonly WorkspaceClaim[]): Promise<void> {
    for (const other of others) {
      if ((candidate.mode === "edit" || other.mode === "edit") && await overlaps(candidate.workspace, other.workspace)) {
        throw new Error(`Conflicting delegated workspaces: ${describeClaim(candidate)} overlaps ${describeClaim(other)}. `
          + "Writers need non-overlapping workspace roots; run these sequentially or use separate directories, clones, or worktrees. "
          + "Within Git, the whole worktree is reserved (not just cwd).");
      }
    }
  }
  private async validate(plan: PreparedTask, signal?: AbortSignal): Promise<void> {
    const deadline = new AbortController();
    const combined = AbortSignal.any([this.lifetime.signal, deadline.signal, ...(signal ? [signal] : [])]);
    combined.throwIfAborted();
    let abort!: () => void;
    const cancelled = new Promise<never>((_resolve, reject) => {
      abort = () => reject(combined.reason);
      combined.addEventListener("abort", abort, { once: true });
    });
    try {
      await bounded(Promise.race([Promise.resolve().then(() => {
        combined.throwIfAborted();
        return plan.validate(combined);
      }), cancelled]), this.options.validationMs ?? 30_000,
      "Model/policy validation deadline exceeded", deadline);
      combined.throwIfAborted();
    } finally { combined.removeEventListener("abort", abort); }
  }
  private assertResumable(run: Run): void {
    const record = run.record;
    const evidence = record.resume;
    // A finished run takes a follow-up message: it continues the same conversation.
    if (record.state === "completed" && run.resumeMessage && record.sessionPath && !record.worktree?.merged) return;
    const interrupted = record.state === "interrupted" && evidence?.kind === "interrupted";
    const stopped = record.state === "cancelled" && evidence?.kind === "cancelled";
    if (!interrupted && !stopped && (record.state !== "failed" || evidence?.kind !== "transient_provider") || !record.sessionPath) {
      throw new Error("Resume requires an interrupted or stopped run, or a failed transient provider run, with confirmed cleanup and a saved transcript");
    }
    if (!evidence.eligible || evidence.attempts >= evidence.maxAttempts) throw new Error("Resume allowance exhausted");
  }
  private poison(run: Run, reason: string): void {
    if (run.record.state === "cleanup_unknown") return;
    run.record.state = "cleanup_unknown";
    run.record.error = reason;
    run.record.endedAt = new Date().toISOString();
    this.blocked = `A sub-agent has unknown cleanup. Restart Pi before launching more sub-agents. Evidence: ${run.record.metadataPath}`;
    try { this.options.unsafeCleanup?.(this.snapshot(run)); } catch { /* The local fence remains authoritative. */ }
    this.changed();
  }
  private io<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    return bounded(work(controller.signal), this.options.cleanupMs ?? 5000, "Artifact I/O deadline exceeded", controller);
  }
  private persist(run: Run): Promise<void> {
    const controller = new AbortController();
    run.pendingWrites.add(controller);
    const write = run.writes.then(() => {
      // A predecessor that ignored its abort must not let this write start stale I/O.
      controller.signal.throwIfAborted();
      // Snapshot at write time; an enqueue-time snapshot can overwrite a newer terminal state.
      return this.options.store.save(this.snapshot(run), controller.signal);
    });
    run.writes = write.catch(() => {}); // Serialize actual I/O, not just its deadline wrapper.
    return bounded(write, this.options.cleanupMs ?? 5000, "Metadata write deadline exceeded", controller)
      .finally(() => { run.pendingWrites.delete(controller); });
  }

  private async execute(run: Run, resumeFrom?: ResumeFrom, resumePrompt = RESUME_PROMPT): Promise<void> {
    let failed: string | undefined;
    let failure: FailureKind | undefined;
    const attempts = resumeFrom ? run.record.resume?.attempts ?? 0 : 0;
    try {
      const subAgent = await run.plan.start({
        signal: run.controller.signal, directory: this.options.store.directory(run.record.id),
        own: subAgent => {
          if (run.subAgent && run.subAgent !== subAgent) throw new Error("Startup transferred more than one sub-agent");
          run.subAgent = subAgent;
        },
        telemetry: snapshot => {
          // Ignore late startup/queued events after cancellation or finalization.
          // Retain the last observed values; never fabricate late session evidence.
          if (run.controller.signal.aborted || run.record.endedAt || !isLive(run.record.state)) return;
          const usage = snapshot.contextUsage;
          const prior = run.record.contextUsage;
          if (run.record.pid === snapshot.pid && (!snapshot.sessionId || run.record.sessionId === snapshot.sessionId)
            && prior?.tokens === usage.tokens && prior?.contextWindow === usage.contextWindow && prior?.percent === usage.percent
            && (!snapshot.usage || (!run.record.usagePartial && JSON.stringify(run.record.usage) === JSON.stringify(snapshot.usage)))) return;
          run.record.pid = snapshot.pid;
          if (snapshot.sessionId) run.record.sessionId = snapshot.sessionId;
          run.record.contextUsage = { ...usage };
          if (snapshot.usage) { run.record.usage = { ...snapshot.usage }; delete run.record.usagePartial; this.budget(run); }
          this.changed(); // Cached UI update only; lifecycle writes persist the latest snapshot.
        },
        activity: (kind, detail) => this.activity(run, kind, detail),
        team: this.options.team?.(run.record.id),
        baseline: head => { run.record.launchHead ??= head; },
        progress: tool => { if (!run.controller.signal.aborted) { run.record.currentTool = tool; this.changed(); } },
        preview: line => {
          run.preview.push(line.slice(0, 512));
          if (run.preview.length > PREVIEW_LINES) run.preview.shift();
          this.changed();
        },
        transcript: file => { run.record.sessionPath = file; },
        ask: (message, signal) => this.ask(run, message, signal),
      }, resumeFrom);
      if (run.subAgent && run.subAgent !== subAgent) throw new Error("Startup returned a different sub-agent than it owned");
      run.subAgent = subAgent;
      run.controller.signal.throwIfAborted();
      run.record.state = "running";
      await this.persist(run);
      this.changed();
      run.controller.signal.throwIfAborted();
      const result = await run.subAgent.prompt(resumeFrom ? resumePrompt : undefined);
      run.record.toolErrors = result.toolErrors;
      run.controller.signal.throwIfAborted();
      run.record.reportPath = await this.io(signal => this.options.store.report(run.record.id, result.report, signal));
    } catch (error) {
      failure = run.subAgent?.failure?.();
      failed = errorText(error);
      run.record.error ??= failed;
    }
    // SDK abort must finish tools; collect evidence before dispose invalidates it.
    let unclean: string | undefined;
    try { await (run.aborting ??= run.subAgent?.abort() ?? Promise.resolve()); } catch (error) { unclean = errorText(error); }
    try {
      const evidence = run.subAgent?.evidence?.();
      if (evidence) {
        if (evidence.usage) { run.record.usage = { ...evidence.usage }; delete run.record.usagePartial; }
        else if (run.record.usage) run.record.usagePartial = true;
        run.record.toolErrors = evidence.toolErrors;
      }
    } catch (error) {
      if (run.record.usage) run.record.usagePartial = true;
      failed ??= `Cannot collect sub-agent evidence: ${errorText(error)}`;
      run.record.error ??= failed;
    }
    const resumable = run.subAgent?.resumable?.() !== false;
    try { await run.subAgent?.dispose(); } catch (error) { unclean = errorText(error); }
    run.cleaned = !unclean;
    if (run.cleaned) run.subAgent = undefined; // Do not retain SDK transcripts through settled wrappers.
    if (unclean) this.poison(run, `Cleanup not confirmed: ${unclean}`);
    if (run.guard?.timer) clearInterval(run.guard.timer);
    const interrupted = this.interrupting && run.controller.signal.aborted && !run.record.watchdog;
    if (interrupted) {
      // Pi is exiting or the session is closing: the transcript is intact, so this run can continue later.
      run.record.resume = resumeState(attempts, Boolean(resumable && run.cleaned && run.record.sessionPath && attempts < MAX_RESUMES), "interrupted");
    } else if (run.controller.signal.aborted && isLive(run.record.state)) {
      // Stopped by the person, the deadline or the run guard: the transcript is intact, so it can continue with its context.
      run.record.resume = resumeState(attempts, Boolean(resumable && run.cleaned && run.record.sessionPath && attempts < MAX_RESUMES), "cancelled");
    } else if (failed || failure) {
      run.record.resume = resumeState(
        attempts,
        Boolean(failure === "transient_provider" && resumable && run.cleaned && run.record.sessionPath && !run.controller.signal.aborted && attempts < MAX_RESUMES),
        failure,
      );
    } else if (resumeFrom) {
      run.record.resume = resumeState(attempts, false);
    }
    // A stop deadline may have published failure or uncertainty already. Never promote it later.
    if (run.record.state === "cleanup_unknown" || !isLive(run.record.state)) {
      clearTimeout(run.timer);
      if (run.finishing) await this.persist(run).catch(() => {}); // Late evidence, never late success.
      this.changed(); // Publish late accounting without a new state or finish notice.
      await this.finish(run);
      return;
    }
    run.record.state = interrupted ? "interrupted" : run.controller.signal.aborted ? "cancelled"
      : failed ? "failed" : "completed";
    run.record.endedAt = new Date().toISOString();
    run.record.currentTool = undefined;
    run.record.question = undefined;
    run.question?.reject(new Error("Sub-agent settled"));
    run.question = undefined;
    clearTimeout(run.timer);
    await this.finish(run);
  }

  private async awaitStopped(run: Run): Promise<void> {
    // Abort as soon as the sub-agent exists. A start() that completes late must check
    // its signal; execute() also aborts/disposes it before ever prompting.
    const abort = Promise.resolve().then(() => run.aborting ??= run.subAgent?.abort() ?? Promise.resolve());
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([abort, run.work]),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Cleanup deadline exceeded")), this.options.cleanupMs ?? 5000); }),
      ]);
    } catch (error) {
      const reason = `${run.record.error ?? "Stop requested"}; ${errorText(error)}`;
      if (!isLive(run.record.state)) {
        // execute() already published a terminal state; do not rewrite it.
      } else if (run.cleaned) {
        run.record.state = "failed";
        run.record.error = `${reason}; result publication was not confirmed`;
        run.record.endedAt = new Date().toISOString();
      } else this.poison(run, `${reason}. Restart Pi before launching more work.`);
      clearTimeout(run.timer);
      for (const write of run.pendingWrites) write.abort(new Error(reason));
      this.changed();
      // Returning control is bounded even when evidence storage is unresponsive.
      void this.finish(run);
    } finally { clearTimeout(timer); }
  }

  private async ask(run: Run, message: string, signal?: AbortSignal): Promise<string> {
    run.controller.signal.throwIfAborted();
    signal?.throwIfAborted();
    if (run.question) throw new Error("Only one pending agent question per sub-agent is allowed");
    const question = { id: randomUUID(), message: text(message, "question", 8192) };
    let resolve!: (message: string) => void;
    let reject!: (error: Error) => void;
    const response = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    // A cancellation can arrive while the notification is being persisted.
    void response.catch(() => {});
    run.question = { question, resolve, reject };
    run.record.question = question;
    run.record.state = "waiting_for_agent";
    const abort = () => reject(new Error("Agent wait cancelled"));
    run.controller.signal.addEventListener("abort", abort, { once: true });
    signal?.addEventListener("abort", abort, { once: true });
    try {
      await this.persist(run);
      this.changed();
    } catch (error) {
      // A lost question is infrastructure failure, not permission to improvise.
      run.record.error = `Agent request failed: ${errorText(error)}`;
      run.controller.abort(new Error(run.record.error));
      throw error;
    }
    try {
      if (run.question?.question.id === question.id && !run.controller.signal.aborted) {
        await this.notify(run, "question");
      }
    } catch (error) {
      if (run.question?.question.id !== question.id) {
        // reply() already accepted this question; do not abort an answered sub-agent over a failed notification.
        run.record.notificationError = errorText(error);
      } else {
        run.record.error = `Agent request failed: ${errorText(error)}`;
        run.controller.abort(new Error(run.record.error));
        throw error;
      }
    }
    try {
      return await response;
    } finally {
      run.controller.signal.removeEventListener("abort", abort);
      signal?.removeEventListener("abort", abort);
      if (run.question?.question.id === question.id) {
        run.question = undefined;
        run.record.question = undefined;
      }
    }
  }

  /** Publication, not isLive(), settles notification membership (including cleanup_unknown).
   * Never wait for a sibling's notification submission: each submission stays bounded.
   */
  private async notify(run: Run, kind: "question" | "finished"): Promise<void> {
    if (this.closed) return;
    const batch = run.batch;
    if (kind === "finished") {
      batch.pending.delete(run);
      // A collected result (chain step, nested run, wait) settles its batch slot without a notice.
      if (!run.quiet) batch.finished.push(this.snapshot(run));
    }
    await this.flush(run, kind);
  }

  private async flush(run: Run, kind: "question" | "finished"): Promise<void> {
    if (this.closed) return;
    const batch = run.batch;
    // waiting_for_agent precedes persistence/submission; only a submitted question parks a sibling.
    if (kind === "finished" && [...batch.pending].some(sibling =>
      !sibling.question || sibling.submittedQuestionId !== sibling.question.question.id)) return;
    const record = kind === "question" ? this.snapshot(run) : batch.finished.at(-1);
    if (!record) return;
    const finished = batch.finished.splice(0);
    const deadline = new AbortController();
    try {
      await bounded(Promise.resolve().then(() => {
        if (!this.closed) return this.options.notify?.(record, kind, finished);
      }),
        this.options.cleanupMs ?? 5000, "Notification submission deadline exceeded", deadline);
    } catch (error) {
      // A timeout is ambiguous: delivery may have succeeded. Never replay those notices.
      // Definite rejections may ride the next same-owner flush, not an automatic retry.
      const affected = [...finished, ...(kind === "question" ? [record] : [])];
      for (const notice of affected) {
        const member = this.runs.get(notice.id);
        if (!member || member.batch !== batch) continue; // A newer resumed attempt owns its own warnings.
        member.record.notificationError = errorText(error);
        void this.persist(member).catch(() => {});
      }
      if (!deadline.signal.aborted && !this.closed && batch.pending.size) {
        batch.finished.unshift(...finished.filter(notice => this.runs.get(notice.id)?.batch === batch));
      }
      this.changed();
      throw error;
    }
    if (kind === "question" && run.question?.question.id === record.question?.id) {
      run.submittedQuestionId = record.question?.id;
      // Results may have arrived while this question submission was in flight.
      void this.flush(run, "finished").catch(() => {}); // flush records delivery warnings itself.
    }
  }

  private finish(run: Run): Promise<void> {
    return run.finishing ??= this.publish(run);
  }
  private async publish(run: Run): Promise<void> {
    // The transcript is closed by now (the sub-agent was disposed), so its hash is final for this attempt.
    if (run.record.spec?.attest && !isLive(run.record.state)) {
      try { run.record.attestation = await bounded(writeAttestation(this.snapshot(run)), this.options.cleanupMs ?? 5000, "Attestation write deadline exceeded"); }
      catch (error) { run.record.attestation = { error: errorText(error).slice(0, 512) }; }
    }
    try { await this.persist(run); }
    catch (error) {
      if (run.record.state !== "cleanup_unknown") run.record.state = "failed";
      run.record.error = `${run.record.error ? run.record.error + "; " : ""}Result metadata could not be saved: ${errorText(error)}`;
      // Best effort diagnostic only; do not extend the control deadline for a retry.
      void this.persist(run).catch(() => {});
    }
    this.record(run);
    this.changed();
    if (!this.closed && !run.notified) {
      run.notified = true;
      try { await this.notify(run, "finished"); }
      catch (error) {
        run.record.notificationError = errorText(error);
        void this.persist(run).catch(() => {});
        this.changed();
      }
    }
    // Small headers remain addressable until shutdown, bounded by maxRuns.
  }
}

async function bounded<T>(operation: Promise<T>, ms: number, message: string, controller?: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new Error(message);
          controller?.abort(error);
          reject(error);
        }, ms);
      }),
    ]);
  } finally { clearTimeout(timer); }
}
