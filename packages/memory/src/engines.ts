import { spawn } from "node:child_process";
import type { Engine } from "./consolidate.js";

/** Harness CLIs that read a prompt on stdin and print the answer. */
export const COMMAND_PRESETS = [
  { label: "Claude Code (haiku)", value: "claude -p --model haiku" },
  { label: "Codex", value: "codex exec -" },
  { label: "OpenCode", value: "opencode run" },
  { label: "Pi (print mode)", value: "pi -p" },
] as const;

/**
 * Splits a command template into argv without a shell: whitespace separates words, '…' is literal,
 * "…" allows \" and \\, and a backslash outside quotes escapes the next character. No variables, globs,
 * pipes or redirections exist, so nothing in the template or the prompt can run another program.
 */
export function splitCommand(template: string): string[] {
  const args: string[] = [];
  let current = "", quote: "'" | '"' | undefined, started = false;
  for (let i = 0; i < template.length; i++) {
    const ch = template[i]!;
    if (quote === "'") { if (ch === "'") quote = undefined; else current += ch; continue; }
    if (quote === '"') {
      if (ch === '"') quote = undefined;
      else if (ch === "\\" && (template[i + 1] === '"' || template[i + 1] === "\\")) current += template[++i];
      else current += ch;
      continue;
    }
    if (/\s/.test(ch)) { if (started) { args.push(current); current = ""; started = false; } continue; }
    started = true;
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "\\" && i + 1 < template.length) current += template[++i];
    else current += ch;
  }
  if (quote) throw new Error(`unterminated ${quote} quote in command`);
  if (started) args.push(current);
  return args;
}

const MAX_OUTPUT = 4 << 20;

/** Runs a command with `input` on stdin and returns its stdout; rejects on a non-zero exit, timeout or abort. */
export function runCommand(template: string, input: string, options: { timeoutMs: number; signal?: AbortSignal; cwd?: string; env?: NodeJS.ProcessEnv }): Promise<string> {
  const argv = splitCommand(template);
  if (!argv.length) return Promise.reject(new Error("no command configured"));
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) { reject(new Error("aborted")); return; }
    // Our own extension sees this marker in a child Pi and stays off, so it never captures the prompt.
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd: options.cwd, env: { ...(options.env ?? process.env), PI_ANO_MEMORY_CHILD: "1" }, stdio: ["pipe", "pipe", "pipe"], shell: false,
    });
    let stdout = "", stderr = "", settled = false, why = "";
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      if (error) reject(error); else resolve(stdout);
    };
    const kill = (reason: string) => {
      why = reason;
      try { child.kill("SIGTERM"); } catch { /* gone */ }
      setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } }, 2000).unref?.();
    };
    const abort = () => kill("aborted");
    const timer = setTimeout(() => kill(`timed out after ${Math.round(options.timeoutMs / 1000)}s`), options.timeoutMs);
    timer.unref?.();
    options.signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { if (stdout.length < MAX_OUTPUT) stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < 8192) stderr += chunk.toString("utf8"); });
    child.on("error", (error) => finish(new Error(`${argv[0]}: ${error.message}`)));
    child.on("close", (code) => {
      if (why) finish(new Error(`${argv[0]} ${why}`));
      else if (code !== 0) finish(new Error(`${argv[0]} exited ${code}${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-3).join(" ").slice(0, 300)}` : ""}`));
      else finish();
    });
    child.stdin.on("error", () => { /* the command closed stdin early; its exit code tells */ });
    child.stdin.end(input);
  });
}

export function commandEngine(template: string, timeoutMs: number, cwd?: string): Engine {
  return (system, user, signal) => runCommand(template, `${system}\n\n---\n\n${user}`, { timeoutMs, signal, ...(cwd ? { cwd } : {}) });
}

interface Registry {
  streamSimple?(model: unknown, context: unknown, options?: unknown): { result(): Promise<unknown> };
  complete?(model: unknown, context: unknown, options?: unknown): Promise<unknown>;
}

/** One call to a Pi model: streamSimple where the host has it (as pringled does), else complete. */
export function modelEngine(registry: Registry, model: unknown): Engine {
  return async (system, user, signal) => {
    const context = { systemPrompt: system, messages: [{ role: "user", content: [{ type: "text", text: user }], timestamp: Date.now() }] };
    const options = { maxTokens: 4000, signal };
    const message = (registry.streamSimple
      ? await registry.streamSimple(model, context, options).result()
      : await registry.complete!(model, context, options)) as { stopReason?: string; errorMessage?: string; content?: { type: string; text?: string }[] };
    if (message.stopReason === "error" || message.stopReason === "aborted") throw new Error(message.errorMessage ?? `model call ${message.stopReason}`);
    return (message.content ?? []).filter((part) => part.type === "text").map((part) => part.text ?? "").join("");
  };
}
