// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
export type Thinking = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const satisfies readonly Thinking[];
export type Mode = "inspect" | "edit";
/** Run guard limits; an unset limit is off. */
export interface Limits { timeoutMs?: number; maxTurns?: number; maxTokens?: number; maxCostUsd?: number }
export interface Profile extends Limits {
  name: string;
  description: string;
  mode: Mode;
  model?: string;
  thinking?: Thinking;
  /** Narrows the mode's tools; `subagent` allows nesting. Undefined = every mode tool. */
  tools?: string[];
  /** Skills the child loads (paths, or names of skills the owning session has). */
  skills?: string[];
  /** Skills the child loads when this session has them; missing ones are skipped. */
  preferredSkills?: string[];
  /** Extra extension files the child loads (edit-mode agents only). */
  extensions?: string[];
  /** Keeps notes across runs: injected at start, appended with the `remember` tool. */
  memory?: boolean;
  /** Runs through this external agent (a key of `acp` in settings) instead of Pi. */
  acp?: string;
  prompt: string;
  source: string;
}
/** Tool input. Roles are not fixed: inline `role` instructions, a saved `template`, or both. */
export interface Task {
  task: string;
  mode?: Mode;
  role?: string;
  template?: string;
  /** Human label such as "security-reviewer"; defaults to the template name or worker/inspector. */
  name?: string;
  cwd?: string;
  model?: string;
  thinking?: Thinking;
  /** edit mode: run in a fresh Git worktree on its own branch; merge back with the merge action. */
  worktree?: boolean;
  /** chain/workflow only: tasks with the same step run in parallel; steps run in ascending order. */
  step?: number;
  /** "fork": the child starts with a copy of the agent's conversation (capped). */
  context?: "fresh" | "fork";
  /** When the run ends, write an attestation (task, model, times, tools, files, usage, report and transcript hashes). */
  attest?: boolean;
  /** Run through this external ACP agent (a preset or a key of `acp` in subagents.json) instead of Pi. */
  acp?: string;
}
/** An external agent spoken to over ACP (JSON-RPC on its stdio). */
export interface AcpAgent {
  /** The program, then its arguments. */
  command: string[];
  /** Added to the environment Pi has. */
  env?: Record<string, string>;
  /** "ask": the person decides each permission request (denied where no one can answer); "deny": all are denied. */
  permissions: "ask" | "deny";
  /** Session config options set when a session starts (`model`, `thought_level`, `mode`, ...): option id or category, then value. */
  options?: Record<string, string>;
}
export interface Watchdog extends Limits { idleMs: number; loopRepeats: number }
/** Language-server checks of an edit run's changed files; `servers.<language>` replaces the command, false turns it off. */
export interface LspConfig { enabled: boolean; timeoutMs: number; maxFiles: number; maxDiagnostics: number; servers: Record<string, string[] | false> }
export interface Config {
  maxConcurrent: number; maxRuns: number; timeoutMs: number;
  /** Delegation levels below the main session: 1 means sub-agents cannot delegate. */
  maxDepth: number;
  watchdog: Watchdog;
  /** Per-agent profiles, keyed by template name. */
  agents: Record<string, Partial<Pick<Profile, "model" | "thinking" | "tools" | "skills" | "acp"> & Limits>>;
  /** External agents templates can run through (`acp: <name>`). */
  acp: Record<string, AcpAgent>;
  lsp: LspConfig;
  /** /council members (provider/model or agent names) and the model that writes the synthesis. */
  council: { members: string[]; synthesizer?: string; evaluator?: string; merger?: string };
  /** Characters of the agent's conversation a forked child may start with. */
  forkMaxChars: number;
  /** Offer the prompt shortcuts (/parallel-review, /review-loop, ...). */
  prompts: boolean;
  /** Key that ends a blocking `wait` early (runs keep going); "off" disables it. */
  backgroundKey: string;
  /** Minutes a finished run stays in the SUBAGENTS panel (the fleet keeps it); 0: until cleared. */
  clearAfterMinutes: number;
  /** `@name message` in the prompt goes to that sub-agent instead of the agent. */
  mentions: boolean;
  /** A failed run's last assistant text goes to the main agent (result and wake-up); off keeps sub-agent text out. */
  failureOutput: boolean;
  /** How to start the detached runner: the Pi command (defaults to the running Pi). */
  runner: { command?: string[] };
  /** /btw side questions: their model and thinking level (unset: the main agent's). */
  btw: { model?: string; thinking?: Thinking };
  /** /goal: the optional final audit and the model and thinking level it runs with (unset: the main agent's). */
  goal: { audit?: boolean; auditModel?: string; auditThinking?: Thinking };
}
export type State = "starting" | "running" | "waiting_for_agent" | "cancelling"
  | "completed" | "failed" | "cancelled" | "interrupted" | "cleanup_unknown";
export type FailureKind = "transient_provider" | "provider" | "cancelled" | "interrupted" | "unknown";
export interface ResumeState {
  eligible: boolean;
  attempts: number;
  maxAttempts: number;
  kind?: FailureKind;
}
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number }
export interface Question { id: string; message: string }
/** Cached native SDK estimate, separate from cumulative billed Usage. */
export interface ContextEstimate { tokens: number | null; contextWindow: number | null; percent: number | null }
export interface Telemetry { pid: number; sessionId?: string; contextUsage: ContextEstimate; usage?: Usage }
export interface RunRecord {
  id: string;
  owner: string;
  agent: string;
  mode: Mode;
  task: string;
  cwd: string;
  workspace: string;
  model: string;
  thinking: Thinking;
  state: State;
  startedAt: string;
  endedAt?: string;
  elapsedMs: number;
  currentTool?: string;
  question?: Question;
  reportPath?: string;
  sessionPath?: string;
  /** Git HEAD captured before the first native attempt; undefined means no repository HEAD. */
  launchHead?: string;
  resume?: ResumeState;
  metadataPath: string;
  error?: string;
  notificationError?: string;
  usage?: Usage;
  /** Retained cumulative sample when final accounting could not be collected. */
  usagePartial?: true;
  /** Shared owning-process PID; sub-agents are in-process sessions. */
  pid?: number;
  /** Full native Pi session ID, never the manager's run UUID. */
  sessionId?: string;
  contextUsage?: ContextEstimate;
  toolErrors?: number;
  /** Original request, kept so an interrupted run can be prepared again after Pi restarts. */
  spec?: Task;
  /** Delegation depth: 1 for the agent's own sub-agents. */
  depth?: number;
  /** Run that launched this one (nested delegation). */
  parent?: string;
  /** Chain or workflow this run belongs to. */
  group?: string;
  worktree?: WorktreeInfo;
  turns?: number;
  /** Tool calls the run has started (display only). */
  toolUses?: number;
  /** Why the run guard stopped the run. */
  watchdog?: string;
  /** Runs in a detached runner process (outlives Pi); its ID. */
  runner?: string;
  /** Started with a copy of the agent's conversation: "fork" (native) or "projection" (text). */
  forked?: "fork" | "projection";
  /** A /btw side question the person started: never wakes the main agent, never shown to it. */
  side?: true;
  /** `attest: true`: the attestation written next to run.json and its SHA-256, or why it could not be written. */
  attestation?: { path?: string; sha256?: string; error?: string };
}
export interface WorktreeInfo { path: string; branch: string; base: string; repo: string; merged?: "applied" | "discarded" }
export interface SubAgentResult { report: string; usage?: Usage; toolErrors: number }
export interface SubAgent {
  prompt(message?: string): Promise<SubAgentResult>;
  steer(message: string): Promise<string>;
  followUp(message: string): Promise<string>;
  abort(): Promise<void>;
  failure?(): FailureKind | undefined;
  /** False when this sub-agent's session cannot be continued later (an ACP agent without loadSession). */
  resumable?(): boolean;
  evidence?(): Pick<SubAgentResult, "usage" | "toolErrors"> | undefined;
  dispose(): void | Promise<void>;
}
export const PREVIEW_LINES = 24;
export const RESUME_PROMPT = "Continue the original task from this saved conversation. A transient provider failure interrupted the previous attempt. Do not repeat completed tool calls; inspect the current state and finish the original task.";
export const STOPPED_PROMPT = "Continue the original task from this saved conversation. You were stopped before you finished (by the person, the deadline or the run guard). Do not repeat completed tool calls; inspect the current state and finish the original task.";
export const INTERRUPTED_PROMPT = "Continue the original task from this saved conversation. Pi stopped or reloaded while you were working. Do not repeat completed tool calls; inspect the current state and finish the original task.";
export interface RunContext {
  signal: AbortSignal;
  directory: string;
  /** Transfer cleanup ownership before startup validation can fail. */
  own(subAgent: SubAgent): void;
  /** Value snapshots only; UI must not retain or query native sessions. */
  telemetry?(snapshot: Telemetry): void;
  /** Preserve launch-time review context without making it model-facing. */
  baseline?(head: string | undefined): void;
  progress(tool?: string): void;
  /** Turn ends and tool calls (name plus an argument digest), for the run guard. */
  activity?(kind: "turn" | "tool", detail?: string): void;
  preview(line: string): void;
  transcript(path: string): void;
  ask(message: string, signal?: AbortSignal): Promise<string>;
  /** Messages to the agent and other runs, and the shared board; absent when the owner offers none. */
  team?: TeamPort;
}
/** A run's side of the owner's mailbox; text only. */
export interface TeamPort { send(to: string, text: string): string; board(key?: string, text?: string): string }
export interface ResumeFrom { sessionPath: string; launchHead?: string; sessionId?: string }
export interface PreparedTask {
  /** Resolved human role label; the record keeps this as `agent`. */
  agent: string;
  task: string;
  mode: Mode;
  cwd: string;
  workspace: string;
  model: string;
  thinking: Thinking;
  spec?: Task;
  limits?: Limits;
  worktree?: WorktreeInfo;
  forked?: "fork" | "projection";
  /** Recheck live policy before admission or resume mutates evidence/capacity. */
  validate(signal?: AbortSignal): void | Promise<void>;
  start(context: RunContext, resumeFrom?: ResumeFrom): Promise<SubAgent>;
}
export function errorText(error: unknown): string {
  return describe(error, 0);
}
function describe(error: unknown, depth: number): string {
  if (error instanceof Error) {
    const cause = error.cause !== undefined && depth < 3 ? `; cause: ${describe(error.cause, depth + 1)}` : "";
    return `${error.message}${cause}`.slice(0, 4000);
  }
  if (typeof error === "string") return error.slice(0, 4000);
  if (error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message.slice(0, 4000);
  }
  try { return (JSON.stringify(error) ?? String(error)).slice(0, 4000); }
  catch { return String(error).slice(0, 4000); }
}
/** True while the run still occupies concurrency and workspace capacity.
 *  cleanup_unknown stays live: cleanup was not confirmed, so the slot is never released. */
export function isLive(state: State): boolean {
  return !["completed", "failed", "cancelled", "interrupted"].includes(state);
}
