/**
 * Background shell jobs on disk, so they outlive the Pi that started them. One folder per job under
 * `<agentDir>/pi-ano/jobs/<project-hash>/<id>/`:
 *
 * - `meta.json`  what runs, where, the wrapper's pid, and the session that started it
 * - `out.log`    stdout and stderr together
 * - `exit`       the exit code, written by the wrapper shell when the command ends (even after Pi quit)
 * - `killed`     marker: the job was stopped from Pi
 * - `delivered`  claim: one Pi session delivers the job's wake-up
 * - `seen`       marker: the person saw the finished job (footer counts)
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";

export type JobState = "running" | "done" | "failed" | "killed" | "lost";

export interface JobMeta {
  version: 1;
  id: string;
  name: string;
  command: string;
  cwd: string;
  startedAt: string;
  pid: number;
  /** Session that started the job, and the Pi process it ran in. */
  owner: string;
  ownerPid: number;
  /** false: the person started it (dock rerun); its end is shown, not sent to the agent as a turn. */
  wake: boolean;
  /** Seconds before the wrapper stops it, when set. */
  timeout?: number;
}

export interface Job extends JobMeta {
  dir: string;
  log: string;
  state: JobState;
  code?: number;
  endedAt?: string;
  delivered: boolean;
  seen: boolean;
  timedOut: boolean;
}

export const jobsRoot = (agentDir: string, project: string) =>
  path.join(agentDir, "pi-ano", "jobs", createHash("sha256").update(path.resolve(project)).digest("hex").slice(0, 16));

/** True while the process exists (EPERM: it exists, owned by someone else). */
export function pidAlive(pid: number | undefined): boolean {
  if (!pid || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}
/** The pid is this job's wrapper: on Linux its command line names the job folder, so a reused pid is never signalled. */
function isJobProcess(job: Pick<JobMeta, "pid" | "id">): boolean {
  if (!pidAlive(job.pid)) return false;
  // Empty while the process is still between fork and exec: ours, as a reused pid always has a command line.
  try { const cmdline = readFileSync(`/proc/${job.pid}/cmdline`, "utf8"); return cmdline === "" || cmdline.includes(job.id); } catch { return true; }
}

const readJson = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return undefined; } };
const mtime = (file: string): string | undefined => { try { return statSync(file).mtime.toISOString(); } catch { return undefined; } };

export function readJob(dir: string): Job | undefined {
  const meta = readJson<JobMeta>(path.join(dir, "meta.json"));
  if (meta?.version !== 1 || typeof meta.id !== "string" || typeof meta.command !== "string") return undefined;
  const exitFile = path.join(dir, "exit"), killed = path.join(dir, "killed");
  let state: JobState, code: number | undefined, endedAt: string | undefined;
  const raw = existsSync(exitFile) ? readFileSync(exitFile, "utf8").trim() : undefined;
  if (raw !== undefined && raw !== "") {
    code = Number(raw);
    state = existsSync(killed) ? "killed" : code === 0 ? "done" : "failed";
    endedAt = mtime(exitFile);
  } else if (isJobProcess(meta)) state = "running";
  else { state = existsSync(killed) ? "killed" : "lost"; endedAt = mtime(killed) ?? mtime(path.join(dir, "out.log")); }
  return { ...meta, dir, log: path.join(dir, "out.log"), state, ...(code !== undefined ? { code } : {}), ...(endedAt ? { endedAt } : {}),
    delivered: existsSync(path.join(dir, "delivered")), seen: existsSync(path.join(dir, "seen")), timedOut: existsSync(path.join(dir, "exit.timeout")) };
}

/** The project's jobs, oldest first. */
export function listJobs(root: string): Job[] {
  let names: string[];
  try { names = readdirSync(root); } catch { return []; }
  return names.flatMap(name => { const job = readJob(path.join(root, name)); return job ? [job] : []; })
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

/** Bash when there is one (the agent writes Bash, as for Pi's bash tool), else sh. */
const SHELL = ["/bin/bash", "/usr/bin/bash", "/usr/local/bin/bash"].find(file => existsSync(file)) ?? "/bin/sh";
// $1 the command, $2 the exit file, $3 an optional time limit in seconds. The code goes through a temp file so a
// reader never sees half of it. With a limit, a watchdog in its own session (so outside the job's group) waits it
// out, marks `$2.timeout`, sends TERM to the job's group and KILL to what is left 5 s later, sparing the wrapper,
// which survives TERM through a trap handler (children do not inherit one) and records the exit. It lives with
// the job, so the limit holds after Pi quits. ponytail: needs setsid and pgrep (util-linux, procps); without
// them the limit is not enforced. The exit is written before the watchdog's group is stopped, so a watchdog
// waking in between sees the job ended.
const WRAPPER = `"$0" -c "$1" </dev/null & c=$!; w=
if [ -n "$3" ]; then
  trap ':' TERM
  setsid sh -c 'sleep "$3"; [ -e "$2" ] && exit 0; kill -0 "$1" 2>/dev/null || exit 0; : > "$2.timeout"
    kill -TERM -- -"$1" 2>/dev/null; sleep 5
    for p in $(pgrep -g "$1" 2>/dev/null); do [ "$p" = "$1" ] || kill -KILL "$p" 2>/dev/null; done' _ $$ "$2" "$3" </dev/null >/dev/null 2>&1 &
  w=$!
fi
wait $c; code=$?
while kill -0 $c 2>/dev/null; do wait $c; code=$?; done
printf '%s\\n' "$code" > "$2.tmp" && mv "$2.tmp" "$2"
[ -n "$w" ] && kill -- -$w 2>/dev/null`;

export interface StartOptions { command: string; name?: string; cwd: string; owner: string; wake?: boolean; timeout?: number }

function launch(root: string, options: { command: string; cwd: string; wrapper: string; shell?: string; limit?: string; env?: NodeJS.ProcessEnv }): { id: string; dir: string; child: ChildProcess } {
  if (process.platform === "win32") throw new Error("background jobs are not supported on Windows yet");
  if (!existsSync(options.cwd) || !statSync(options.cwd).isDirectory()) throw new Error(`cwd is not a directory: ${options.cwd}`);
  const id = `j${randomBytes(3).toString("hex")}`;
  const dir = path.join(root, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const log = openSync(path.join(dir, "out.log"), "a", 0o600);
  try {
    // ponytail: one shell for every job; a per-job shell option if someone needs fish or zsh syntax.
    const child = spawn("/bin/sh", ["-c", options.wrapper, options.shell ?? SHELL, options.command, path.join(dir, "exit"), options.limit ?? ""], {
      cwd: options.cwd, detached: true, stdio: ["ignore", log, log], env: options.env ?? { ...process.env, PI_ANO_JOB: id },
    });
    child.on("error", () => { try { writeFileSync(path.join(dir, "exit"), "127\n"); } catch { /* The folder went away. */ } });
    child.unref();
    if (!child.pid) writeFileSync(path.join(dir, "exit"), "127\n");
    return { id, dir, child };
  } finally { closeSync(log); }
}
/** meta.json makes the folder a job: without it nothing lists, wakes or shows it. */
function writeMeta(dir: string, meta: JobMeta, child: ChildProcess): Job {
  const temporary = path.join(dir, "meta.json.tmp");
  writeFileSync(temporary, JSON.stringify(meta), { mode: 0o600 });
  renameSync(temporary, path.join(dir, "meta.json"));
  const job = readJob(dir)!;
  // Between fork and exec the process does not carry the job's command line yet.
  return job.state === "lost" && child.pid && child.exitCode === null && child.signalCode === null ? { ...job, state: "running" } : job;
}
const jobName = (command: string, name?: string) => (name?.trim() || command.trim().split("\n")[0]!).slice(0, 80);

/** Starts the command detached, in its own process group and session, writing to the job's log. */
export function startJob(root: string, options: StartOptions): Job {
  const command = options.command.trim();
  if (!command) throw new Error("command is empty");
  const limit = options.timeout && options.timeout > 0 ? Math.ceil(options.timeout) : undefined;
  const { id, dir, child } = launch(root, { command, cwd: options.cwd, wrapper: WRAPPER, ...(limit ? { limit: String(limit) } : {}) });
  return writeMeta(dir, {
    version: 1, id, name: jobName(command, options.name), command, cwd: options.cwd,
    startedAt: new Date().toISOString(), pid: child.pid ?? 0, owner: options.owner, ownerPid: process.pid, wake: options.wake ?? true,
    ...(limit ? { timeout: limit } : {}),
  }, child);
}

// A foreground command: no `&`, which would make the command ignore SIGINT.
const HELD_WRAPPER = `"$0" -c "$1" </dev/null; code=$?
printf '%s\\n' "$code" > "$2.tmp" && mv "$2.tmp" "$2"`;

/** A command the bash tool waits on. It is no job until `adopt`; its folder goes with `discard`. */
export interface Held {
  id: string;
  log: string;
  /** The command's exit code, or null when it was killed. */
  exited: Promise<number | null>;
  kill(): void;
  adopt(options: { owner: string; timeout?: number }): Job;
  discard(): void;
}
export function startHeld(root: string, options: { command: string; shown?: string; cwd: string; shell?: string; env?: NodeJS.ProcessEnv }): Held {
  const startedAt = new Date().toISOString();
  const { id, dir, child } = launch(root, { ...options, wrapper: HELD_WRAPPER });
  const exitCode = () => { try { const raw = readFileSync(path.join(dir, "exit"), "utf8").trim(); return raw === "" ? null : Number(raw); } catch { return null; } };
  return {
    id, log: path.join(dir, "out.log"),
    exited: new Promise(resolve => { child.once("exit", () => resolve(exitCode())); child.once("error", () => resolve(127)); }),
    kill() { if (child.pid && child.exitCode === null && child.signalCode === null) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* Gone. */ } } },
    adopt({ owner, timeout }) {
      const command = options.shown ?? options.command;
      return writeMeta(dir, { version: 1, id, name: jobName(command), command, cwd: options.cwd, startedAt, pid: child.pid ?? 0, owner, ownerPid: process.pid, wake: true,
        ...(timeout ? { timeout } : {}) }, child);
    },
    discard() { rmSync(dir, { recursive: true, force: true }); },
  };
}

/** Stops the job's whole process group: SIGTERM, then SIGKILL after `graceMs`. Returns the job as it ended. */
export async function killJob(job: Job, graceMs = 3000): Promise<Job> {
  if (job.state !== "running") return job;
  writeFileSync(path.join(job.dir, "killed"), new Date().toISOString());
  const signal = (name: NodeJS.Signals) => { try { process.kill(-job.pid, name); } catch { try { process.kill(job.pid, name); } catch { /* Gone. */ } } };
  if (isJobProcess(job)) signal("SIGTERM");
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && pidAlive(job.pid)) await new Promise(resolve => setTimeout(resolve, 50));
  if (pidAlive(job.pid) && isJobProcess(job)) signal("SIGKILL");
  // The group may outlive its leader briefly.
  try { process.kill(-job.pid, "SIGKILL"); } catch { /* No group left. */ }
  return readJob(job.dir) ?? job;
}

/** One Pi session claims each job's wake-up; a second claim fails. */
export function claim(job: Pick<Job, "dir">): boolean {
  try { closeSync(openSync(path.join(job.dir, "delivered"), "wx", 0o600)); return true; } catch { return false; }
}
export function markSeen(job: Pick<Job, "dir">): void {
  try { writeFileSync(path.join(job.dir, "seen"), ""); } catch { /* Pruned meanwhile. */ }
}

/** Keeps a live log under `capBytes`: when over, only the last half stays, after a note. Returns true when it trimmed. */
export function capLog(file: string, capBytes: number): boolean {
  let size: number;
  try { size = statSync(file).size; } catch { return false; }
  if (size <= capBytes) return false;
  const keep = Math.floor(capBytes / 2);
  const tail = readRange(file, size - keep, keep);
  // ponytail: output written between the read and the truncate is lost (milliseconds); rotation through Pi would need it alive.
  truncateSync(file, 0);
  appendFileSync(file, `[earlier output dropped: the log is capped at ${Math.round(capBytes / 1048576)} MB]\n${tail.subarray(Math.max(0, tail.indexOf(10) + 1)).toString("utf8")}`);
  return true;
}

export function readRange(file: string, from: number, bytes: number): Buffer {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(Math.max(0, bytes));
    const read = readSync(fd, buffer, 0, buffer.length, Math.max(0, from));
    return buffer.subarray(0, read);
  } finally { closeSync(fd); }
}
export function logSize(file: string): number { try { return statSync(file).size; } catch { return 0; } }

/** Terminal output made safe to show and read: colors and controls gone, `\r` progress lines collapsed. */
export function clean(text: string): string {
  return text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-_]/g, "")
    .split("\n").map(line => line.replace(/\r+$/, "").split("\r").at(-1)!).join("\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

/** The last `lines` lines of the log, at most `maxBytes` read from its end. */
export function tailLines(file: string, lines: number, maxBytes = 16384): { text: string; total: number; truncated: boolean } {
  const total = logSize(file);
  const from = Math.max(0, total - maxBytes);
  let text = clean(readRange(file, from, total - from).toString("utf8"));
  if (from > 0) text = text.slice(text.indexOf("\n") + 1);
  const all = text.replace(/\n$/, "").split("\n");
  const shown = all.slice(-Math.max(1, lines));
  return { text: shown.join("\n"), total, truncated: from > 0 || shown.length < all.length };
}

/** Deletes one finished job's folder and log. A running job is refused: its folder is how it is found and stopped. */
export function removeJob(job: Pick<Job, "dir" | "state" | "id">): void {
  if (job.state === "running") throw new Error(`${job.id} is still running; stop it first`);
  rmSync(job.dir, { recursive: true, force: true });
}

/** Removes finished jobs that ended more than `ageMs` ago. Returns how many. */
export function prune(root: string, ageMs: number, now = Date.now()): number {
  let removed = 0;
  // Foreground commands leave a folder without meta.json only when Pi was killed under them.
  try {
    for (const name of readdirSync(root)) {
      const dir = path.join(root, name);
      if (/^j[0-9a-f]{6}$/.test(name) && !existsSync(path.join(dir, "meta.json")) && now - statSync(dir).mtimeMs >= Math.max(ageMs, 86_400_000)) rmSync(dir, { recursive: true, force: true });
    }
  } catch { /* No jobs yet. */ }
  for (const job of listJobs(root)) {
    if (job.state === "running") continue;
    const ended = Date.parse(job.endedAt ?? job.startedAt);
    if (now - ended < ageMs) continue;
    rmSync(job.dir, { recursive: true, force: true });
    removed++;
  }
  return removed;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}
export const duration = (job: Job, now = Date.now()) => formatDuration((job.endedAt ? Date.parse(job.endedAt) : now) - Date.parse(job.startedAt));
export const stateText = (job: Job) =>
  job.state === "running" ? "running" : job.timedOut ? `stopped after ${job.timeout}s (timeout)` : job.state === "killed" ? "stopped"
    : job.state === "lost" ? "ended (no exit code)" : `exit ${job.code}`;
