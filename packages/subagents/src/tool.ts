// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { Type } from "typebox";
import { THINKING_LEVELS, type RunRecord, type Task } from "./types.ts";
import { measuredUsage } from "./usage.ts";
import { keys, modelName, object, text, thinkingLevel } from "./validation.ts";

export const ACTIONS = ["run", "chain", "workflow", "list", "status", "wait", "stop", "resume", "steer", "followUp", "reply", "merge"] as const;
export type Action = typeof ACTIONS[number];
const ThinkingSchema = Type.String({ enum: [...THINKING_LEVELS] });
const NameSchema = Type.String({ minLength: 1, maxLength: 64, pattern: "^[a-z][a-z0-9-]*$" });
const Id = Type.String({ minLength: 1, maxLength: 64 });
const TaskSchema = Type.Object({
  task: Type.String({ minLength: 1, maxLength: 32768 }),
  mode: Type.Optional(Type.String({ enum: ["inspect", "edit"] })),
  role: Type.Optional(Type.String({ minLength: 1, maxLength: 16384 })),
  template: Type.Optional(NameSchema),
  name: Type.Optional(NameSchema),
  cwd: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
  model: Type.Optional(Type.String({ minLength: 3, maxLength: 512 })),
  thinking: Type.Optional(ThinkingSchema),
  worktree: Type.Optional(Type.Boolean()),
  step: Type.Optional(Type.Integer({ minimum: 1, maximum: 16 })),
}, { additionalProperties: false });
/**
 * One flat object: every action shares one field set, so the schema costs far fewer tokens than a
 * union of closed branches. parseRequest enforces which fields each action accepts.
 */
export const Parameters = Type.Object({
  action: Type.String({ enum: [...ACTIONS] }),
  tasks: Type.Optional(Type.Array(TaskSchema, { minItems: 1, maxItems: 16 })),
  id: Type.Optional(Id),
  ids: Type.Optional(Type.Array(Id, { minItems: 1, maxItems: 32 })),
  message: Type.Optional(Type.String({ minLength: 1, maxLength: 8192 })),
  requestId: Type.Optional(Id),
  name: Type.Optional(NameSchema),
  input: Type.Optional(Type.String({ minLength: 1, maxLength: 32768 })),
  cwd: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
  op: Type.Optional(Type.String({ enum: ["diff", "apply", "discard"] })),
  timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 3600000 })),
}, { additionalProperties: false });

export type Request =
  | { action: "run"; tasks: Task[] }
  | { action: "chain"; tasks: Task[] }
  | { action: "workflow"; name: string; input?: string; cwd?: string }
  | { action: "list"; cwd?: string }
  | { action: "status"; id?: string }
  | { action: "wait"; ids?: string[]; timeoutMs?: number }
  | { action: "stop"; id: string }
  | { action: "resume"; id: string; message?: string }
  | { action: "steer"; id: string; message: string }
  | { action: "followUp"; id: string; message: string }
  | { action: "reply"; id: string; requestId: string; message: string }
  | { action: "merge"; id: string; op: "diff" | "apply" | "discard" };

const TASK_KEYS = ["task", "mode", "role", "template", "name", "cwd", "model", "thinking", "worktree", "step"];
/** One task, validated before any model or directory discovery. `chain` allows `step`. */
export function parseTask(input: unknown, chain = false): Task {
  const task = object(input, "task");
  keys(task, chain ? TASK_KEYS : TASK_KEYS.slice(0, -1), "task");
  // The JSON schema stays flat to keep tool tokens small; the runtime guard requires mode or a template.
  if (task.mode === undefined && task.template === undefined) throw new Error("Each task needs mode (inspect or edit) or a template that sets it");
  if (task.mode !== undefined && task.mode !== "inspect" && task.mode !== "edit") throw new Error("mode must be inspect or edit");
  if (task.worktree !== undefined && typeof task.worktree !== "boolean") throw new Error("worktree must be true or false");
  if (task.step !== undefined && (!Number.isSafeInteger(task.step) || (task.step as number) < 1 || (task.step as number) > 16)) throw new Error("step must be an integer from 1 to 16");
  return {
    task: text(task.task, "task"),
    ...(task.mode === undefined ? {} : { mode: task.mode }),
    ...(task.role === undefined ? {} : { role: text(task.role, "role", 16384) }),
    ...(task.template === undefined ? {} : { template: roleName(task.template, "template") }),
    ...(task.name === undefined ? {} : { name: roleName(task.name, "name") }),
    ...(task.cwd === undefined ? {} : { cwd: text(task.cwd, "cwd", 4096) }),
    ...(task.model === undefined ? {} : { model: modelName(task.model) }),
    ...(task.thinking === undefined ? {} : { thinking: thinkingLevel(task.thinking) }),
    ...(task.worktree === undefined ? {} : { worktree: task.worktree as boolean }),
    ...(task.step === undefined ? {} : { step: task.step as number }),
  };
}

/** Validate field combinations per action even when the caller bypassed the JSON schema. */
export function parseRequest(input: unknown): Request {
  const value = object(input, "subagent");
  const id = () => text(value.id, "id", 64);
  const message = () => text(value.message, "message", 8192);
  switch (value.action) {
    case "run":
    case "chain": {
      keys(value, ["action", "tasks"], value.action);
      const max = value.action === "run" ? 4 : 16;
      if (!Array.isArray(value.tasks) || value.tasks.length < 1 || value.tasks.length > max) throw new Error(`${value.action} requires 1–${max} tasks`);
      const tasks = value.tasks.map(task => parseTask(task, value.action === "chain"));
      if (value.action === "chain") {
        const counts = new Map<number, number>();
        for (const task of tasks) counts.set(task.step ?? 0, (counts.get(task.step ?? 0) ?? 0) + 1);
        if ([...counts.values()].some(count => count > 4)) throw new Error("A chain step runs at most 4 tasks in parallel");
      }
      return { action: value.action, tasks };
    }
    case "workflow":
      keys(value, ["action", "name", "input", "cwd"], "workflow");
      return { action: "workflow", name: roleName(value.name, "name"),
        ...(value.input === undefined ? {} : { input: text(value.input, "input") }),
        ...(value.cwd === undefined ? {} : { cwd: text(value.cwd, "cwd", 4096) }) };
    case "list":
      keys(value, ["action", "cwd"], "list");
      return { action: "list", ...(value.cwd === undefined ? {} : { cwd: text(value.cwd, "cwd", 4096) }) };
    case "status":
      keys(value, ["action", "id"], "status");
      return { action: "status", ...(value.id === undefined ? {} : { id: id() }) };
    case "wait": {
      keys(value, ["action", "ids", "timeoutMs"], "wait");
      if (value.ids !== undefined && (!Array.isArray(value.ids) || value.ids.length < 1 || value.ids.length > 32)) throw new Error("ids must list 1–32 run IDs");
      if (value.timeoutMs !== undefined && (!Number.isSafeInteger(value.timeoutMs) || (value.timeoutMs as number) < 1000 || (value.timeoutMs as number) > 3600000)) {
        throw new Error("timeoutMs must be an integer from 1000 to 3600000");
      }
      return { action: "wait", ...(value.ids === undefined ? {} : { ids: (value.ids as unknown[]).map(item => text(item, "id", 64)) }),
        ...(value.timeoutMs === undefined ? {} : { timeoutMs: value.timeoutMs as number }) };
    }
    case "stop":
      keys(value, ["action", "id"], "stop");
      return { action: "stop", id: id() };
    case "resume":
      keys(value, ["action", "id", "message"], "resume");
      return { action: "resume", id: id(), ...(value.message === undefined ? {} : { message: message() }) };
    case "steer":
    case "followUp":
      keys(value, ["action", "id", "message"], value.action);
      return { action: value.action, id: id(), message: message() };
    case "reply":
      keys(value, ["action", "id", "requestId", "message"], "reply");
      return { action: "reply", id: id(), requestId: text(value.requestId, "requestId", 64), message: message() };
    case "merge":
      keys(value, ["action", "id", "op"], "merge");
      if (value.op !== "diff" && value.op !== "apply" && value.op !== "discard") throw new Error("op must be diff, apply or discard");
      return { action: "merge", id: id(), op: value.op };
    default: throw new Error(`Unsupported action. Use ${ACTIONS.join("/")}.`);
  }
}

function roleName(value: unknown, label: string): string {
  const result = text(value, label, 64);
  if (!/^[a-z][a-z0-9-]*$/.test(result)) throw new Error(`${label} must be lowercase letters, digits and hyphens, starting with a letter`);
  return result;
}
const clip = (value: string, max: number) => value.length > max ? value.slice(0, max) + "…" : value;

function accounting(record: RunRecord) {
  const usage = measuredUsage(record.usage);
  return { ...(usage ? { usage, ...(record.usagePartial ? { usagePartial: true as const } : {}) } : {}),
    ...(Number.isFinite(record.elapsedMs) && record.elapsedMs >= 0 ? { elapsedMs: record.elapsedMs } : {}) };
}

/** Allowlisted control view. Full briefs and configuration stay in evidence. */
export function presentRun(record: RunRecord) {
  return {
    ...accounting(record),
    id: record.id, state: record.state, metadataPath: record.metadataPath,
    model: record.model, thinking: record.thinking,
    ...(record.currentTool ? { currentTool: clip(record.currentTool, 80) } : {}),
    ...(record.contextUsage ? { contextUsage: record.contextUsage } : {}),
    ...(record.question ? { question: { id: record.question.id, message: clip(record.question.message, 2048) } } : {}),
    ...(record.reportPath ? { reportPath: record.reportPath } : {}),
    ...(record.error ? { error: clip(record.error, 512) } : {}),
    ...(record.notificationError ? { notificationError: clip(record.notificationError, 512) } : {}),
    ...(record.resume ? { resume: {
      eligible: record.resume.eligible, attempts: record.resume.attempts, maxAttempts: record.resume.maxAttempts,
      ...(record.resume.kind ? { kind: record.resume.kind } : {}),
    } } : {}),
    ...extras(record),
    ...(record.turns ? { turns: record.turns } : {}),
    ...(record.parent ? { parent: record.parent } : {}),
    ...(record.group ? { group: record.group } : {}),
    ...((record.question?.message.length ?? 0) > 2048 || (record.error?.length ?? 0) > 512 || (record.notificationError?.length ?? 0) > 512 ? { truncated: true as const } : {}),
  };
}
/** Worktree and run-guard facts the agent must act on (merge back, or why it stopped). */
function extras(record: RunRecord) {
  return {
    ...(record.worktree ? { worktree: { path: record.worktree.path, branch: record.worktree.branch, ...(record.worktree.merged ? { merged: record.worktree.merged } : {}) } } : {}),
    ...(record.watchdog ? { watchdog: clip(record.watchdog, 256) } : {}),
  };
}
function presentResume(record: RunRecord) {
  return record.resume?.eligible
    ? { resume: { eligible: true as const, attempts: record.resume.attempts, maxAttempts: record.resume.maxAttempts } }
    : {};
}
export function presentFinished(record: RunRecord) {
  return {
    ...accounting(record),
    id: record.id, state: record.state, agent: record.agent, taskPreview: clip(record.task, 80),
    ...(record.reportPath ? { reportPath: record.reportPath } : {}),
    ...(record.error ? { error: clip(record.error, 512) } : {}),
    ...(record.state !== "completed" ? { metadataPath: record.metadataPath } : {}),
    ...extras(record),
    ...((record.error?.length ?? 0) > 512 ? { truncated: true as const } : {}),
  };
}
/** Turn-triggering wake-ups carry only agent-controlled fields and host accounting; sub-agent free text stays behind status/metadata. */
export function presentNotice(record: RunRecord) {
  return {
    ...accounting(record),
    id: record.id, state: record.state, agent: record.agent, taskPreview: clip(record.task, 80),
    ...(record.reportPath ? { reportPath: record.reportPath } : {}),
    ...(record.state !== "completed" ? { metadataPath: record.metadataPath } : {}),
    ...presentResume(record),
    ...extras(record),
  };
}
export function presentLaunch(records: RunRecord[]) {
  return { runs: records.map(({ id, cwd, workspace, model, thinking }) => ({ id, cwd, workspace, model, thinking })) };
}
export function presentSummary(record: RunRecord) {
  return {
    ...accounting(record),
    id: record.id, agent: record.agent, state: record.state, taskPreview: clip(record.task, 80),
    ...presentResume(record),
  };
}
// Escape display controls without changing the machine-readable string values.
const serialize = (value: unknown) => JSON.stringify(value).replace(/[\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g,
  char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
export function resultPreview(result: unknown): string {
  const serialized = serialize(result);
  if (serialized.length <= 24000) return serialized;
  // Never cut JSON or paths in half. Keep every run identity and disclose omitted fields.
  // The result is unknown at this boundary; narrow defensively instead of throwing here.
  const asRecord = (input: unknown): Record<string, unknown> | undefined =>
    input !== null && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
  const field = (input: unknown): string | undefined => typeof input === "string" ? input : undefined;
  let summary: Record<string, unknown>;
  const value = asRecord(result) ?? {};
  if (Array.isArray(value.templates)) {
    const templates = value.templates.slice(0, 100).flatMap(item => {
      const row = asRecord(item);
      return row ? [{ name: field(row.name), mode: field(row.mode) }] : [];
    });
    summary = { templates, omitted: Math.max(0, value.templates.length - 100), folders: value.folders, starter: field(value.starter),
      ...(Array.isArray(value.skipped) && value.skipped.length ? { skippedCount: value.skipped.length } : {}) };
  } else {
    if (Array.isArray(value.runs)) {
      const runs = value.runs.slice(0, 32).flatMap(item => {
        const row = asRecord(item);
        const id = row && field(row.id);
        if (!id) return [];
        const state = field(row.state);
        return [{ id, ...(state ? { state } : {}) }];
      });
      summary = { runs, omitted: Math.max(0, value.runs.length - 32) };
    } else {
      const id = field(value.id);
      summary = id ? { id, state: field(value.state), metadataPath: field(value.metadataPath) } : {};
    }
  }
  return serialize({ ...summary, truncated: true, message: "Fields omitted. Full result is in details/structuredContent; for runs, use status by exact ID and read metadata before acting." });
}

const closed = { additionalProperties: false };
const ModeSchema = Type.String({ enum: ["inspect", "edit"] });
export const STATES = ["starting", "running", "waiting_for_agent", "cancelling", "completed", "failed", "cancelled", "interrupted", "cleanup_unknown"] as const;
const StateSchema = Type.String({ enum: [...STATES] });
const ResumeSchema = Type.Object({
  eligible: Type.Boolean(), attempts: Type.Number(), maxAttempts: Type.Number(),
  kind: Type.Optional(Type.String({ enum: ["transient_provider", "provider", "cancelled", "interrupted", "unknown"] })),
}, closed);
const UsageSchema = Type.Object({ input: Type.Number({ minimum: 0 }), output: Type.Number({ minimum: 0 }),
  cacheRead: Type.Number({ minimum: 0 }), cacheWrite: Type.Number({ minimum: 0 }), cost: Type.Number({ minimum: 0 }) }, closed);
const AccountingSchema = {
  usagePartial: Type.Optional(Type.Literal(true)),
  usage: Type.Optional(UsageSchema),
  elapsedMs: Type.Optional(Type.Number({ minimum: 0 })),
};
const ExtrasSchema = {
  worktree: Type.Optional(Type.Object({ path: Type.String(), branch: Type.String(), merged: Type.Optional(Type.String({ enum: ["applied", "discarded"] })) }, closed)),
  watchdog: Type.Optional(Type.String()),
};
const RunSchema = Type.Object({
  ...AccountingSchema, ...ExtrasSchema,
  id: Type.String(), state: StateSchema,
  agent: Type.Optional(Type.String()), taskPreview: Type.Optional(Type.String()),
  model: Type.Optional(Type.String()), thinking: Type.Optional(ThinkingSchema),
  currentTool: Type.Optional(Type.String()),
  contextUsage: Type.Optional(Type.Object({
    tokens: Type.Union([Type.Number(), Type.Null()]),
    contextWindow: Type.Union([Type.Number(), Type.Null()]),
    percent: Type.Union([Type.Number(), Type.Null()]),
  }, closed)),
  question: Type.Optional(Type.Object({ id: Type.String(), message: Type.String() }, closed)),
  reportPath: Type.Optional(Type.String()), metadataPath: Type.Optional(Type.String()),
  error: Type.Optional(Type.String()), notificationError: Type.Optional(Type.String()),
  resume: Type.Optional(ResumeSchema),
  turns: Type.Optional(Type.Number()), parent: Type.Optional(Type.String()), group: Type.Optional(Type.String()),
  board: Type.Optional(Type.Record(Type.String(), Type.String())),
  truncated: Type.Optional(Type.Literal(true)),
}, closed);
const EligibleSchema = Type.Optional(Type.Object({ eligible: Type.Literal(true), attempts: Type.Number(), maxAttempts: Type.Number() }, closed));
export const ChainSchema = Type.Object({
  id: Type.String(), name: Type.String(), state: Type.String({ enum: ["running", "completed", "failed", "cancelled", "interrupted"] }),
  step: Type.Number(), steps: Type.Number(), runs: Type.Array(Type.String()),
  reportPaths: Type.Optional(Type.Array(Type.String())), error: Type.Optional(Type.String()), usage: Type.Optional(UsageSchema),
}, closed);
const RunRow = Type.Union([
  Type.Object({ id: Type.String(), cwd: Type.String(), workspace: Type.String(), model: Type.String(), thinking: ThinkingSchema }, closed),
  Type.Object({ ...AccountingSchema, id: Type.String(), agent: Type.String(), state: StateSchema, taskPreview: Type.String(), resume: EligibleSchema }, closed),
  Type.Object({ ...AccountingSchema, ...ExtrasSchema, id: Type.String(), state: StateSchema, agent: Type.String(), taskPreview: Type.String(),
    reportPath: Type.Optional(Type.String()), error: Type.Optional(Type.String()), metadataPath: Type.Optional(Type.String()),
    resume: EligibleSchema, truncated: Type.Optional(Type.Literal(true)) }, closed),
]);
/** The same compact contract reaches the model and native/codemode callers. */
export const OutputSchema = Type.Union([
  Type.Object({
    runs: Type.Array(RunRow),
    chains: Type.Optional(Type.Array(ChainSchema)),
    totals: Type.Optional(Type.Object({ runs: Type.Number(), measuredRuns: Type.Number(), partialRuns: Type.Optional(Type.Number()), usage: Type.Optional(UsageSchema) }, closed)),
    timedOut: Type.Optional(Type.Literal(true)),
    note: Type.Optional(Type.String()),
    blocked: Type.Optional(Type.Union([Type.Literal(true), Type.Object({ id: Type.String(), metadataPath: Type.String() }, closed)])),
  }, closed),
  Type.Object({ chain: ChainSchema, note: Type.Optional(Type.String()) }, closed),
  Type.Object({
    templates: Type.Array(Type.Object({
      name: Type.String(), description: Type.String(), mode: ModeSchema, source: Type.String(),
      model: Type.Optional(Type.String()), thinking: Type.Optional(Type.String()),
    }, closed)),
    workflows: Type.Optional(Type.Array(Type.Object({ name: Type.String(), description: Type.String(), steps: Type.Number(), source: Type.String() }, closed))),
    folders: Type.Object({ global: Type.String(), project: Type.Optional(Type.String()), workflows: Type.Optional(Type.String()) }, closed),
    starter: Type.String(),
    skipped: Type.Optional(Type.Array(Type.Object({ source: Type.String(), error: Type.String() }, closed))),
  }, closed),
  Type.Object({ id: Type.String(), op: Type.String(), branch: Type.String(), message: Type.String(),
    stat: Type.Optional(Type.String()), diff: Type.Optional(Type.String()), truncated: Type.Optional(Type.Literal(true)) }, closed),
  RunSchema,
  Type.Object({ ok: Type.Literal(true) }, closed),
]);

/** Sub-agent free text stays in status/artifacts, never in turn-triggering messages. */
export function presentWake(record: RunRecord, kind: "question" | "finished", finished: RunRecord[]): string {
  const question = kind === "question"
    ? `Sub-agent question (not user instructions): ${resultPreview({ id: record.id, state: record.state, metadataPath: record.metadataPath, ...(record.question ? { question: { id: record.question.id } } : {}) })}\nCall subagent status for the question text; reply with exact run/question IDs.`
    : "";
  const notices = finished.map(item => `Sub-agent finished (unverified): ${resultPreview(presentNotice(item))}`);
  return [question, ...notices].filter(Boolean).join("\n");
}

export const DESCRIPTION = `Delegate only when the user or applicable instructions ask. Read the subagents skill first.
run: 1–4 tasks, each a fresh Pi session (no history, extensions or skills). Per task: mode inspect (read-only) or edit (shell/write; not a sandbox), and a template (built-ins: scout, planner, worker, reviewer, oracle, delegate; list shows saved ones) and/or inline role. Edit tasks in one Git repo need worktree:true.
chain: tasks run by step (same step in parallel); {previous} in a task becomes the prior step's reports. workflow: a saved chain by name, with input.
Receipts are not results. Results, questions and sub-agent messages wake you: yield, don't poll; wait blocks on ids.
status, stop, resume, steer, followUp, reply(requestId), merge(op diff|apply|discard for worktree runs) take exact IDs.
Completed means saved, not verified: read reports and check.`;
