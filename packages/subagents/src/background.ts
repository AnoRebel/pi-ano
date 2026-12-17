/**
 * The Pi side of detached runs for one project: what its runners are doing (for the fleet, status
 * and wait), requests to them, and wake-ups when their runs finish, ask or message, even if the
 * session that started them is gone. Each wake-up is claimed once, so one session delivers it.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  atomicWrite, claim, control, listRunners, readJson, readRunner, runnerChains, runnerRuns, runnersRoot, startRunner, piCommand,
  type Control, type Job, type Runner,
} from "./detached.ts";
import type { Mail } from "./mail.ts";
import type { Wake } from "./owner.ts";
import { isLive, type Config, type RunRecord } from "./types.ts";
import type { ChainRecord } from "./workflows.ts";

export interface BackgroundHost { agentDir: string; project: string; config(): Config; deliver(wake: Wake): void; changed(): void }

export class Background {
  private readonly host: BackgroundHost;
  private timer?: ReturnType<typeof setInterval>;
  private seen = "";
  constructor(host: BackgroundHost) { this.host = host; }

  runners(): Runner[] { return listRunners(this.host.agentDir).filter(runner => runner.job.project === this.host.project && runner.job.kind !== "scheduler"); }
  /** Every detached run of this project, newest attempt of each. */
  runs(): RunRecord[] {
    const runs = new Map<string, RunRecord>();
    const owners = new Map<string, string>();
    for (const runner of this.runners()) {
      const merges = readJson<Record<string, "applied" | "discarded">>(path.join(runner.dir, "merges.json")) ?? {};
      for (const run of runnerRuns(runner)) {
        runs.set(run.id, merges[run.id] && run.worktree ? { ...run, worktree: { ...run.worktree, merged: merges[run.id]! } } : run);
        owners.set(run.id, runner.id);
      }
    }
    // A run left behind when its chain resumed in another runner is history, not something to resume.
    for (const runner of this.runners()) for (const chain of runnerChains(runner)) for (const id of chain.runs) {
      const run = runs.get(id);
      if (run?.state === "interrupted" && owners.get(id) !== runner.id && run.resume?.eligible) runs.set(id, { ...run, resume: { ...run.resume, eligible: false } });
    }
    return [...runs.values()];
  }
  chains(): ChainRecord[] {
    const chains = new Map<string, ChainRecord>();
    for (const runner of this.runners()) for (const chain of runnerChains(runner)) chains.set(chain.id, chain);
    return [...chains.values()];
  }
  /** The runner that last held this run or chain. */
  find(id: string): { runner: Runner; run?: RunRecord; chain?: ChainRecord } | undefined {
    for (const runner of this.runners().reverse()) {
      const run = runnerRuns(runner).find(item => item.id === id || (id.length >= 8 && item.id.startsWith(id)));
      if (run) return { runner, run };
      const chain = runnerChains(runner).find(item => item.id === id || (id.length >= 8 && item.id.startsWith(id)));
      if (chain) return { runner, chain };
    }
    return undefined;
  }
  has(id: string): boolean { return Boolean(this.find(id)); }
  /** The runs one detached runner reported (by runner ID), or undefined before it reported any. */
  runsOf(runnerId: string): RunRecord[] | undefined {
    if (!/^[a-f0-9-]{36}$/.test(runnerId)) return undefined;
    const runner = readRunner(path.join(runnersRoot(this.host.agentDir), runnerId));
    const runs = runner?.status ? runnerRuns(runner) : [];
    return runs.length ? runs : undefined;
  }
  /** True while a poll timer watches live runners. */
  get watching(): boolean { return Boolean(this.timer); }

  launch(job: Job): string {
    const dir = startRunner(this.host.agentDir, job, piCommand(this.host.config()));
    this.watch();
    return dir;
  }
  async send(id: string, request: Omit<Control, "id">): Promise<void> {
    const found = this.find(id);
    if (!found) throw new Error("Unknown detached run");
    await control(found.runner, { ...request, id: found.run?.id ?? found.chain!.id });
  }
  /** A settled worktree run's merge is recorded next to the runner's evidence. */
  markMerged(id: string, merged: "applied" | "discarded"): void {
    const found = this.find(id);
    if (!found?.run) throw new Error("Unknown detached run");
    const file = path.join(found.runner.dir, "merges.json");
    atomicWrite(file, { ...readJson<Record<string, string>>(file) ?? {}, [found.run.id]: merged });
  }

  /** Blocks until the detached runs and chains settle, one asks a question, or the timeout passes. */
  async wait(ids: string[], timeoutMs: number, signal?: AbortSignal): Promise<{ runs: RunRecord[]; chains: ChainRecord[]; timedOut: boolean; question: boolean }> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      signal?.throwIfAborted();
      const found = ids.map(id => this.find(id));
      if (found.some(item => !item)) throw new Error("Unknown detached run");
      const runs = found.flatMap(item => item!.run ? [item!.run] : []);
      const chains = found.flatMap(item => item!.chain ? [item!.chain] : []);
      const question = runs.some(run => run.state === "waiting_for_agent");
      const settled = runs.every(run => !isLive(run.state)) && chains.every(chain => chain.state !== "running");
      if (settled || question || Date.now() >= deadline) {
        // What a wait collected does not wake the agent again.
        for (const item of found) if (item && (item.run ? !isLive(item.run.state) : item.chain?.state !== "running")) claim(item.runner.dir, `final-${item.run?.id ?? item.chain!.id}`);
        return { runs, chains, timedOut: !settled && !question, question };
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }

  /** Polls while this project has detached work whose results are not delivered. */
  watch(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.poll(), 2000);
    (this.timer as { unref?: () => void }).unref?.();
    this.poll();
  }
  close(): void { clearInterval(this.timer); this.timer = undefined; }

  /** Delivers what happened since the last look: questions, messages, and finished runs and chains. */
  poll(): void {
    let open = false;
    const snapshot: string[] = [];
    for (const runner of this.runners()) {
      const runs = runnerRuns(runner), chains = runnerChains(runner);
      snapshot.push(`${runner.id}:${runner.status?.heartbeatAt}:${runs.map(run => run.state).join()}`);
      for (const run of runs) {
        if (run.state === "waiting_for_agent" && run.question && claim(runner.dir, `q-${run.question.id}`)) {
          this.host.deliver({ kind: "run", record: run, event: "question", finished: [] });
        }
      }
      for (const mail of this.outbox(runner)) this.host.deliver({ kind: "mail", mail });
      const inChains = new Set(chains.flatMap(chain => chain.runs));
      const loose = runs.filter(run => !inChains.has(run.id) && !run.parent);
      // Runs launched together wake the agent once, when the last of them settles (as in-process batches do).
      if (loose.length && loose.every(run => !isLive(run.state))) {
        const batch = loose.filter(run => claim(runner.dir, `final-${run.id}`));
        if (batch.length) this.host.deliver({ kind: "run", record: batch.at(-1)!, event: "finished", finished: batch });
      }
      for (const chain of chains) if (chain.state !== "running" && claim(runner.dir, `final-${chain.id}`)) this.host.deliver({ kind: "chain", chain });
      if (!runner.alive && runs.every(run => !isLive(run.state) || run.state === "interrupted")) claim(runner.dir, "final");
      if (runner.alive) open = true;
    }
    const key = snapshot.join("|");
    if (key !== this.seen) { this.seen = key; this.host.changed(); }
    if (!open && this.timer) this.close();
  }
  private outbox(runner: Runner): Mail[] {
    const folder = path.join(runner.dir, "outbox");
    let names: string[];
    try { names = readdirSync(folder).filter(name => name.endsWith(".json")).sort(); } catch { return []; }
    return names.filter(name => claim(runner.dir, `mail-${name}`)).flatMap(name => {
      try { return [JSON.parse(readFileSync(path.join(folder, name), "utf8")) as Mail]; } catch { return []; }
    });
  }
}
