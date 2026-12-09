/**
 * Detached runs: a runner process (Pi itself, headless, loading only `runner.js`) runs a job's
 * sub-agents so they outlive the Pi session that started them. Everything goes through files under
 * `<agentDir>/pi-ano/subagents/runners/<id>/`:
 *
 * - `job.json`      what to run (written once by the launcher)
 * - `runner.json`   the runner's pid, heartbeat, state, and its runs and chains (rewritten on change)
 * - `runs/`, `chains/`  evidence, as for in-process runs
 * - `control/`      requests from Pi (stop, steer, followUp, reply, pause); `<id>.done.json` answers
 * - `outbox/`       messages sub-agents sent to the agent
 * - `delivered/`    claims: one Pi session delivers each wake-up
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ForkSeed } from "./fork.ts";
import type { Config, Profile, RunRecord, Task, Thinking } from "./types.ts";
import { isLive } from "./types.ts";
import type { ChainRecord, Gate, Step } from "./workflows.ts";

export const RUNNER_COMMAND = "pi-ano-subagents-runner";
/** The runner extension next to this module (runner.js in the package, runner.ts in a checkout). */
export const RUNNER_ENTRY = fileURLToPath(new URL(`./runner${path.extname(fileURLToPath(import.meta.url)) || ".js"}`, import.meta.url));
/** A runner that has not written its heartbeat for this long is treated as gone. */
export const STALE_MS = 90_000;
export const HEARTBEAT_MS = 5_000;
const ID = /^[a-f0-9-]{36}$/;

export interface JobLink {
  model?: string; thinking: Thinking; scoped: string[]; extensions: string[];
  search?: string; skills?: [string, string][];
}
export interface Job {
  version: 1;
  id: string;
  kind: "run" | "chain" | "resume" | "chain-resume" | "scheduler";
  /** Workspace root the job belongs to: Pi sessions in this project pick its results up. */
  project: string;
  cwd: string;
  /** The session that launched it (or the schedule's creator). */
  owner: string;
  createdAt: string;
  /** The runner stops everything (as interrupted, resumable) after this. */
  deadline: string;
  link: JobLink;
  config: Config;
  runtimeAgents?: Profile[];
  tasks?: Task[] | Step[];
  name?: string;
  input?: string;
  gate?: Gate;
  /** A workflow script's file: the runner loads and runs it (trust was checked when it was chosen). */
  script?: string;
  goal?: string;
  mission?: string;
  /** The chain's ID, chosen by the launcher so a mission can name it. */
  chainId?: string;
  /** resume: the records to continue. chain-resume: the chain's saved state. */
  records?: RunRecord[];
  chainFile?: string;
  fork?: ForkSeed;
  schedule?: string;
}
export interface RunnerStatus {
  pid: number;
  startedAt: string;
  heartbeatAt: string;
  state: "running" | "done" | "failed";
  endedAt?: string;
  error?: string;
  runs: RunRecord[];
  chains: ChainRecord[];
}
export interface Control { action: "stop" | "steer" | "followUp" | "reply" | "pause" | "stopAll"; id?: string; message?: string; requestId?: string }
export interface Runner { id: string; dir: string; job: Job; status?: RunnerStatus; alive: boolean }

export const runnersRoot = (agentDir: string) => path.join(agentDir, "pi-ano", "subagents", "runners");

export function atomicWrite(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, typeof data === "string" ? data : JSON.stringify(data), { mode: 0o600 });
  renameSync(temporary, file);
}
export function readJson<T>(file: string): T | undefined {
  try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return undefined; }
}

/** True while the process exists (EPERM: it exists, owned by someone else). */
export function pidAlive(pid: number | undefined): boolean {
  if (!pid || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}
/** On Linux, also checks the process is this runner (its command line names the job folder), so a reused pid is never signalled. */
export function isRunnerProcess(pid: number, dir: string): boolean {
  if (!pidAlive(pid)) return false;
  try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(path.basename(dir)); }
  catch { return true; } // No /proc: the fresh heartbeat with this pid is the evidence.
}

export function readRunner(dir: string): Runner | undefined {
  const job = readJson<Job>(path.join(dir, "job.json"));
  if (job?.version !== 1 || !ID.test(job.id)) return undefined;
  const status = readJson<RunnerStatus>(path.join(dir, "runner.json"));
  const fresh = status ? Date.now() - Date.parse(status.heartbeatAt) < STALE_MS : false;
  return { id: job.id, dir, job, ...(status ? { status } : {}), alive: Boolean(status && status.state === "running" && fresh && pidAlive(status.pid)) };
}
export function listRunners(agentDir: string): Runner[] {
  const root = runnersRoot(agentDir);
  let names: string[];
  try { names = readdirSync(root); } catch { return []; }
  return names.filter(name => ID.test(name)).map(name => readRunner(path.join(root, name))).filter((runner): runner is Runner => Boolean(runner))
    // creation order; runners made in the same millisecond keep a stable order instead of the filesystem's
    .sort((a, b) => Date.parse(a.job.createdAt) - Date.parse(b.job.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * A runner's runs as Pi should show them. If the runner is gone without finishing, its live runs
 * are interrupted: their transcripts are kept and they can be resumed in a new runner.
 */
export function runnerRuns(runner: Runner): RunRecord[] {
  const runs = runner.status?.runs ?? [];
  const settled = runner.status?.state !== "running";
  if (runner.alive || (settled && runs.every(run => !isLive(run.state)))) return runs;
  return runs.map(run => isLive(run.state) && run.state !== "cleanup_unknown" ? {
    ...run, state: "interrupted" as const, error: run.error ?? "The detached runner stopped while this run was live",
    currentTool: undefined, question: undefined,
    resume: { eligible: Boolean(run.sessionPath && run.spec), attempts: run.resume?.attempts ?? 0, maxAttempts: run.resume?.maxAttempts ?? 3, kind: "interrupted" as const },
  } : run);
}
export function runnerChains(runner: Runner): ChainRecord[] {
  const chains = runner.status?.chains ?? [];
  return runner.alive ? chains : chains.map(chain => chain.state === "running" ? { ...chain, state: "interrupted" as const, error: chain.error ?? "The detached runner stopped" } : chain);
}

/** One Pi session claims each wake-up; a second claim of the same key fails. */
export function claim(dir: string, key: string): boolean {
  const folder = path.join(dir, "delivered");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try { closeSync(openSync(path.join(folder, key.replace(/[^A-Za-z0-9._-]/g, "_")), "wx", 0o600)); return true; }
  catch { return false; }
}
export function claimed(dir: string, key: string): boolean {
  return existsSync(path.join(dir, "delivered", key.replace(/[^A-Za-z0-9._-]/g, "_")));
}

/**
 * How to start Pi again: the configured command, else this process's own program (and script, for a
 * Node- or Bun-hosted Pi). A compiled Pi (or Pi-Bolt) is its own program.
 */
export function piCommand(config: Pick<Config, "runner">): string[] {
  if (config.runner.command?.length) return [...config.runner.command];
  const runtime = path.basename(process.execPath).toLowerCase().replace(/\.exe$/, "");
  const script = process.argv[1];
  if (/^(node|nodejs|bun)$/.test(runtime) && script && existsSync(script) && statSync(script).isFile()) return [process.execPath, script];
  return [process.execPath];
}

/** Writes the job and starts its runner, detached from this process. Returns the runner's folder. */
export function startRunner(agentDir: string, job: Job, command: string[]): string {
  if (!existsSync(RUNNER_ENTRY)) throw new Error(`Detached runs need the package's runner (${RUNNER_ENTRY}), which is missing; reinstall @anorebel/pi-ano-subagents`);
  const dir = path.join(runnersRoot(agentDir), job.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  atomicWrite(path.join(dir, "job.json"), job);
  const log = openSync(path.join(dir, "runner.log"), "a", 0o600);
  try {
    const child = spawn(command[0]!, [...command.slice(1),
      "-p", "--no-session", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files",
      "-e", RUNNER_ENTRY, `/${RUNNER_COMMAND} ${dir}`], {
      cwd: job.cwd, detached: true, stdio: ["ignore", log, log],
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_ANO_SUBAGENTS_RUNNER: job.id },
    });
    child.on("error", error => atomicWrite(path.join(dir, "runner.json"), {
      pid: 0, startedAt: job.createdAt, heartbeatAt: new Date().toISOString(), state: "failed", endedAt: new Date().toISOString(),
      error: `Could not start the runner: ${error.message}`, runs: [], chains: [] } satisfies RunnerStatus));
    child.unref();
  } finally { closeSync(log); }
  return dir;
}

/** Sends a request to a live runner and waits briefly for its answer. */
export async function control(runner: Runner, request: Control, timeoutMs = 5000): Promise<void> {
  if (!runner.alive) throw new Error("The detached runner is not running; resume its runs to continue them");
  const id = randomUUID();
  const folder = path.join(runner.dir, "control");
  atomicWrite(path.join(folder, `${id}.json`), request);
  const answer = path.join(folder, `${id}.done.json`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = readJson<{ ok: boolean; error?: string }>(answer);
    if (result) {
      rmSync(answer, { force: true });
      if (!result.ok) throw new Error(result.error ?? "The runner refused the request");
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("The detached runner did not answer in time; the request is queued and may still apply");
}

/** Ends a runner process: SIGTERM (runs end interrupted and resumable), SIGKILL if it lingers. */
export async function terminate(runner: Runner, graceMs = 10_000): Promise<boolean> {
  const pid = runner.status?.pid;
  if (!pid || !isRunnerProcess(pid, runner.dir)) return false;
  try { process.kill(pid, "SIGTERM"); } catch { return false; }
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && pidAlive(pid)) await new Promise(resolve => setTimeout(resolve, 200));
  if (pidAlive(pid)) { try { process.kill(pid, "SIGKILL"); } catch { /* Already gone. */ } }
  return true;
}

/** Removes finished runner folders older than `ageMs` whose results were delivered. Returns how many. */
export function prune(agentDir: string, ageMs = 7 * 86_400_000): number {
  let removed = 0;
  for (const runner of listRunners(agentDir)) {
    if (runner.alive || runner.job.kind === "scheduler") continue;
    const ended = Date.parse(runner.status?.endedAt ?? runner.status?.heartbeatAt ?? runner.job.createdAt);
    if (Date.now() - ended < ageMs || !claimed(runner.dir, "final")) continue;
    if (runnerRuns(runner).some(run => run.worktree && !run.worktree.merged)) continue; // Worktrees still to merge.
    rmSync(runner.dir, { recursive: true, force: true });
    removed++;
  }
  return removed;
}
