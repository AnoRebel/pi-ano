/**
 * Sub-agents run by an external agent over the Agent Client Protocol (ACP): JSON-RPC 2.0, one
 * message per line, on the child's stdio. `initialize`, then `session/new` (or `session/load` to
 * resume), then `session/prompt` per turn; `session/update` notifications become the run's
 * transcript, cards and activity. The client offers no `fs` or `terminal` capability, so the agent
 * does its own file and shell work; each `session/request_permission` goes to the person, or is
 * denied when no one can answer. Nothing is ever allowed automatically.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { conversationText } from "./conversation.ts";
import { captureHead } from "./diff.ts";
import { locate } from "./lsp.ts";
import { formatMessage } from "./transcript.ts";
import { createWorktree } from "./worktree.ts";
import type { AcpAgent, ContextEstimate, FailureKind, PreparedTask, Profile, RunContext, SubAgent, Task, Usage, WorktreeInfo } from "./types.ts";

const MAX_LINE = 4 * 1024 * 1024;
const MAX_TEXT = 1024 * 1024;
const MAX_TOOL_OUTPUT = 16384;
const STARTUP_MS = 120_000;
const GRACE_MS = 1000;
/** Tool kinds a read-only (inspect) run never gets permission for. */
/** How often a run goes on after its agent ended the turn over a refused permission. */
const MAX_REFUSALS = 3;
const FILE_KINDS = ["edit", "delete", "move"];
const WRITE_KINDS = [...FILE_KINDS, "execute"];

/** Asks the person to pick one of `options`; absent where no one can answer. */
export type Approve = (question: string, options: string[], signal: AbortSignal) => Promise<string>;
export interface AcpOptions {
  name: string;
  agent: AcpAgent;
  task: Task;
  profile: Profile;
  cwd: string;
  workspace: string;
  worktree?: WorktreeInfo;
  approve?: Approve;
}

const BOUNDARY = "You are a sub-agent started by another coding agent (Pi); no person reads this conversation. Do only the task below, "
  + "stay in your working directory, and end with your report as your final message. Do not claim checks passed without evidence.";
const READ_ONLY = "This task is read-only: do not create, edit, move or delete files, and do not run commands that change anything. Use your file reading and search tools rather than the shell: here a shell command that needs permission is refused, and that may end your turn.";

/** The program of an ACP agent's command, found on PATH (or as given), else a clear error. */
export function acpProgram(name: string, agent: AcpAgent, cwd: string): string {
  const program = locate(agent.command[0]!, cwd, false);
  if (!program) throw new Error(`ACP agent '${name}': '${agent.command[0]}' was not found${agent.command[0]!.includes("/") ? "" : " on PATH"}; install it or fix acp.${name}.command in subagents.json`);
  return program;
}

interface ConfigOption { id: string; name?: string; category?: string; options: { value: string; name?: string }[] }
const readOptions = (raw: unknown): ConfigOption[] => (Array.isArray(raw) ? raw : []).flatMap(item => {
  const entry = record(item);
  if (typeof entry.id !== "string") return [];
  // A select's options may be flat or in groups ({ group, options: [...] }).
  const flat = (Array.isArray(entry.options) ? entry.options : []).flatMap(choice => {
    const c = record(choice);
    return Array.isArray(c.options) ? c.options.map(record) : [c];
  }).filter(c => typeof c.value === "string").map(c => ({ value: c.value as string, ...(typeof c.name === "string" ? { name: c.name } : {}) }));
  return [{ id: entry.id, ...(typeof entry.name === "string" ? { name: entry.name } : {}), ...(typeof entry.category === "string" ? { category: entry.category } : {}), options: flat }];
});

/**
 * Matches wanted settings (key: option id or category, such as `model` or `thought_level`) to the
 * agent's session config options: an exact value, else a value or name ignoring case, else the only
 * one containing the text. Anything unmatched fails with what the agent offers.
 */
export function configChoices(raw: unknown, wanted: Record<string, string>, label: string, soft: ReadonlySet<string> = new Set()): { configId: string; value: string }[] {
  const offered = readOptions(raw);
  // Two keys can name one option (`effort` and the `thought_level` category): the later one wins.
  const chosen = new Map<string, string>();
  for (const [key, want] of Object.entries(wanted)) {
    const option = offered.find(o => o.id === key) ?? offered.find(o => o.category === key);
    if (!option && soft.has(key)) continue;
    if (!option) throw new Error(`${label} offers no '${key}' setting${offered.length ? ` (it has: ${offered.map(o => o.id).join(", ")})` : ""}; leave it out`);
    const values = option.options;
    const match = (text: string) => {
      const lower = text.toLowerCase();
      return values.find(v => v.value === text)
        ?? values.find(v => v.value.toLowerCase() === lower || v.name?.toLowerCase() === lower)
        ?? (() => { const some = values.filter(v => v.value.toLowerCase().includes(lower) || v.name?.toLowerCase().includes(lower)); return some.length === 1 ? some[0] : undefined; })();
    };
    // `anthropic/claude-haiku-4-5` (Pi's form) also matches by the part after the provider
    const hit = match(want) ?? (want.includes("/") ? match(want.slice(want.lastIndexOf("/") + 1)) : undefined);
    if (!hit && soft.has(key)) continue;
    if (!hit) throw new Error(`${label} has no ${option.name ?? option.id} '${want}'; choose one of: ${values.map(v => v.value).join(", ")}`);
    chosen.set(option.id, hit.value);
  }
  return [...chosen].map(([configId, value]) => ({ configId, value }));
}

export function prepareAcp(options: AcpOptions): PreparedTask {
  const { name, agent, task, profile } = options;
  // Fixed options from subagents.json, then the task's own model and thinking level.
  const wanted: Record<string, string> = {
    ...agent.options,
    ...(task.model ? { model: task.model } : {}),
    ...(task.thinking && task.thinking !== "off" ? { thought_level: task.thinking } : {}),
  };
  // A thinking level the agent lacks (Pi's `minimal`) is skipped; a model it lacks fails the run.
  const soft = new Set(task.thinking && !agent.options?.thought_level ? ["thought_level"] : []);
  acpProgram(name, agent, options.cwd);
  const limits = Object.fromEntries((["timeoutMs", "maxTurns", "maxTokens", "maxCostUsd"] as const)
    .filter(key => profile[key] !== undefined).map(key => [key, profile[key]]));
  const brief = [profile.prompt, BOUNDARY, profile.mode === "inspect" ? READ_ONLY : "", `Task:\n${task.task}`].filter(Boolean).join("\n\n");
  return {
    agent: profile.name, task: task.task, mode: profile.mode, cwd: options.cwd, workspace: options.workspace,
    model: `acp/${name}`, thinking: profile.thinking ?? "off", spec: task, limits, ...(options.worktree ? { worktree: options.worktree } : {}),
    validate: () => { acpProgram(name, agent, options.cwd); },
    async start(context, resumeFrom) {
      context.signal.throwIfAborted();
      const program = acpProgram(name, agent, options.cwd);
      if (options.worktree) await createWorktree(options.worktree, context.signal);
      if (resumeFrom && !resumeFrom.sessionId) throw new Error("Resume requires the saved ACP session identity");
      const head = resumeFrom ? resumeFrom.launchHead : await captureHead(options.workspace, context.signal);
      context.baseline?.(head);
      const file = resumeFrom?.sessionPath ?? path.join(context.directory, "transcript", `${new Date().toISOString().replace(/[:.]/g, "-")}_${randomUUID()}.jsonl`);
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      // The environment Pi has plus what the user configured for this agent; nothing else is added.
      const child = spawn(program, agent.command.slice(1), {
        cwd: options.cwd, env: { ...process.env, ...agent.env }, stdio: "pipe",
        // Its own process group, so stopping it also stops what it started.
        detached: process.platform !== "win32",
      });
      const session = connect({ ...options, child, file, context, brief, wanted, soft });
      context.own(session.subAgent);
      context.transcript(file);
      await session.open(resumeFrom?.sessionId);
      return session.subAgent;
    },
  };
}

interface Pending { method: string; resolve(value: unknown): void; reject(error: Error): void }
type Message = { jsonrpc?: string; id?: number | string | null; method?: string; params?: unknown; result?: unknown; error?: { code?: number; message?: string } };

/** Newline-delimited JSON-RPC 2.0 over a child's stdio, with bounded lines. */
class Rpc {
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  private buffer = "";
  private stderr = "";
  closed?: Error;
  readonly exited: Promise<void>;
  constructor(private readonly child: ChildProcessWithoutNullStreams, private readonly label: string,
    private readonly handlers: { request(method: string, params: unknown): Promise<unknown>; notify(method: string, params: unknown): void }) {
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdin.on("error", () => { /* EPIPE after exit: the exit handler reports it. */ });
    child.stdout.on("data", (chunk: string) => this.data(chunk));
    child.stderr.on("data", (chunk: string) => { this.stderr = (this.stderr + chunk).slice(-2000); });
    this.exited = new Promise(resolve => {
      child.once("error", error => { this.close(new Error(`${label} could not start: ${error.message}`)); resolve(); });
      child.once("exit", (code, signal) => {
        const tail = this.stderr.trim().split("\n").slice(-5).join("\n");
        this.close(new Error(`${label} exited (${code ?? signal})${tail ? `: ${conversationText(tail, 1000)}` : ""}`));
        resolve();
      });
    });
  }
  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed);
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.send({ id, method, params });
    });
  }
  notify(method: string, params: unknown): void { if (!this.closed) this.send({ method, params }); }
  private send(message: Message): void {
    try { this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`); } catch { /* As above. */ }
  }
  close(error: Error): void {
    this.closed ??= error;
    for (const pending of this.pending.values()) pending.reject(this.closed);
    this.pending.clear();
  }
  private data(chunk: string): void {
    this.buffer += chunk;
    let index: number;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) this.receive(line);
    }
    if (this.buffer.length > MAX_LINE) {
      this.buffer = "";
      this.close(new Error(`${this.label} sent a line over ${MAX_LINE} bytes`));
      kill(this.child, "SIGKILL");
    }
  }
  private receive(line: string): void {
    let message: Message;
    try { message = JSON.parse(line); } catch { return; /* Not protocol output (a stray log line). */ }
    if (!message || typeof message !== "object") return;
    if (typeof message.method === "string") {
      if (message.id === undefined || message.id === null) { try { this.handlers.notify(message.method, message.params); } catch { /* A bad update never breaks the run. */ } return; }
      const id = message.id;
      this.handlers.request(message.method, message.params).then(
        result => this.send({ id, result: result ?? null }),
        (error: Error & { code?: number }) => this.send({ id, error: { code: error.code ?? -32603, message: error.message } }),
      );
      return;
    }
    const pending = typeof message.id === "number" ? this.pending.get(message.id) : undefined;
    if (!pending) return;
    this.pending.delete(message.id as number);
    if (message.error) {
      const code = message.error.code;
      pending.reject(new Error(`${this.label} ${pending.method} failed: ${String(message.error.message ?? "error").slice(0, 2000)}${code === -32000 ? " (sign in with the agent's own CLI first)" : ""}`));
    } else pending.resolve(message.result);
  }
}

function kill(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try { if (child.pid && process.platform !== "win32") { process.kill(-child.pid, signal); return; } } catch { /* Fall back to the child alone. */ }
  try { child.kill(signal); } catch { /* Gone. */ }
}

const delay = (ms: number) => new Promise<void>(resolve => { const timer = setTimeout(resolve, ms); (timer as { unref?: () => void }).unref?.(); });
/** `work`, unless the signal aborts or (with `ms`) it takes too long. */
function bounded<T>(work: Promise<T>, signal: AbortSignal, ms?: number, what = ""): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = ms === undefined ? undefined : setTimeout(() => reject(new Error(`${what} did not answer within ${ms / 1000}s`)), ms);
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => { clearTimeout(timer); signal.removeEventListener("abort", abort); });
  });
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const short = (title: string) => title.slice(0, 80);
const count = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
/**
 * What makes a finished call the same as another. Agents differ: Claude Code rewrites a command's
 * `description` on every call, pi-acp sends a shell command only as the title, and a call that says
 * neither gets its id, so it never counts as a repeat.
 */
function callSignature(call: OpenCall, id: string): string {
  const { description: _, ...input } = record(call.input);
  const known = typeof input.command === "string" ? input : call.input;
  const what = hasInput(known) ? JSON.stringify(known) : call.title !== call.announced ? call.title : id;
  return createHash("sha1").update(what).digest("hex").slice(0, 12);
}
/** `announced`: the first title. `written`: the call is in the transcript. */
interface OpenCall { announced: string; title: string; kind: string; input: unknown; output: string; written: boolean }
const hasInput = (input: unknown): boolean => input != null && (typeof input !== "object" || Object.keys(input).length > 0);
function contentText(value: unknown): string {
  const block = record(value);
  if (block.type === "text" && typeof block.text === "string") return block.text;
  if (block.type === "resource_link" && typeof block.uri === "string") return block.uri;
  return "";
}
/** A tool call's content (text, diffs, terminals) as plain text. */
function toolText(update: Record<string, unknown>): string {
  const parts = Array.isArray(update.content) ? update.content.map(item => {
    const entry = record(item);
    if (entry.type === "content") return contentText(entry.content);
    if (entry.type === "diff") return `diff ${String(entry.path ?? "")}`;
    if (entry.type === "terminal") return `terminal ${String(entry.terminalId ?? "")}`;
    return "";
  }).filter(Boolean) : [];
  if (!parts.length && update.rawOutput !== undefined) parts.push(typeof update.rawOutput === "string" ? update.rawOutput : JSON.stringify(update.rawOutput));
  const text = parts.join("\n");
  return text.length > MAX_TOOL_OUTPUT ? `${text.slice(0, MAX_TOOL_OUTPUT)}\n[clipped]` : text;
}
const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

interface Connection extends AcpOptions { child: ChildProcessWithoutNullStreams; file: string; context: RunContext; brief: string; wanted: Record<string, string>; soft: ReadonlySet<string> }

function connect(options: Connection): { subAgent: SubAgent; open(resume?: string): Promise<void> } {
  const { child, context, name, profile } = options;
  const label = `ACP agent '${name}'`;
  let sessionId: string | undefined;
  let loadSession = false;
  let replaying = false;
  let settled = false;
  let failure: FailureKind | undefined;
  let toolErrors = 0;
  let refused = "", byRule = false;
  let stamp = 0;
  const queue: string[] = [];
  // Calls are written when they finish: agents announce them with no input or part of it, and send
  // the rest in later updates.
  const tools = new Map<string, OpenCall>();
  /** Files changed, without asking, in a run that is meant to be read-only. */
  const changed: string[] = [];
  let segment = { thinking: "", text: "", calls: [] as Record<string, unknown>[] };
  let lastText = "";
  // Usage the agent reported: cumulative totals win over per-turn sums.
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let measured = false, cumulative = false;
  let contextUsage: ContextEstimate = { tokens: null, contextWindow: null, percent: null };
  let turn: { request: Promise<unknown>; cancel: AbortController } | undefined;
  let permissions: Promise<unknown> = Promise.resolve();

  const time = () => (stamp = Math.max(Date.now(), stamp + 1));
  const write = (message: Record<string, unknown>) => {
    try { appendFileSync(options.file, `${JSON.stringify({ type: "message", id: randomUUID().slice(0, 8), timestamp: new Date().toISOString(), message })}\n`, { mode: 0o600 }); }
    catch { /* The transcript is evidence, not control. */ }
    const line = formatMessage(message);
    if (line) context.preview(line);
  };
  const flush = (stopReason: string) => {
    const content: Record<string, unknown>[] = [];
    if (segment.thinking) content.push({ type: "thinking", thinking: segment.thinking });
    if (segment.text) content.push({ type: "text", text: segment.text });
    content.push(...segment.calls);
    if (segment.text.trim()) lastText = segment.text;
    segment = { thinking: "", text: "", calls: [] };
    if (content.length) write({ role: "assistant", content, stopReason, api: "acp", provider: "acp", model: name, usage: ZERO, timestamp: time() });
  };
  const writeCall = (id: string) => {
    const call = tools.get(id);
    if (!call || call.written) return;
    call.written = true;
    segment.calls.push({ type: "toolCall", id, name: short(call.title), arguments: record(call.input) });
  };
  const append = (key: "text" | "thinking", value: string) => {
    if (value && segment[key].length < MAX_TEXT) segment[key] = (segment[key] + value).slice(0, MAX_TEXT);
  };
  const publish = () => {
    try { context.telemetry?.({ pid: child.pid ?? process.pid, ...(sessionId ? { sessionId } : {}), contextUsage, ...(measured ? { usage: { ...usage } } : {}) }); }
    catch { /* Display only. */ }
  };
  const progress = () => { const call = [...tools.values()].at(-1); context.progress(call && short(call.title)); };
  const finishTool = (id: string, update: Record<string, unknown>) => {
    const call = tools.get(id)!, title = short(call.title);
    writeCall(id);
    flush("toolUse");
    tools.delete(id);
    // Judged here, not at the start: only now is the input complete.
    try { context.activity?.("tool", `${short(call.announced)}:${callSignature(call, id)}`); } catch { /* The guard never breaks the run. */ }
    const failed = update.status === "failed";
    if (failed) toolErrors++;
    else if (profile.mode === "inspect" && FILE_KINDS.includes(call.kind)) changed.push(title);
    write({ role: "toolResult", toolCallId: id, toolName: title, content: [{ type: "text", text: toolText(update) || call.output || String(update.status) }], isError: failed, timestamp: time() });
    progress();
  };

  const update = (params: unknown) => {
    const { sessionId: target, update: raw } = record(params);
    if (replaying || target !== sessionId) return;
    const update = record(raw);
    switch (update.sessionUpdate) {
      case "agent_message_chunk": append("text", contentText(update.content)); break;
      case "agent_thought_chunk": append("thinking", contentText(update.content)); break;
      case "tool_call": {
        const id = String(update.toolCallId ?? randomUUID());
        const title = String(update.title || update.kind || "tool");
        tools.set(id, { announced: title, title, kind: String(update.kind ?? ""), input: update.rawInput, output: "", written: false });
        flush("toolUse");
        progress();
        if (update.status === "completed" || update.status === "failed") finishTool(id, update);
        break;
      }
      case "tool_call_update": {
        const id = String(update.toolCallId);
        const call = tools.get(id);
        if (!call) break;
        if (hasInput(update.rawInput)) call.input = update.rawInput;
        if (typeof update.title === "string" && update.title) { call.title = update.title; progress(); }
        if (typeof update.kind === "string") call.kind = update.kind;
        // pi-acp streams a command's output here, for clients that draw terminals.
        const output = record(record(update._meta).terminal_output).data;
        if (typeof output === "string" && call.output.length < MAX_TOOL_OUTPUT) call.output = (call.output + output).slice(0, MAX_TOOL_OUTPUT);
        if (update.status === "completed" || update.status === "failed") finishTool(id, update);
        break;
      }
      case "plan": {
        const entries = Array.isArray(update.entries) ? update.entries.map(record) : [];
        const done = entries.filter(entry => entry.status === "completed").length;
        const next = entries.find(entry => entry.status !== "completed");
        context.preview(`plan  ${done}/${entries.length} done${next ? ` · ${String(next.content ?? "").slice(0, 200)}` : ""}`);
        break;
      }
      case "usage_update": {
        const used = count(update.used), size = count(update.size);
        if (used !== undefined && size) contextUsage = { tokens: used, contextWindow: size, percent: Math.min(100, used / size * 100) };
        const cost = record(update.cost);
        if (cost.currency === "USD" && count(cost.amount) !== undefined) { usage.cost = cost.amount as number; measured = true; }
        const total = record(update.cumulativeUsage);
        if (count(total.inputTokens) !== undefined) {
          Object.assign(usage, { input: count(total.inputTokens) ?? 0, output: count(total.outputTokens) ?? 0, cacheRead: count(total.cachedReadTokens) ?? 0, cacheWrite: count(total.cachedWriteTokens) ?? 0 });
          measured = cumulative = true;
        }
        publish();
        break;
      }
    }
  };

  const permission = async (params: unknown): Promise<unknown> => {
    const request = record(params);
    const call = record(request.toolCall ?? record(request.subject).toolCall);
    const offered = (Array.isArray(request.options) ? request.options : []).map(record).filter(option => typeof option.optionId === "string");
    const reject = offered.find(option => option.kind === "reject_once") ?? offered.find(option => String(option.kind).startsWith("reject"));
    const signal = AbortSignal.any([context.signal, ...(turn ? [turn.cancel.signal] : [])]);
    const cancelled = { outcome: { outcome: "cancelled" } };
    const denied = reject ? { outcome: { outcome: "selected", optionId: reject.optionId } } : cancelled;
    const title = conversationText(String(request.title ?? call.title ?? call.kind ?? "a tool call"), 200);
    const kind = typeof call.kind === "string" ? call.kind : "";
    const deny = (why: string) => { refused = `${title} (${why})`; byRule = why !== "denied by the person"; context.preview(`denied ${refused}`); return denied; };
    if (signal.aborted || !offered.length) return cancelled;
    if (profile.mode === "inspect" && WRITE_KINDS.includes(kind)) return deny("read-only run");
    if (options.agent.permissions === "deny") return deny("permissions: deny");
    if (!options.approve) return deny("no one can answer here");
    // Never "always": that would change the external agent's own settings beyond this run.
    const choices = offered.filter(option => option.kind !== "allow_always").map(option => ({ label: conversationText(String(option.name || option.kind), 80), option }));
    const labels = choices.map((choice, index) => choices.findIndex(other => other.label === choice.label) === index ? choice.label : `${choice.label} (${index + 1})`);
    if (!reject) labels.push("Deny");
    const input = call.rawInput === undefined ? "" : conversationText(JSON.stringify(call.rawInput), 600);
    const question = `${profile.name} (${name} via ACP) asks permission${kind ? ` to ${kind}` : ""}: ${title}${input ? `\n${input}` : ""}`;
    context.progress(`approval: ${title}`);
    try {
      const answer = await options.approve(question, labels, signal);
      if (signal.aborted) return cancelled;
      const chosen = choices[labels.indexOf(answer)]?.option;
      if (!chosen) return deny("denied by the person");
      context.preview(`${String(chosen.kind).startsWith("allow") ? "allowed" : "denied"} ${title}`);
      return { outcome: { outcome: "selected", optionId: chosen.optionId } };
    } catch {
      return signal.aborted ? cancelled : deny("no answer");
    } finally { progress(); }
  };

  const rpc = new Rpc(child, label, {
    request(method, params) {
      if (method === "session/request_permission") {
        // One dialog at a time per run.
        const next = permissions.then(() => permission(params));
        permissions = next.catch(() => {});
        return next;
      }
      return Promise.reject(Object.assign(new Error(`Method not found: ${method}`), { code: -32601 }));
    },
    notify(method, params) { if (method === "session/update") update(params); },
  });

  const cancelTurn = () => {
    if (!turn || turn.cancel.signal.aborted) return;
    turn.cancel.abort(new Error("cancelled"));
    if (sessionId) rpc.notify("session/cancel", { sessionId });
  };
  const onAbort = () => cancelTurn();
  context.signal.addEventListener("abort", onAbort, { once: true });

  const subAgent: SubAgent = {
    failure: () => failure,
    resumable: () => loadSession,
    evidence: () => ({ toolErrors, ...(measured ? { usage: { ...usage } } : {}) }),
    async prompt(message = options.brief) {
      context.signal.throwIfAborted();
      failure = undefined;
      queue.unshift(message);
      let report = "", retries = 0;
      try {
        while (queue.length) {
          const text = queue.shift()!;
          write({ role: "user", content: [{ type: "text", text }], timestamp: time() });
          lastText = refused = "";
          const request = rpc.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
          turn = { request, cancel: new AbortController() };
          const result = record(await bounded(request, context.signal));
          turn = undefined;
          const stop = result.stopReason;
          flush(stop === "cancelled" ? "aborted" : "stop");
          try { context.activity?.("turn"); } catch { /* As above. */ }
          const used = record(result.usage);
          if (!cumulative && count(used.inputTokens) !== undefined) {
            usage.input += count(used.inputTokens) ?? 0; usage.output += count(used.outputTokens) ?? 0;
            usage.cacheRead += count(used.cachedReadTokens) ?? 0; usage.cacheWrite += count(used.cachedWriteTokens) ?? 0;
            measured = true; publish();
          }
          if (stop === "refusal") { failure = "provider"; throw new Error(`${label} refused the request`); }
          // OpenCode ends its turn when a permission is refused; Claude Code carries on by itself.
          if (stop === "cancelled" && refused && byRule && !context.signal.aborted && retries++ < MAX_REFUSALS) {
            queue.unshift(`Refused: ${refused}. Do not try that again. Go on with the task without it, using your file reading and search tools, and end with your report.`);
            continue;
          }
          if (stop === "cancelled") throw new Error(`${label} cancelled the turn${refused ? ` after a refused permission: ${refused}` : ""}`);
          if (stop !== "end_turn") throw new Error(`${label} stopped: ${String(stop ?? "no stop reason")}`);
          report = lastText;
        }
      } catch (error) {
        for (const id of tools.keys()) writeCall(id);
        // `turn` stays set: abort() gives the agent a moment to finish cancelling it.
        flush(context.signal.aborted ? "aborted" : "error");
        failure ??= context.signal.aborted ? "cancelled" : "unknown";
        throw error;
      } finally { settled = true; }
      if (!report.trim()) throw new Error(`${label} finished without a report`);
      if (changed.length) report += `\n\n> Warning: this run was read-only, but ${name} changed files without asking: ${[...new Set(changed)].slice(0, 10).join(", ")}. Its own settings allow that.`;
      return { report, toolErrors };
    },
    // Steering waits for the current turn to end, then goes in as the next prompt; nothing is cut off.
    async steer(message) {
      if (settled || rpc.closed) throw new Error("Sub-agent settled; it cannot take more input");
      queue.push(message);
      return `Queued: ${name} gets it as its next prompt when the current turn ends`;
    },
    async followUp(message) { return subAgent.steer(message); },
    async abort() {
      const request = turn?.request;
      cancelTurn();
      if (request) await Promise.race([request.catch(() => {}), delay(GRACE_MS)]);
      turn = undefined;
    },
    async dispose() {
      context.signal.removeEventListener("abort", onAbort);
      rpc.close(new Error(`${label} was stopped`));
      try { child.stdin.end(); } catch { /* Gone. */ }
      kill(child, "SIGTERM");
      const exited = await Promise.race([rpc.exited.then(() => true), delay(1500).then(() => false)]);
      if (exited) return;
      kill(child, "SIGKILL");
      if (!await Promise.race([rpc.exited.then(() => true), delay(2000).then(() => false)])) throw new Error(`${label} (pid ${child.pid}) did not exit`);
    },
  };

  return {
    subAgent,
    async open(resume) {
      const signal = context.signal;
      const init = record(await bounded(rpc.request("initialize", {
        protocolVersion: 1,
        // No fs, no terminal: the agent reads, writes and runs commands itself.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "pi-ano-subagents", version: "1" },
      }), signal, STARTUP_MS, `${label} initialize`));
      loadSession = record(init.agentCapabilities).loadSession === true;
      if (resume) {
        if (!loadSession) throw new Error(`${label} cannot load saved sessions (no loadSession capability), so this run cannot resume; start a new run`);
        sessionId = resume;
        replaying = true; // The agent replays the conversation first; the transcript already has it.
        try { await bounded(rpc.request("session/load", { sessionId, cwd: options.cwd, mcpServers: [] }), signal, STARTUP_MS, `${label} session/load`); }
        finally { replaying = false; }
      } else {
        const created = record(await bounded(rpc.request("session/new", { cwd: options.cwd, mcpServers: [] }), signal, STARTUP_MS, `${label} session/new`));
        if (typeof created.sessionId !== "string" || !created.sessionId) throw new Error(`${label} session/new returned no session ID`);
        sessionId = created.sessionId;
        for (const choice of configChoices(created.configOptions, options.wanted, label, options.soft)) {
          await bounded(rpc.request("session/set_config_option", { sessionId, configId: choice.configId, value: choice.value }), signal, STARTUP_MS, `${label} session/set_config_option ${choice.configId}`);
        }
      }
      publish();
    },
  };
}
