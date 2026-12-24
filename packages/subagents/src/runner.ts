/**
 * The detached runner: a Pi extension loaded alone into a headless Pi (`pi -p -ne -e runner.js
 * "/pi-ano-subagents-runner <dir>"`). Its command runs the job in `<dir>/job.json` with the same
 * run manager as the in-process tool, reports through `<dir>/runner.json`, takes requests from
 * `<dir>/control/`, and returns (so Pi exits) once everything settled or the deadline passed.
 * SIGTERM ends live runs as interrupted, with transcripts kept for resume.
 */
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { FileArtifacts } from "./artifacts.ts";
import { atomicWrite, HEARTBEAT_MS, readJson, RUNNER_COMMAND, type Control, type Job, type RunnerStatus } from "./detached.ts";
import { Owner } from "./owner.ts";
import { setSubagentCheck } from "@anorebel/pi-ano-shared";
import { profilesIn, quietCall } from "./quiet.ts";
import { runScheduler } from "./schedules.ts";
import { errorText, type Task } from "./types.ts";
import type { Step } from "./workflows.ts";

export default function runner(pi: ExtensionAPI): void {
  let stop: (() => Promise<void>) | undefined;
  pi.registerCommand(RUNNER_COMMAND, {
    description: "Runs a detached sub-agent job (started by @anorebel/pi-ano-subagents)",
    handler: async (args, ctx) => { await runJob(args.trim(), ctx, hook => { stop = hook; }); },
  });
  // Pi's print mode turns SIGTERM/SIGHUP into session shutdown: live runs end interrupted and resumable.
  pi.on("session_shutdown", async () => { await stop?.(); });
}

export async function runJob(dir: string, ctx: Pick<ExtensionCommandContext, "modelRegistry">, onStop: (stop: () => Promise<void>) => void, agentDir = getAgentDir()): Promise<void> {
  const job = readJson<Job>(path.join(dir, "job.json"));
  if (job?.version !== 1 || job.id !== path.basename(dir)) throw new Error(`No valid job in ${dir}`);
  const status: RunnerStatus = { pid: process.pid, startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), state: "running", runs: [], chains: [] };
  let own: Owner | undefined;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const write = () => {
    clearTimeout(pending); pending = undefined;
    status.heartbeatAt = new Date().toISOString();
    if (own) { status.runs = own.manager.list(); status.chains = [...own.chains.values()].map(chain => chain.snapshot()); }
    try { atomicWrite(path.join(dir, "runner.json"), status); } catch { /* The next beat retries. */ }
  };
  const changed = () => { pending ??= setTimeout(write, 250); };
  write();
  const heartbeat = setInterval(write, HEARTBEAT_MS);
  const lifetime = new AbortController();
  let shuttingDown: Promise<void> | undefined;
  const shutdown = (interrupt: boolean) => shuttingDown ??= (async () => { lifetime.abort(); await own?.shutdown(interrupt); })();
  onStop(() => shutdown(true));
  const deadline = setTimeout(() => { status.error = "Deadline reached"; void shutdown(true); }, Math.max(1000, Date.parse(job.deadline) - Date.now()));
  try {
    if (job.kind === "scheduler") { await runScheduler(agentDir, lifetime.signal, write); return; }
    own = new Owner({
      owner: job.owner, config: job.config, store: new FileArtifacts(path.join(dir, "runs")), admitted: 0, agentDir,
      chainDir: path.join(dir, "chains"), runner: job.id,
      link: {
        registry: ctx.modelRegistry, ...(job.link.model ? { agentModel: job.link.model } : {}), thinking: job.link.thinking,
        scoped: job.link.scoped, extensions: job.link.extensions, ...(job.link.search ? { search: job.link.search } : {}),
        skills: new Map(job.link.skills ?? []), detached: true, ...(job.fork ? { fork: () => job.fork! } : {}),
      },
      unsafeCleanup: record => { status.error = `Cleanup of run ${record.id} is unknown`; },
      assertLaunchable: () => { if (lifetime.signal.aborted) throw new Error("The runner is stopping"); },
    });
    const runtimeAgents = new Map((job.runtimeAgents ?? []).map(profile => [profile.name, profile]));
    // Children start read-only sub-agents of their own here too; there is no one to ask about them.
    setSubagentCheck((input, cwd) => quietCall(input, {
      gated: () => job.link.extensions.length > 0,
      run: id => own!.manager.has(id) ? own!.manager.status(id) : undefined,
      profiles: profilesIn(agentDir, cwd, runtimeAgents, () => job.config.agents),
    }));
    let outbox = 0;
    own.attach({
      changed,
      recorded: () => {}, admissions: () => {},
      // Runs, questions and chains reach Pi through runner.json; messages to the agent through the outbox.
      deliver: wake => { if (wake.kind === "mail") atomicWrite(path.join(dir, "outbox", `${String(++outbox).padStart(6, "0")}.json`), wake.mail); },
      runtimeAgents,
    });
    const controls = setInterval(() => { void serve(dir, own!); }, 300);
    try {
      if (job.kind === "run") await own.start(job.tasks as Task[], job.cwd);
      else if (job.kind === "chain") await own.chain(job.name ?? "chain", job.tasks as Task[] | Step[], job.cwd, job.input, false,
        { ...(job.chainId ? { id: job.chainId } : {}), ...(job.gate ? { gate: job.gate } : {}), ...(job.goal ? { goal: job.goal } : {}), ...(job.mission ? { mission: job.mission } : {}), ...(job.script ? { script: job.script } : {}) }).started;
      else if (job.kind === "resume") {
        own.manager.restore(job.records ?? [], true);
        for (const record of job.records ?? []) await own.manager.resume(record.id, undefined, job.input);
      } else if (job.kind === "chain-resume") {
        const chain = job.chainFile ? own.restoreChain(job.chainFile) : undefined;
        if (!chain) throw new Error("The chain to resume could not be read");
        void chain.resume();
      }
      changed();
      while (own.live && !lifetime.signal.aborted) await new Promise(resolve => setTimeout(resolve, 500));
      await shuttingDown;
    } finally { clearInterval(controls); }
  } catch (error) {
    status.error = errorText(error);
    status.state = "failed";
  } finally {
    clearInterval(heartbeat); clearTimeout(deadline);
    if (status.state === "running") status.state = "done";
    status.endedAt = new Date().toISOString();
    write();
  }
}

let serving = false;
/** Applies requests from Pi in arrival order and answers each in `<id>.done.json`. */
async function serve(dir: string, own: Owner): Promise<void> {
  if (serving) return;
  serving = true;
  try {
    const folder = path.join(dir, "control");
    let names: string[];
    try { names = readdirSync(folder).filter(name => name.endsWith(".json") && !name.endsWith(".done.json")).sort(); } catch { return; }
    for (const name of names) {
      const file = path.join(folder, name);
      const request = readJson<Control>(file);
      rmSync(file, { force: true });
      if (!request) continue;
      let result: { ok: boolean; error?: string } = { ok: true };
      try { await apply(own, request); } catch (error) { result = { ok: false, error: errorText(error) }; }
      atomicWrite(path.join(folder, name.replace(/\.json$/, ".done.json")), result);
    }
  } finally { serving = false; }
}
async function apply(own: Owner, request: Control): Promise<void> {
  const id = request.id ?? "";
  const chain = own.chains.get(id);
  switch (request.action) {
    case "stop": if (chain) await chain.stop(); else await own.manager.stop(id); return;
    case "pause": if (!chain) throw new Error("Only a chain or mission can pause"); chain.pause(); return;
    case "steer": await own.manager.steer(id, request.message ?? ""); return;
    case "followUp": await own.manager.followUp(id, request.message ?? ""); return;
    case "reply": await own.manager.reply(id, request.requestId ?? "", request.message ?? ""); return;
    case "stopAll": await own.shutdown(false); return;
  }
}
