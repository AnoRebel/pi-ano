// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { getSupportedThinkingLevels, isRetryableAssistantError, type Api, type Model, type AssistantMessage } from "@earendil-works/pi-ai";
import {
  createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager,
  type AgentSession, type ContextUsage, type ModelRuntime, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { captureHead, diffTool } from "./diff.ts";
import { formatMessage } from "./transcript.ts";
import { registerLiveSession, type LiveSession } from "./conversation.ts";
import { measuredUsage } from "./usage.ts";
import { createWorktree } from "./worktree.ts";
import { FORK_NOTE, projectedBrief, type ForkSeed } from "./fork.ts";
import { memoryPrompt, readMemory, rememberTool } from "./memory.ts";
import { lspReport, withDiagnostics, type LensLookup } from "./lsp.ts";
import type { LspConfig, ContextEstimate, FailureKind, SubAgent, PreparedTask, Profile, ResumeFrom, RunContext, Task, TeamPort, Telemetry, Thinking, WorktreeInfo } from "./types.ts";

export function contextEstimate(usage: ContextUsage | undefined, window?: number): ContextEstimate {
  const limit = usage?.contextWindow ?? window;
  const contextWindow = limit !== undefined && Number.isFinite(limit) && limit > 0 ? limit : null;
  const known = contextWindow !== null && usage?.tokens !== null && usage?.tokens !== undefined
    && Number.isFinite(usage.tokens) && usage.tokens >= 0
    && usage.percent !== null && Number.isFinite(usage.percent) && usage.percent >= 0;
  return { tokens: known ? usage!.tokens : null, contextWindow, percent: known ? usage!.percent : null };
}

function publishTelemetry(context: RunContext, snapshot: Telemetry): void {
  try { context.telemetry?.(snapshot); } catch { /* Optional display observers never determine execution success. */ }
}

export const INSPECT_TOOLS = ["read", "grep", "find", "ls", "diff", "contact_agent"];
export const EDIT_TOOLS = [...INSPECT_TOOLS, "bash", "edit", "write"];
const QuestionParams = Type.Object({ message: Type.String({ minLength: 1, maxLength: 8192 }) }, { additionalProperties: false });
const NestedParams = Type.Object({
  tasks: Type.Array(Type.Object({
    task: Type.String({ minLength: 1, maxLength: 32768 }),
    mode: Type.Optional(Type.String({ enum: ["inspect", "edit"] })),
    template: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    role: Type.Optional(Type.String({ minLength: 1, maxLength: 16384 })),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    worktree: Type.Optional(Type.Boolean()),
  }, { additionalProperties: false }), { minItems: 1, maxItems: 4 }),
}, { additionalProperties: false });
/** Runs 1–4 nested tasks and returns their reports; the owner validates and admits them. */
export type Delegate = (tasks: unknown[], signal?: AbortSignal) => Promise<string>;
function nestedTool(delegate: Delegate): ToolDefinition<typeof NestedParams> {
  return {
    name: "subagent", label: "Sub-agent",
    description: "Delegate 1–4 independent tasks to fresh sub-agents and wait for their reports. Per task: mode inspect (read-only, default) or edit, and/or a template (scout, planner, worker, reviewer, oracle, delegate, researcher, or saved). Edit tasks in one Git repo need worktree:true. Use only for clearly separable work.",
    parameters: NestedParams,
    async execute(_id, args, signal) {
      return { content: [{ type: "text", text: await delegate(args.tasks, signal) }], details: undefined };
    },
  };
}
const DETACHED = `You run detached from the agent's session: it may be closed. contact_agent questions wait until it answers or your deadline passes. Tool calls that would need a person's approval are denied; when one is, note what was blocked in your report and carry on with what you can do.`;
const BOUNDARY = `You are a sub-agent, not the agent. Perform only your task. Do not resume other agents.
Use contact_agent for missing decisions; do not improvise around missing required safety policy or tools.
Your tools run with the host's OS permissions, not in a sandbox. Stay in your assigned workspace and scope.
Return your report normally. The host saves it; do not write a report file yourself or send a completion question.
Do not claim checks passed without evidence. The agent, not you, decides acceptance.`;
export function classifySessionFailure(session: AgentSession, signal: AbortSignal, fromMessage = 0): FailureKind {
  const last = session.messages.slice(fromMessage).filter((message): message is AssistantMessage => message.role === "assistant").at(-1);
  if (signal.aborted || last?.stopReason === "aborted") return "cancelled";
  if (last?.stopReason === "error") return isRetryableAssistantError(last) ? "transient_provider" : "provider";
  return "unknown";
}

export function contactAgentTool(context: RunContext): ToolDefinition<typeof QuestionParams> {
  return {
    name: "contact_agent", label: "Ask agent",
    description: "Ask the owning agent one material question and wait for its reply. Not for routine progress or completion. Cancellation/deadline ends the wait.",
    parameters: QuestionParams,
    async execute(_id, args, signal) {
      return { content: [{ type: "text", text: await context.ask(args.message, signal) }], details: undefined };
    },
  };
}

const MessageParams = Type.Object({
  to: Type.Optional(Type.String({ minLength: 1, maxLength: 64, description: "agent (default), parent, siblings, a run ID or a run name" })),
  text: Type.String({ minLength: 1, maxLength: 4000 }),
}, { additionalProperties: false });
const BoardParams = Type.Object({
  key: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  text: Type.Optional(Type.String({ maxLength: 8000 })),
}, { additionalProperties: false });
/** Mid-run messages to the agent or other runs; delivery does not wait for a reply. */
export function teamTools(team: TeamPort): ToolDefinition[] {
  const message: ToolDefinition<typeof MessageParams> = {
    name: "message", label: "Message",
    description: "Send a short message without waiting: to the agent (default), parent, siblings, or a run by ID or name. For findings others need now; your final report still goes in your reply. Replies arrive as messages.",
    parameters: MessageParams,
    async execute(_id, args) { return { content: [{ type: "text", text: team.send(args.to ?? "agent", args.text) }], details: undefined }; },
  };
  const board: ToolDefinition<typeof BoardParams> = {
    name: "board", label: "Board",
    description: "Shared notes for your batch or chain: key+text writes, key reads, nothing lists.",
    parameters: BoardParams,
    async execute(_id, args) { return { content: [{ type: "text", text: team.board(args.key, args.text) }], details: undefined }; },
  };
  return [message, board] as unknown as ToolDefinition[];
}

export interface NativeOptions {
  agentDir: string;
  runtime: ModelRuntime;
  checkAuth(model: Model<Api>, signal?: AbortSignal): boolean | Promise<boolean>;
  task: Task;
  profile: Profile;
  cwd: string;
  workspace: string;
  agentModel?: string;
  agentThinking: Thinking;
  scopedModels(): readonly string[];
  /** Policy carriers the owner requires in every child (automode's relay and gate); their tools join the mode's. */
  extensions?: readonly string[];
  /** Nested delegation, offered while the depth limit allows and the profile's tools include it. */
  delegate?: Delegate;
  /** Worktree to create at start; cwd and workspace then point inside it. */
  worktree?: WorktreeInfo;
  /** Directory whose project settings apply (the original cwd for a worktree task). */
  settingsCwd?: string;
  /** context: "fork": the agent's conversation to start from. */
  fork?: ForkSeed;
  /** Skill files or folders the child loads. */
  skills?: readonly string[];
  /** The agent keeps notes here across runs (`memory: true`). */
  memoryFile?: string;
  /** Runs in a detached runner: no one may be there to answer or approve. */
  detached?: boolean;
  /** Edit runs: language-server diagnostics of the changed files are appended to each report. */
  lsp?: LspConfig;
  lens?: LensLookup;
}

/** The mode's tools, narrowed by a profile's `tools` list; contact_agent always stays. */
export function modeTools(profile: Pick<Profile, "mode" | "tools">): string[] {
  const all = profile.mode === "edit" ? EDIT_TOOLS : INSPECT_TOOLS;
  return profile.tools ? all.filter(tool => tool === "contact_agent" || profile.tools!.includes(tool)) : [...all];
}

/** Model and policy resolution happens before the manager admits any batch member. */
export function prepareNative(options: NativeOptions): PreparedTask {
  const { runtime, task, profile } = options;
  const name = task.model ?? profile.model ?? options.agentModel;
  if (!name) throw new Error("No model selected; configure the agent or profile");
  const separator = name.indexOf("/");
  if (separator < 1) throw new Error(`Exact native model '${name}' is unavailable; no aliases, virtual models, or fallback`);
  const thinking = task.thinking ?? profile.thinking ?? options.agentThinking;
  // Pin identity/thinking, not a launch-time catalog or authentication snapshot.
  const resolve = () => {
    const model = runtime.getPhysicalModel(name.slice(0, separator), name.slice(separator + 1));
    if (!model) throw new Error(`Exact native model '${name}' is unavailable; no aliases, virtual models, or fallback`);
    const scope = options.scopedModels();
    if (scope.length && !scope.includes(name)) throw new Error(`Model '${name}' is outside the agent's model scope`);
    const supportedThinking = getSupportedThinkingLevels(model);
    if (!supportedThinking.includes(thinking)) throw new Error(`Thinking level '${thinking}' is unsupported by ${name}; supported levels: ${supportedThinking.join(", ")}; set an explicit supported level on the task or profile`);
    return model;
  };
  resolve();
  const validate = async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const model = resolve();
    const available = await options.checkAuth(model, signal);
    signal?.throwIfAborted();
    const current = resolve(); // Auth checks can yield; scope/catalog may have changed meanwhile.
    if (!available) throw new Error(`Model '${name}' is unavailable with the configured authentication or credential permissions`);
    return current;
  };
  // No extension discovery is allowed; only trusted global/project instruction
  // files and ordinary Pi settings are inherited. This manager never writes them.
  const disk = SettingsManager.create(options.settingsCwd ?? options.cwd, options.agentDir, { projectTrusted: true });
  const errors = disk.drainErrors();
  if (errors.length) throw new Error(`Cannot load Pi settings: ${errors.map(error => error.error.message).join("; ")}`);
  const settings = SettingsManager.inMemory({
    ...disk.getSettings(), packages: [], extensions: [], skills: [], prompts: [], themes: [],
    cacheWarming: "off", enableSkillCommands: false,
  }, { projectTrusted: true });
  const limits = Object.fromEntries((["timeoutMs", "maxTurns", "maxTokens", "maxCostUsd"] as const)
    .filter(key => profile[key] !== undefined).map(key => [key, profile[key]]));
  const delegate = options.delegate && (!profile.tools || profile.tools.includes("subagent")) ? options.delegate : undefined;
  const fork = options.fork;
  const brief = fork?.kind === "projection" ? projectedBrief(fork, task.task) : task.task;
  return {
    agent: profile.name, task: task.task, cwd: options.cwd, workspace: options.workspace, model: name, thinking, mode: profile.mode,
    spec: task, limits, ...(options.worktree ? { worktree: options.worktree } : {}), ...(fork ? { forked: fork.kind } : {}),
    validate: async signal => { await validate(signal); },
    async start(context, resumeFrom?: ResumeFrom) {
      context.signal.throwIfAborted();
      if (options.worktree) await createWorktree(options.worktree, context.signal);
      if (!resumeFrom) publishTelemetry(context, { pid: process.pid, contextUsage: contextEstimate(undefined, resolve().contextWindow) });
      if (resumeFrom) {
        if (!resumeFrom.sessionId) throw new Error("Resume requires the saved native session identity");
        let info;
        try { info = await stat(resumeFrom.sessionPath); }
        catch { throw new Error("Resume requires the saved transcript; it is missing"); }
        if (!info.isFile() || info.size < 1) throw new Error("Resume requires the saved transcript; it is missing");
      }
      // On resume the head is the original launch baseline; the manager keeps the first report.
      const head = resumeFrom ? resumeFrom.launchHead : await captureHead(options.workspace, context.signal);
      context.baseline?.(head);
      const required = options.extensions ?? [];
      const notes = options.memoryFile ? memoryPrompt(await readMemory(options.memoryFile)) : undefined;
      const loader = new DefaultResourceLoader({
        cwd: options.cwd, agentDir: options.agentDir, settingsManager: settings,
        // No user extensions: only the carriers the owning session requires and those the agent lists.
        additionalExtensionPaths: [...required],
        ...(options.skills?.length ? { additionalSkillPaths: [...options.skills] } : {}),
        noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
        // Role text first; the host boundary keeps the last word.
        appendSystemPromptOverride: inherited => [...inherited, ...(profile.prompt ? [profile.prompt] : []),
          ...(notes ? [notes] : []), ...(fork ? [FORK_NOTE] : []), ...(options.detached ? [DETACHED] : []), BOUNDARY],
      });
      await loader.reload();
      context.signal.throwIfAborted();
      const loaded = loader.getExtensions();
      if (loaded.extensions.length !== required.length || loaded.errors.length) {
        throw new Error(`Sub-agent loaded unexpected extensions or extension errors${loaded.errors.length ? `: ${loaded.errors.map(error => error.error).join("; ")}` : ""}`);
      }
      const team = context.team ? teamTools(context.team) : [];
      const remember = options.memoryFile ? [rememberTool(options.memoryFile)] : [];
      const tools = [...modeTools(profile), ...team.map(tool => tool.name), ...remember.map(tool => tool.name), ...(delegate ? ["subagent"] : []), ...new Set(loaded.extensions.flatMap(extension => [...extension.tools.keys()]))];
      // Snapshot plain model metadata so even an in-place catalog edit cannot change this attempt.
      const model = structuredClone(await validate(context.signal));
      const { session } = await createAgentSession({
        cwd: options.cwd, agentDir: options.agentDir, modelRuntime: runtime, model, thinkingLevel: thinking,
        settingsManager: settings, resourceLoader: loader, tools,
        customTools: [diffTool(options.workspace, head), contactAgentTool(context), ...team, ...remember as unknown as ToolDefinition[], ...(delegate ? [nestedTool(delegate)] : [])],
        sessionManager: resumeFrom
          ? SessionManager.open(resumeFrom.sessionPath, path.dirname(resumeFrom.sessionPath), options.cwd)
          : seeded(SessionManager.create(options.cwd, path.join(context.directory, "transcript")), fork),
      });
      let verified = !resumeFrom;
      const subAgent = wrapSession(session, brief, context, () => verified);
      const lsp = options.lsp;
      if (lsp?.enabled && profile.mode === "edit") withDiagnostics(subAgent, () => lspReport(options.workspace, head, lsp, context.signal, options.lens));
      context.own(subAgent);
      if (resumeFrom) {
        const file = session.sessionManager.getSessionFile();
        if (!file || path.resolve(file) !== path.resolve(resumeFrom.sessionPath)) {
          throw new Error("Resumed session did not reopen the saved transcript");
        }
        if (session.sessionId !== resumeFrom.sessionId) throw new Error("Resumed session identity changed");
        verified = true;
      }
      context.signal.throwIfAborted();
      // onError may fire outside the bindExtensions stack; record, then throw here.
      let bindError: Error | undefined;
      await session.bindExtensions({ mode: "print", onError: error => { bindError ??= new Error(`Sub-agent runtime error: ${error.error}`); } });
      if (bindError) throw bindError;
      context.signal.throwIfAborted();
      if (session.model?.provider !== model.provider || session.model.id !== model.id || session.thinkingLevel !== thinking) throw new Error("Sub-agent model/thinking changed during startup");
      const active = session.getActiveToolNames();
      if (active.length !== tools.length || tools.some(tool => !active.includes(tool))) throw new Error("Sub-agent tool set does not match the declared capability mode");
      const file = session.sessionManager.getSessionFile();
      if (!file) throw new Error("Sub-agent transcript file is unavailable");
      context.transcript(file);
      return subAgent;
    },
  };
}

/** A forked child's session starts with the agent's messages (native fork). */
function seeded(manager: SessionManager, fork: ForkSeed | undefined): SessionManager {
  if (fork?.kind !== "fork" || !fork.messages?.length) return manager;
  for (const message of fork.messages) manager.appendMessage(message as Parameters<SessionManager["appendMessage"]>[0]);
  return manager;
}

/** The prompt promise includes retries. A final SDK settlement is required too. */
export function wrapSession(session: AgentSession, task: string, context: RunContext, verified = () => true): SubAgent {
  let settled = false;
  let toolErrors = 0;
  let failure: FailureKind | undefined;
  let disposed = false;
  let refreshQueued = false;
  let accountingQueued = false;
  const statsUsage = (stats: ReturnType<AgentSession["getSessionStats"]>) => {
    const { tokens, cost } = stats;
    const usage = measuredUsage({ input: tokens.input, output: tokens.output, cacheRead: tokens.cacheRead, cacheWrite: tokens.cacheWrite, cost });
    // Empty SDK accumulators are not observations. A finalized assistant can legitimately report zero.
    return usage && (Object.values(usage).some(n => n > 0) || stats.assistantMessages > 0) ? usage : undefined;
  };
  if (verified() && !context.signal.aborted) publishTelemetry(context, {
    pid: process.pid, sessionId: session.sessionId,
    contextUsage: contextEstimate(undefined, session.model?.contextWindow),
  });
  // message_end is emitted BEFORE SDK persistence. Defer once so the estimate
  // sees finalized native context. Streaming deltas never schedule a scan.
  const refresh = (accounting: boolean) => {
    if (!verified() || !context.telemetry || disposed || context.signal.aborted) return;
    accountingQueued ||= accounting;
    if (refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      const accounting = accountingQueued;
      accountingQueued = false;
      if (!verified() || disposed || context.signal.aborted) return;
      let estimate: ContextEstimate | undefined;
      let usage;
      if (accounting) {
        try {
          const stats = session.getSessionStats();
          estimate = contextEstimate(stats.contextUsage, session.model?.contextWindow);
          usage = statsUsage(stats);
        } catch { /* Retain last-known accounting in the manager; context can still recover independently. */ }
      }
      if (!estimate) {
        try { estimate = contextEstimate(session.getContextUsage(), session.model?.contextWindow); }
        catch { estimate = contextEstimate(undefined, session.model?.contextWindow); }
      }
      publishTelemetry(context, { pid: process.pid, sessionId: session.sessionId, contextUsage: estimate, usage });
    });
  };
  const tools = new Map<string, string>();
  const unsubscribe = session.subscribe(event => {
    if (event.type === "message_end" || event.type === "turn_start" || event.type === "turn_end"
      || event.type === "compaction_end" || event.type === "agent_settled"
      || (event.type === "entry_appended" && event.entry.type === "context_edit")) {
      refresh(event.type === "turn_end" || event.type === "agent_settled" || event.type === "compaction_end");
    }
    if (event.type === "message_end") {
      const line = formatMessage(event.message);
      if (line) context.preview(line);
      return;
    }
    if (event.type === "agent_settled") { settled = true; return; }
    if (event.type === "turn_end") { try { context.activity?.("turn"); } catch { /* The guard never breaks the session. */ } return; }
    if (event.type === "tool_execution_start") {
      tools.set(event.toolCallId, event.toolName);
      try { context.activity?.("tool", `${event.toolName}:${createHash("sha1").update(JSON.stringify(event.args ?? null)).digest("hex").slice(0, 12)}`); } catch { /* As above. */ }
    }
    else if (event.type === "tool_execution_end") { tools.delete(event.toolCallId); if (event.isError) toolErrors++; }
    else return;
    context.progress([...tools.values()].at(-1));
  });
  // Viewers follow streaming messages and running tools through the transcript's live session.
  let file: string | undefined;
  try { file = session.sessionManager?.getSessionFile?.(); } catch { file = undefined; }
  const release = file ? registerLiveSession(file, session as unknown as LiveSession) : () => {};
  const abort = () => { void session.abort().catch(() => { /* Manager independently awaits and checks abort. */ }); };
  if (context.signal.aborted) abort(); // An already-aborted signal never fires a listener.
  else context.signal.addEventListener("abort", abort, { once: true });
  const evidence = () => {
    if (!verified()) return undefined;
    return { toolErrors, usage: statsUsage(session.getSessionStats()) };
  };
  return {
    evidence,
    failure: () => failure,
    async prompt(message = task) {
      context.signal.throwIfAborted();
      settled = false; // Settlement is this turn's contract, not process lifetime.
      failure = undefined;
      const before = session.messages.length;
      try {
        // Bypass prompt-template expansion/extension commands for a literal brief.
        await session.prompt(message, { expandPromptTemplates: false });
        context.signal.throwIfAborted();
        const last = session.messages.filter(message => message.role === "assistant").at(-1);
        if (!settled) throw new Error("SDK prompt returned without final settlement evidence");
        if (!last || last.stopReason === "error" || last.stopReason === "aborted") throw new Error(last?.errorMessage || "Sub-agent failed without a final assistant response");
        const report = session.getLastAssistantText();
        if (!report?.trim()) throw new Error("Sub-agent settled without a nonempty report");
        return { report, toolErrors }; // Final cleanup collects authoritative accounting after tools settle.
      } catch (error) {
        failure = classifySessionFailure(session, context.signal, before);
        throw error;
      }
    },
    steer: async message => {
      if (settled) throw new Error("Sub-agent settled; its session is being disposed and cannot process more input");
      return session.steer(message);
    },
    followUp: async message => {
      if (settled) throw new Error("Sub-agent settled; its session is being disposed and cannot process more input");
      return session.followUp(message);
    },
    abort: () => session.abort(),
    dispose() {
      disposed = true;
      release();
      context.signal.removeEventListener("abort", abort);
      unsubscribe();
      return session.dispose(); // The manager awaits teardown before confirming cleanup.
    },
  };
}
