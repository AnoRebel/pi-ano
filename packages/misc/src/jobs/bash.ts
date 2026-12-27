/**
 * Pi's bash tool, able to let go of a command: past a time limit, when the person sends a message, or
 * on a key, the running command becomes a background job and the agent gets its turn back. Everything
 * else (arguments, output limits, errors, rendering) is Pi's own tool definition.
 */
import { closeSync, existsSync, openSync, readSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createBashToolDefinition, getShellConfig, type BashOperations, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { duration, killJob, startHeld, type Held, type Job } from "./store.ts";

/** Commands that end this soon after a message are left to finish. */
export const MESSAGE_GRACE_MS = 2000;
export type LetGo = "time" | "message" | "key";

export interface BashHost {
  root(): string;
  owner(): string;
  /** Seconds a command may hold the agent; 0: no limit. */
  limit(): number;
  /** A steering message waits for this turn's tools. */
  waiting(): boolean;
  /** Registers a held command for the key; returns the release. */
  hold(letGo: (why: LetGo) => void): () => void;
  adopted(job: Job): void;
  shell(): { shellPath?: string; commandPrefix?: string };
}

const WHY: Record<LetGo, string> = {
  time: "It is still running", message: "The person sent a message while this ran", key: "The person moved this command to the background",
};
export function movedText(job: Job, why: LetGo): string {
  return `[${WHY[why]} (${duration(job)} so far), so it continues as background job ${job.id}. Nothing was stopped and this is not its result: `
    + `a message brings its exit code when it ends. ${why === "message" ? "Answer the person first. " : ""}Go on with work that does not depend on it; `
    + `background logs ${job.id} reads its output, wait blocks on it, kill stops it.]`;
}

/** Runs one command, resolving when it ends or when it is let go. */
export function holdingOperations(host: BashHost, live: Set<Held>, shell: string | undefined, prefix: string | undefined): BashOperations {
  return {
    exec: (command, cwd, { onData, signal, timeout, env }) => new Promise((resolve, reject) => {
      if (timeout !== undefined && (!Number.isFinite(timeout) || timeout <= 0)) throw new Error("Invalid timeout: must be a finite number of seconds");
      if (signal?.aborted) throw new Error("aborted");
      if (!existsSync(cwd)) throw new Error(`Working directory does not exist: ${cwd}\nCannot execute bash commands.`);
      const shown = prefix && command.startsWith(`${prefix}\n`) ? command.slice(prefix.length + 1) : command;
      const held = startHeld(host.root(), { command, shown, cwd, ...(shell ? { shell } : {}), ...(env ? { env } : {}) });
      live.add(held);
      const started = Date.now(), log = openSync(held.log, "r"), buffer = Buffer.alloc(65536);
      let done = false, timedOut = false;
      const drain = () => { for (let read: number; (read = readSync(log, buffer, 0, buffer.length, null)) > 0;) onData(Buffer.from(buffer.subarray(0, read))); };
      const finish = () => {
        done = true;
        clearInterval(clock);
        release();
        signal?.removeEventListener("abort", held.kill);
        live.delete(held);
        closeSync(log);
      };
      const letGo = (why: LetGo) => {
        if (done) return;
        drain();
        finish();
        const job = held.adopt({ owner: host.owner(), ...(timeout ? { timeout } : {}) });
        if (timeout) {
          // ponytail: this limit lives in Pi, so it is lost when Pi quits; the job then runs on and /jobs can stop it.
          const timer = setTimeout(() => { try { writeFileSync(path.join(job.dir, "exit.timeout"), ""); void killJob(job); } catch { /* Ended and cleared. */ } }, Math.max(0, started + timeout * 1000 - Date.now()));
          timer.unref?.();
          void held.exited.then(() => clearTimeout(timer));
        }
        host.adopted(job);
        onData(Buffer.from(`\n${movedText(job, why)}`));
        resolve({ exitCode: 0 });
      };
      const release = host.hold(letGo);
      const clock = setInterval(() => {
        drain();
        const ran = Date.now() - started, limit = host.limit() * 1000;
        if (timeout && ran >= timeout * 1000) { if (!timedOut) { timedOut = true; held.kill(); } }
        else if (host.waiting() && ran >= MESSAGE_GRACE_MS) letGo("message");
        else if (limit && ran >= limit) letGo("time");
      }, 100);
      signal?.addEventListener("abort", held.kill, { once: true });
      void held.exited.then(code => {
        if (done) return;
        drain();
        finish();
        held.discard();
        if (signal?.aborted) reject(new Error("aborted"));
        else if (timedOut) reject(new Error(`timeout:${timeout}`));
        else resolve({ exitCode: code ?? 137 });
      });
    }),
  };
}

/** Who provides bash now, by source; undefined when it is Pi's own or ours. */
export function bashOwner(pi: Pick<ExtensionAPI, "getAllTools">, ours: string): string | undefined {
  try {
    const tool = pi.getAllTools().find(item => item.name === "bash");
    const info = tool?.sourceInfo as { source?: string; path?: string } | undefined;
    return !info || info.source === "builtin" || tool?.description.endsWith(ours) ? undefined : info.source ?? info.path ?? "another extension";
  } catch { return undefined; }
}

/** Marks our definition, so a reload does not take it for another extension's. */
export const BASH_MARK = " A command that runs long may continue as a background job; the result then says so.";

export function registerHoldingBash(pi: ExtensionAPI, host: BashHost): { stop(): void } {
  const live = new Set<Held>();
  const plain = createBashToolDefinition(process.cwd());
  pi.registerTool({
    ...plain, description: plain.description + BASH_MARK,
    // Keeps whatever state (on or off) the person's tool settings gave bash.
    defaultActive: false,
    execute(id, args, signal, update, ctx) {
      const { shellPath, commandPrefix } = host.shell();
      const options = { ...(shellPath ? { shellPath } : {}), ...(commandPrefix ? { commandPrefix } : {}) };
      let shell: ReturnType<typeof getShellConfig> | undefined;
      try { shell = getShellConfig(shellPath); } catch { /* Pi's tool reports it. */ }
      // Scripts (nested calls, "<parent>/<n>") need the real result; a print run ends with its prompt; other shells run as Pi runs them.
      const holds = !id.includes("/") && (ctx?.mode === "tui" || ctx?.mode === "rpc") && host.root() !== ""
        && shell?.args.join(" ") === "-c" && (shell.commandTransport ?? "argv") === "argv";
      const tool = createBashToolDefinition(ctx?.cwd ?? process.cwd(), { ...options, ...(holds ? { operations: holdingOperations(host, live, shell!.shell, commandPrefix) } : {}) });
      return tool.execute(id, args, signal, update, ctx);
    },
  });
  return { stop() { for (const held of live) held.kill(); } };
}
