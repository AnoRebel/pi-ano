// LSP checks for edit runs, after pi-subagents' watchdog (MIT, nicobailon; behaviour ported, no code imported):
// after a child edits files, the language servers for its changed files report diagnostics,
// which are appended to its report so the reviewer, acceptance gate and run report see them.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { filterOverrides } from "./diff.ts";
import { git } from "./workspace.ts";
import type { LspConfig, SubAgent } from "./types.ts";

/** Languages with a default server; `lsp.servers.<language>` replaces the command or turns it off. */
export const LANGUAGES = [
  { language: "typescript", command: ["typescript-language-server", "--stdio"], projectBin: true,
    ids: { ".ts": "typescript", ".tsx": "typescriptreact", ".mts": "typescript", ".cts": "typescript",
      ".js": "javascript", ".jsx": "javascriptreact", ".mjs": "javascript", ".cjs": "javascript" } as Record<string, string> },
  { language: "python", command: ["pyright-langserver", "--stdio"], projectBin: true, ids: { ".py": "python", ".pyi": "python" } as Record<string, string> },
  { language: "go", command: ["gopls"], projectBin: false, ids: { ".go": "go" } as Record<string, string> },
  { language: "rust", command: ["rust-analyzer"], projectBin: false, ids: { ".rs": "rust" } as Record<string, string> },
] as const;
export type Language = typeof LANGUAGES[number]["language"];
export const LANGUAGE_NAMES = LANGUAGES.map(entry => entry.language) as readonly string[];

/** pi-lens's published diagnostics for a file (`pilens:diagnostics`, full replace per file). */
export interface LensEntry { ts: number; diagnostics: { severity?: string; line?: number; col?: number; message?: string; tool?: string; ruleId?: string }[] }
export type LensLookup = (absolutePath: string) => LensEntry | undefined;

interface Diagnostic { path: string; line: number; column: number; severity: "error" | "warning"; source: string; code?: string; message: string }
interface Outcome { label: string; files: number; diagnostics: Diagnostic[]; problem?: string }

const MAX_MESSAGE = 300;
const GRACE_MS = 250;

function executable(file: string): boolean {
  try { if (!statSync(file).isFile()) return false; if (process.platform !== "win32") accessSync(file, constants.X_OK); return true; }
  catch { return false; }
}
/** A program name found in the project's node_modules/.bin (when allowed) or PATH; a path is taken as given. */
export function locate(program: string, root: string, projectBin: boolean): string | undefined {
  if (program.includes("/") || program.includes("\\")) return executable(program) ? program : undefined;
  const names = process.platform === "win32" ? [program, `${program}.cmd`, `${program}.exe`] : [program];
  const dirs = [...(projectBin ? [path.join(root, "node_modules", ".bin")] : []), ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean)];
  for (const dir of dirs) for (const name of names) if (executable(path.join(dir, name))) return path.join(dir, name);
  return undefined;
}

/** Each language's server as it would start here, or why it would not (for `/subagents doctor`). */
export function lspServers(root: string, config: LspConfig): { language: string; command?: string; args: string[]; note: string }[] {
  return LANGUAGES.map(entry => {
    const override = config.servers[entry.language];
    if (override === false) return { language: entry.language, args: [], note: "off in settings" };
    const [program, ...args] = override ?? entry.command;
    const command = locate(program!, root, entry.projectBin && !override);
    return command ? { language: entry.language, command, args, note: command } : { language: entry.language, args, note: `${program} not found` };
  });
}

/** Paths changed since `head` (committed, staged, unstaged and untracked), relative to the repository root. */
async function changedFiles(root: string, head: string, signal?: AbortSignal): Promise<string[]> {
  if (!/^[0-9a-f]{40,64}$/i.test(head)) return [];
  const overrides = await filterOverrides(root, signal);
  const tracked = await git(root, [...overrides, "diff", "--name-only", "--no-renames", "-z", head, "--"], signal);
  const untracked = await git(root, [...overrides, "ls-files", "--others", "--exclude-standard", "-z"], signal);
  return [...new Set([...tracked.split("\0"), ...untracked.split("\0")].filter(Boolean))];
}

const trim = (text: string) => { const flat = text.replace(/\s+/g, " ").trim(); return flat.length > MAX_MESSAGE ? `${flat.slice(0, MAX_MESSAGE - 1)}…` : flat; };

/** One language server over stdio: initialize, open the files, collect publishDiagnostics, then stop it. */
async function runServer(root: string, command: string, args: string[], targets: { rel: string; abs: string; id: string }[], timeoutMs: number, signal?: AbortSignal): Promise<Outcome> {
  const label = path.basename(command).replace(/\.(cmd|exe)$/i, "");
  const outcome: Outcome = { label, files: targets.length, diagnostics: [] };
  if (signal?.aborted) return outcome;
  // Its own process group on POSIX, so servers that start helpers (tsserver) go with it.
  const child = spawn(command, args, { cwd: root, stdio: "pipe", windowsHide: true, detached: process.platform !== "win32",
    env: { ...process.env, NO_COLOR: "1" }, shell: process.platform === "win32" && /\.cmd$/i.test(command) }) as ChildProcessWithoutNullStreams;
  let exited = false, buffer = Buffer.alloc(0), next = 1;
  const exit = new Promise<void>(resolve => { child.once("exit", () => { exited = true; resolve(); }); child.once("error", () => { exited = true; resolve(); }); });
  const pending = new Map<number, (value: unknown) => void>();
  const published = new Map<string, { severity?: number; source?: string; code?: unknown; message?: string; range?: { start?: { line?: number; character?: number } } }[]>();
  const uris = new Map(targets.map(target => [pathToFileURL(target.abs).href, target]));
  let allIn: () => void = () => {};
  const arrived = new Promise<void>(resolve => { allIn = resolve; });
  const send = (message: object) => {
    if (exited || !child.stdin.writable) return;
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  const request = (method: string, params: unknown) => new Promise(resolve => { const id = next++; pending.set(id, resolve); send({ id, method, params }); });
  child.stdin.on("error", () => {});
  child.stderr.resume();
  child.stdout.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(/content-length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1] ?? NaN);
      if (!Number.isFinite(length)) { buffer = buffer.subarray(end + 4); continue; }
      if (buffer.length < end + 4 + length) return;
      let message: { id?: number; method?: string; params?: { uri?: string; diagnostics?: unknown; items?: unknown[] }; result?: unknown };
      try { message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString()); } catch { message = {}; }
      buffer = buffer.subarray(end + 4 + length);
      if (message.method === "textDocument/publishDiagnostics" && typeof message.params?.uri === "string" && Array.isArray(message.params.diagnostics)) {
        if (uris.has(message.params.uri)) published.set(message.params.uri, message.params.diagnostics);
        if ([...uris.keys()].every(uri => published.has(uri))) allIn();
      } else if (message.method && message.id !== undefined) {
        // Servers wait on their own requests (configuration, progress, registration): answer with defaults.
        send({ id: message.id, result: message.method === "workspace/configuration" ? (message.params?.items ?? []).map(() => null) : null });
      } else if (message.id !== undefined) { pending.get(message.id)?.(message.result); pending.delete(message.id); }
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = () => {};
  const stop = new Promise<"timeout" | "aborted">(resolve => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
    onAbort = () => resolve("aborted");
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  const work = (async () => {
    const rootUri = pathToFileURL(root).href;
    await request("initialize", { processId: process.pid, rootUri, workspaceFolders: [{ uri: rootUri, name: path.basename(root) || "workspace" }],
      capabilities: { textDocument: { publishDiagnostics: { relatedInformation: false } }, workspace: { configuration: true, workspaceFolders: true } } });
    send({ method: "initialized", params: {} });
    for (const [uri, target] of uris) {
      const text = readFileSync(target.abs, "utf8");
      send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId: target.id, version: 1, text } } });
      send({ method: "textDocument/didSave", params: { textDocument: { uri }, text } });
    }
    await arrived;
    return "ok" as const;
  })();
  const result = await Promise.race([work, stop, exit.then(() => "exited" as const)]).catch(() => "failed" as const);
  clearTimeout(timer);
  signal?.removeEventListener("abort", onAbort);
  for (const [uri, list] of published) {
    const target = uris.get(uri)!;
    for (const item of list) {
      if (item.severity !== 1 && item.severity !== 2 || typeof item.message !== "string") continue;
      outcome.diagnostics.push({ path: target.rel, line: (item.range?.start?.line ?? 0) + 1, column: (item.range?.start?.character ?? 0) + 1,
        severity: item.severity === 1 ? "error" : "warning", source: item.source || label, ...(item.code !== undefined ? { code: String(item.code) } : {}), message: trim(item.message) });
    }
  }
  const missing = targets.length - published.size;
  if (result === "timeout") outcome.problem = `${label}: timed out after ${timeoutMs} ms; ${missing} file${missing === 1 ? "" : "s"} not checked`;
  else if (result !== "ok" && result !== "aborted") outcome.problem = `${label}: ${result === "exited" ? "exited early" : "failed"}; ${missing} file${missing === 1 ? "" : "s"} not checked`;
  await shutdown(child, exited ? undefined : result === "ok" ? request : undefined, exit);
  return outcome;
}

/** Ask politely when the server is healthy, then terminate; never waits more than a moment. */
async function shutdown(child: ChildProcessWithoutNullStreams, request: ((method: string, params: unknown) => Promise<unknown>) | undefined, exit: Promise<void>): Promise<void> {
  const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms).unref?.());
  if (request) {
    await Promise.race([request("shutdown", null), wait(GRACE_MS)]);
    try { child.stdin.write(`Content-Length: 33\r\n\r\n{"jsonrpc":"2.0","method":"exit"}`); } catch { /* Already gone. */ }
    await Promise.race([exit, wait(GRACE_MS)]);
  }
  const kill = (sig: NodeJS.Signals) => {
    try { if (process.platform !== "win32" && child.pid) process.kill(-child.pid, sig); else child.kill(sig); } catch { /* Already gone. */ }
  };
  kill("SIGTERM"); // The group too: helpers a server started do not outlive it.
  await Promise.race([exit, wait(GRACE_MS)]);
  kill("SIGKILL");
  child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy();
}

/**
 * The diagnostics block for an edit run's changes since `head`, or "" when there is nothing to say
 * (off, no Git baseline, no changed source files, no server found). Never throws for server trouble.
 */
export async function lspReport(root: string, head: string | undefined, config: LspConfig, signal?: AbortSignal, lens?: LensLookup): Promise<string> {
  if (!config.enabled || !head || signal?.aborted) return "";
  const changed = await changedFiles(root, head, signal).catch(() => [] as string[]);
  const servers = lspServers(root, config);
  const groups = new Map<string, { rel: string; abs: string; id: string }[]>();
  let over = 0, count = 0;
  for (const rel of changed) {
    const abs = path.resolve(root, rel);
    const entry = LANGUAGES.find(language => path.extname(rel).toLowerCase() in language.ids);
    if (!entry || config.servers[entry.language] === false) continue;
    try { if (!statSync(abs).isFile()) continue; } catch { continue; } // Deleted files have nothing to check.
    if (++count > config.maxFiles) { over++; continue; }
    const list = groups.get(entry.language) ?? [];
    list.push({ rel, abs, id: entry.ids[path.extname(rel).toLowerCase()]! });
    groups.set(entry.language, list);
  }
  const outcomes: Outcome[] = [];
  const fromLens: Outcome = { label: "pi-lens", files: 0, diagnostics: [] };
  const jobs: Promise<Outcome>[] = [];
  for (const [language, targets] of groups) {
    const left = targets.filter(target => {
      const entry = lens?.(target.abs);
      if (!entry || entry.ts < statSync(target.abs).mtimeMs) return true;
      fromLens.files++;
      for (const item of entry.diagnostics) {
        if (item.severity !== "error" && item.severity !== "warning") continue;
        fromLens.diagnostics.push({ path: target.rel, line: item.line ?? 1, column: item.col ?? 1, severity: item.severity,
          source: item.tool ?? "pi-lens", ...(item.ruleId ? { code: item.ruleId } : {}), message: trim(item.message ?? "") });
      }
      return false;
    });
    const server = servers.find(entry => entry.language === language);
    if (left.length && server?.command) jobs.push(runServer(root, server.command, server.args, left, config.timeoutMs, signal));
  }
  if (fromLens.files) outcomes.push(fromLens);
  outcomes.push(...await Promise.all(jobs));
  if (signal?.aborted || !outcomes.length) return "";
  return format(outcomes, config.maxDiagnostics, over);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
function format(outcomes: Outcome[], max: number, over: number): string {
  const all = outcomes.flatMap(outcome => outcome.diagnostics).sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
  const files = outcomes.reduce((sum, outcome) => sum + outcome.files, 0);
  const errors = all.filter(item => item.severity === "error").length, warnings = all.length - errors;
  const counts = [errors && plural(errors, "error"), warnings && plural(warnings, "warning")].filter(Boolean).join(", ");
  const lines = ["## LSP diagnostics",
    `${counts || "No errors or warnings"} in ${plural(files, "changed file")} (${outcomes.map(outcome => outcome.label).join(", ")}).`,
    ...all.slice(0, max).map(item => `- ${item.path}:${item.line}:${item.column} ${item.severity}${item.code ? ` ${item.code}` : ""} ${item.source}: ${item.message}`),
    ...(all.length > max ? [`${all.length - max} more not shown.`] : []),
    ...outcomes.flatMap(outcome => outcome.problem ? [outcome.problem + "."] : []),
    ...(over ? [`${plural(over, "more changed file")} not checked (lsp.maxFiles).`] : []),
  ];
  return lines.join("\n");
}

/** Appends the diagnostics block to each report the sub-agent returns; a failed check never fails the run. */
export function withDiagnostics(subAgent: SubAgent, collect: () => Promise<string>): SubAgent {
  const prompt = subAgent.prompt.bind(subAgent);
  subAgent.prompt = async message => {
    const result = await prompt(message);
    const block = await collect().catch(() => "");
    return block ? { ...result, report: `${result.report}\n\n${block}` } : result;
  };
  return subAgent;
}
