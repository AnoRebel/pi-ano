/**
 * Runs one workflow script in a worker thread (started by scripts.ts). The script gets `wf`: its input,
 * and calls that the chain in Pi's thread answers. No imports from this package: the worker loads alone.
 */
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

const port = parentPort!;
const data = workerData as { file: string; name: string; input?: string; cwd: string };
const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
let next = 0;
port.on("message", (reply: { id: number; value?: unknown; error?: string }) => {
  const call = pending.get(reply.id);
  if (!call) return;
  pending.delete(reply.id);
  if (reply.error !== undefined) call.reject(new Error(reply.error)); else call.resolve(reply.value);
});
const call = (method: string, ...args: unknown[]) => new Promise((resolve, reject) => {
  const id = ++next;
  pending.set(id, { resolve, reject });
  port.postMessage({ kind: "call", id, method, args });
});
const describe = (error: unknown): string => {
  // Bun reports a script that does not parse as a BuildMessage, with its position.
  const build = error as { name?: unknown; message?: unknown; position?: { line?: number; column?: number } } | null;
  if (build?.name === "BuildMessage" && typeof build.message === "string") return `SyntaxError: ${build.message}${build.position ? ` (line ${build.position.line}, column ${build.position.column})` : ""}`;
  if (error instanceof Error) return (error.stack ?? `${error.name}: ${error.message}`).slice(0, 1500);
  return String(error);
};

const wf = Object.freeze({
  name: data.name, input: data.input ?? "", cwd: data.cwd,
  run: (task: unknown) => call("run", task),
  parallel: (tasks: unknown) => call("parallel", tasks),
  chain: (tasks: unknown) => call("chain", tasks),
  gate: (task: unknown, options?: unknown) => call("gate", task, options),
  ask: (question: unknown, options?: unknown) => call("ask", question, options),
});

let module: { default?: unknown; run?: unknown; timeoutMs?: unknown } | undefined;
try { module = await import(pathToFileURL(data.file).href); } // packaging: user code, loaded at runtime
catch (error) { port.postMessage({ kind: "error", error: `could not load: ${describe(error)}` }); }
if (module) {
  const main = typeof module.default === "function" ? module.default : module.run;
  if (typeof main !== "function") port.postMessage({ kind: "error", error: "it exports no default function (export default async function (wf) { ... })" });
  else {
    port.postMessage({ kind: "ready", timeoutMs: module.timeoutMs });
    try {
      const value = await (main as (api: typeof wf) => unknown)(wf);
      port.postMessage({ kind: "done", output: typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2) ?? String(value) });
    } catch (error) { port.postMessage({ kind: "error", error: describe(error) }); }
  }
}
