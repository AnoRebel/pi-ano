/**
 * Workflow scripts: a `.js`, `.mjs` (or, where the runtime strips types, `.ts`) module whose default
 * export drives sub-agents through a small API. The script runs in a worker thread, so a throw, a load
 * error, a stray rejection or a busy loop past its deadline ends the worker, never Pi. Every child it
 * asks for comes back here and launches through the chain like a Markdown workflow's tasks.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { errorText } from "./types.ts";

export const SCRIPT_EXTENSIONS = [".js", ".mjs", ".ts"] as const;
export const MAX_SCRIPT_BYTES = 262144;
/** The longest deadline a script may ask for (`export const timeoutMs`). */
export const MAX_SCRIPT_MS = 21_600_000;
const WORKER = fileURLToPath(new URL(`./script-worker${path.extname(fileURLToPath(import.meta.url)) || ".js"}`, import.meta.url));

/** Bun loads TypeScript; Node does when it strips types (22.18+, 23.6+). */
export function typescriptLoads(): boolean {
  return "Bun" in globalThis || Boolean((process.features as { typescript?: unknown }).typescript);
}

/** `export const description = "..."`, read without running the script (list and doctor never execute code). */
export function scriptDescription(source: string): string {
  return /export\s+const\s+description(?:\s*:\s*string)?\s*=\s*(["'`])((?:(?!\1)[^\\\n]|\\.){1,512})\1/.exec(source)?.[2] ?? "Workflow script";
}

/** What a script can ask of the chain; every call is checked there. */
export type ScriptApi = Record<"run" | "parallel" | "chain" | "gate" | "ask", (...args: unknown[]) => Promise<unknown>>;

type FromWorker =
  | { kind: "ready"; timeoutMs?: unknown }
  | { kind: "call"; id: number; method: string; args: unknown[] }
  | { kind: "done"; output: string }
  | { kind: "error"; error: string };

/** Runs a script to its end. `ready` fires once it loaded; the deadline counts from then. Resolves with its output as text. */
export function runScript(file: string, context: { name: string; input?: string; cwd: string }, api: ScriptApi,
  options: { timeoutMs: number; signal: AbortSignal; ready(): void }): Promise<string> {
  const label = `Workflow script ${context.name} (${file})`;
  return new Promise<string>((resolve, reject) => {
    options.signal.throwIfAborted();
    const worker = new Worker(WORKER, { workerData: { file, ...context } });
    let timer: ReturnType<typeof setTimeout> | undefined, settled = false;
    const end = (error?: Error, output?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal.removeEventListener("abort", abort);
      void worker.terminate().catch(() => {});
      if (error) reject(error); else resolve(output ?? "");
    };
    const abort = () => end(options.signal.reason instanceof Error ? options.signal.reason : new Error(String(options.signal.reason)));
    options.signal.addEventListener("abort", abort, { once: true });
    worker.on("error", error => end(new Error(`${label} failed: ${errorText(error)}`)));
    worker.on("exit", code => end(new Error(`${label} ended without finishing (exit code ${code})`)));
    worker.on("message", (message: FromWorker) => {
      if (settled) return;
      if (message.kind === "ready") {
        const asked = message.timeoutMs;
        const timeout = Number.isSafeInteger(asked) && (asked as number) >= 1000 && (asked as number) <= MAX_SCRIPT_MS ? asked as number : options.timeoutMs;
        timer = setTimeout(() => end(new Error(`${label} timed out after ${Math.round(timeout / 1000)}s`)), timeout);
        options.ready();
      } else if (message.kind === "call") {
        const method = api[message.method as keyof ScriptApi];
        Promise.resolve().then(() => method ? method(...message.args) : Promise.reject(new Error(`Unknown workflow call '${message.method}'`))).then(
          value => { if (!settled) worker.postMessage({ id: message.id, value }); },
          error => { if (!settled) worker.postMessage({ id: message.id, error: errorText(error) }); });
      } else if (message.kind === "done") end(undefined, message.output);
      else end(new Error(`${label} failed: ${message.error}`));
    });
  });
}
