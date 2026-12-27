import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdingOperations, registerHoldingBash, bashOwner, BASH_MARK, type BashHost, type LetGo } from "../src/jobs/bash";
import { killJob, listJobs, readJob, type Held, type Job } from "../src/jobs/store";

const temp = mkdtempSync(join(tmpdir(), "pi-ano-bash-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
const until = async (check: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (!check() && Date.now() < end) await Bun.sleep(25); expect(check()).toBe(true); };

function setup(name: string, options: { limit?: number } = {}) {
  const root = join(temp, name), jobs: Job[] = [], live = new Set<Held>();
  const state = { waiting: false, key: undefined as ((why: LetGo) => void) | undefined };
  const host: BashHost = { root: () => root, owner: () => "s1", limit: () => options.limit ?? 0, waiting: () => state.waiting, adopted: job => jobs.push(job), shell: () => ({}),
    hold: letGo => { state.key = letGo; return () => { state.key = undefined; }; } };
  let output = "";
  const run = (command: string, extra: { timeout?: number; signal?: AbortSignal; prefix?: string } = {}) =>
    holdingOperations(host, live, "/bin/bash", extra.prefix).exec(command, temp, { onData: data => { output += data.toString(); }, ...(extra.timeout ? { timeout: extra.timeout } : {}), ...(extra.signal ? { signal: extra.signal } : {}) } as never);
  return { root, jobs, live, state, host, run, output: () => output, folders: () => (existsSync(root) ? readdirSync(root) : []) };
}

test("a short command gives its output and exit code and leaves nothing behind", async () => {
  const s = setup("short", { limit: 60 });
  expect(await s.run("echo out; echo err >&2; exit 3")).toEqual({ exitCode: 3 });
  expect(s.output()).toBe("out\nerr\n");
  expect(s.folders()).toEqual([]);
  expect(s.jobs).toEqual([]);
});

test("past the time limit the same process goes on as a job that ends with its own code", async () => {
  const s = setup("limit", { limit: 0.4 });
  expect(await s.run("set -f\necho $$; sleep 1.2; echo late; exit 4", { prefix: "set -f" })).toEqual({ exitCode: 0 });
  const job = s.jobs[0]!;
  expect(s.output()).toContain("Nothing was stopped and this is not its result");
  expect(s.output()).toContain(job.id);
  expect(readJob(job.dir)!.state).toBe("running");
  expect(job.command).toStartWith("echo $$");
  await until(() => readJob(job.dir)!.state !== "running");
  expect(readJob(job.dir)).toMatchObject({ state: "failed", code: 4 });
  // One run: the shell's PID appears once, and the late output is in the same log.
  expect(readFileSync(join(job.dir, "out.log"), "utf8")).toMatch(/^\d+\nlate\n$/);
});

test("a message moves a running command after a moment; the key moves it at once", async () => {
  const s = setup("message");
  const first = s.run("sleep 30");
  s.state.waiting = true;
  const started = Date.now();
  expect(await first).toEqual({ exitCode: 0 });
  expect(Date.now() - started).toBeGreaterThan(1500);
  expect(s.output()).toContain("Answer the person first");
  s.state.waiting = false;
  const second = s.run("sleep 30");
  await until(() => Boolean(s.state.key));
  s.state.key!("key");
  expect(await second).toEqual({ exitCode: 0 });
  expect(listJobs(s.root).filter(job => job.state === "running")).toHaveLength(2);
  await Promise.all(s.jobs.map(job => killJob(job)));
});

test("abort and timeout still stop the command, and a timeout follows it into the background", async () => {
  const s = setup("stop");
  const abort = new AbortController(), aborted = s.run("sleep 30", { signal: abort.signal });
  setTimeout(() => abort.abort(), 150);
  await expect(aborted).rejects.toThrow("aborted");
  await expect(s.run("sleep 30", { timeout: 0.3 })).rejects.toThrow("timeout:0.3");
  expect(s.folders()).toEqual([]);
  const moved = s.run("sleep 30", { timeout: 1 });
  await until(() => Boolean(s.state.key));
  s.state.key!("key");
  await moved;
  await until(() => readJob(s.jobs[0]!.dir)!.state !== "running");
  expect(readJob(s.jobs[0]!.dir)!.timedOut).toBe(true);
});

test("only top-level calls in an interactive session are held, and another extension's bash is seen", async () => {
  const s = setup("tool", { limit: 0.3 });
  let tool: any;
  const holding = registerHoldingBash({ registerTool: (value: any) => { tool = value; } } as never, s.host);
  const call = (id: string, mode: string) => tool.execute(id, { command: "sleep 0.8; echo real" }, undefined, undefined, { cwd: temp, mode, sessionManager: { getSessionId: () => "s1", getSessionFile: () => undefined } });
  expect((await call("a", "print")).content[0].text).toContain("real");
  expect((await call("a/1", "tui")).content[0].text).toContain("real");
  expect(s.jobs).toEqual([]);
  expect((await call("b", "tui")).content[0].text).toContain("continues as background job");
  expect(s.jobs).toHaveLength(1);
  holding.stop();
  const owner = (tool: object) => bashOwner({ getAllTools: () => [tool] } as never, BASH_MARK);
  expect(owner({ name: "bash", description: "x", sourceInfo: { source: "builtin" } })).toBeUndefined();
  expect(owner({ name: "bash", description: `x${BASH_MARK}`, sourceInfo: { source: "npm:ours" } })).toBeUndefined();
  expect(owner({ name: "bash", description: "x", sourceInfo: { source: "npm:remote" } })).toBe("npm:remote");
});
