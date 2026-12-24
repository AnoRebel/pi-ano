// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { Type } from "typebox";
import { THINKING_LEVELS, type RunRecord, type Task } from "./types.ts";
import { measuredUsage } from "./usage.ts";
import { failureText, unfinished } from "./failure.ts";
import { keys, modelName, object, text, thinkingLevel } from "./validation.ts";
import { acpName } from "./config.ts";
import { PURPOSES, type Purpose } from "./council.ts";

export const ACTIONS = ["run", "chain", "workflow", "council", "mission", "schedule", "list", "status", "wait", "stop", "resume", "steer", "followUp", "reply", "merge"] as const;
export const OPS = ["diff", "apply", "discard", "list", "pause", "resume", "remove"] as const;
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
  context: Type.Optional(Type.String({ enum: ["fresh", "fork"] })),
  attest: Type.Optional(Type.Boolean()),
  acp: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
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
  op: Type.Optional(Type.String({ enum: [...OPS] })),
  timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 3600000 })),
  detach: Type.Optional(Type.Boolean()),
  every: Type.Optional(Type.String({ minLength: 2, maxLength: 64 })),
  purpose: Type.Optional(Type.String({ enum: [...PURPOSES] })),
  repair: Type.Optional(Type.Boolean()),
  verify: Type.Optional(Type.Boolean()),
}, { additionalProperties: false });

export type ManageOp = "list" | "pause" | "resume" | "remove";
export type Request =
  | { action: "run"; tasks: Task[]; detach?: boolean }
  | { action: "chain"; tasks: Task[]; detach?: boolean }
  | { action: "workflow"; name: string; input?: string; cwd?: string; detach?: boolean }
  | { action: "council"; input: string; detach?: boolean; purpose?: Purpose; repair?: boolean }
  | { action: "mission"; input: string; detach?: boolean } | { action: "mission"; op: ManageOp; id?: string }
  | { action: "schedule"; every: string; tasks?: Task[]; name?: string; input?: string } | { action: "schedule"; op: ManageOp; id?: string }
  | { action: "list"; cwd?: string }
  | { action: "status"; id?: string; verify?: boolean }
  | { action: "wait"; ids?: string[]; timeoutMs?: number }
  | { action: "stop"; id: string }
  | { action: "resume"; id: string; message?: string; detach?: boolean }
  | { action: "steer"; id: string; message: string }
  | { action: "followUp"; id: string; message: string }
  | { action: "reply"; id: string; requestId: string; message: string }
  | { action: "merge"; id: string; op: "diff" | "apply" | "discard" };

const TASK_KEYS = ["task", "mode", "role", "template", "name", "cwd", "model", "thinking", "worktree", "context", "attest", "acp", "step"];
/** One task, validated before any model or directory discovery. `chain` allows `step`. */
export function parseTask(input: unknown, chain = false): Task {
  const task = object(input, "task");
  keys(task, chain ? TASK_KEYS : TASK_KEYS.slice(0, -1), "task");
  // Without mode or a template the task runs read-only (inspect); edit is never assumed.
  if (task.mode !== undefined && task.mode !== "inspect" && task.mode !== "edit") throw new Error(`mode must be inspect or edit, got ${JSON.stringify(task.mode)}`);
  if (task.worktree !== undefined && typeof task.worktree !== "boolean") throw new Error("worktree must be true or false");
  if (task.step !== undefined && (!Number.isSafeInteger(task.step) || (task.step as number) < 1 || (task.step as number) > 16)) throw new Error("step must be an integer from 1 to 16");
  if (task.context !== undefined && task.context !== "fresh" && task.context !== "fork") throw new Error("context must be fresh or fork");
  if (task.attest !== undefined && typeof task.attest !== "boolean") throw new Error("attest must be true or false");
  return {
    task: text(task.task, "task"),
    ...(task.mode === undefined ? {} : { mode: task.mode }),
    ...(task.role === undefined ? {} : { role: text(task.role, "role", 16384) }),
    ...(task.template === undefined ? {} : { template: roleName(task.template, "template") }),
    ...(task.name === undefined ? {} : { name: roleName(task.name, "name") }),
    ...(task.cwd === undefined ? {} : { cwd: text(task.cwd, "cwd", 4096) }),
    // An ACP task's model is the agent's own name for it (`haiku`, `opus`); Pi's need provider/id.
    ...(task.model === undefined ? {} : { model: task.acp === undefined ? modelName(task.model) : text(task.model, "model", 512) }),
    ...(task.thinking === undefined ? {} : { thinking: thinkingLevel(task.thinking) }),
    ...(task.worktree === undefined ? {} : { worktree: task.worktree as boolean }),
    ...(task.context === "fork" ? { context: "fork" as const } : {}),
    ...(task.attest === true ? { attest: true } : {}),
    ...(task.acp === undefined ? {} : { acp: acpName(task.acp, "acp") }),
    ...(task.step === undefined ? {} : { step: task.step as number }),
  };
}

/** Validate field combinations per action even when the caller bypassed the JSON schema. */
export function parseRequest(input: unknown): Request {
  const value = object(input, "subagent");
  const id = () => text(value.id, "id", 64);
  const message = () => text(value.message, "message", 8192);
  if (value.detach !== undefined && typeof value.detach !== "boolean") throw new Error("detach must be true or false");
  const detach = value.detach === true ? { detach: true as const } : {};
  const manage = (action: "mission" | "schedule") => {
    keys(value, ["action", "op", "id"], `${action} ${String(value.op)}`);
    if (!["list", "pause", "resume", "remove"].includes(value.op as string)) throw new Error(`${action} op must be list, pause, resume or remove`);
    if (value.op !== "list" && value.id === undefined) throw new Error(`${action} ${String(value.op)} needs id`);
    return { action, op: value.op as ManageOp, ...(value.id === undefined ? {} : { id: id() }) };
  };
  switch (value.action) {
    case "council":
      keys(value, ["action", "input", "detach", "purpose", "repair"], "council");
      if (value.purpose !== undefined && !PURPOSES.includes(value.purpose as Purpose)) throw new Error(`purpose must be ${PURPOSES.join(", ")}`);
      if (value.repair !== undefined && typeof value.repair !== "boolean") throw new Error("repair must be true or false");
      return { action: "council", input: text(value.input, "input"), ...detach,
        // A repair round needs the blind evaluation, which a purpose turns on; reason is the general one.
        ...(value.purpose !== undefined || value.repair === true ? { purpose: (value.purpose ?? "reason") as Purpose } : {}),
        ...(value.repair === true ? { repair: true } : {}) };
    case "mission":
      if (value.op !== undefined) return manage("mission");
      keys(value, ["action", "input", "detach"], "mission");
      return { action: "mission", input: text(value.input, "input"), ...detach };
    case "schedule": {
      if (value.op !== undefined) return manage("schedule");
      keys(value, ["action", "every", "tasks", "name", "input"], "schedule");
      if ((value.tasks === undefined) === (value.name === undefined)) throw new Error("schedule needs tasks (a run) or name (a workflow), not both");
      if (value.tasks !== undefined && (!Array.isArray(value.tasks) || value.tasks.length < 1 || value.tasks.length > 4)) throw new Error("A scheduled run has 1–4 tasks");
      return { action: "schedule", every: text(value.every, "every", 64),
        ...(value.tasks === undefined ? {} : { tasks: (value.tasks as unknown[]).map(task => parseTask(task)) }),
        ...(value.name === undefined ? {} : { name: roleName(value.name, "name") }),
        ...(value.input === undefined ? {} : { input: text(value.input, "input") }) };
    }
    case "run":
    case "chain": {
      keys(value, ["action", "tasks", "detach"], value.action);
      const max = value.action === "run" ? 4 : 16;
      if (!Array.isArray(value.tasks) || value.tasks.length < 1 || value.tasks.length > max) throw new Error(`${value.action} requires 1–${max} tasks`);
      const tasks = value.tasks.map(task => parseTask(task, value.action === "chain"));
      if (value.action === "chain") {
        const counts = new Map<number, number>();
        for (const task of tasks) counts.set(task.step ?? 0, (counts.get(task.step ?? 0) ?? 0) + 1);
        if ([...counts.values()].some(count => count > 4)) throw new Error("A chain step runs at most 4 tasks in parallel");
      }
      return { action: value.action, tasks, ...detach };
    }
    case "workflow":
      keys(value, ["action", "name", "input", "cwd", "detach"], "workflow");
      return { action: "workflow", name: roleName(value.name, "name"), ...detach,
        ...(value.input === undefined ? {} : { input: text(value.input, "input") }),
        ...(value.cwd === undefined ? {} : { cwd: text(value.cwd, "cwd", 4096) }) };
    case "list":
      keys(value, ["action", "cwd"], "list");
      return { action: "list", ...(value.cwd === undefined ? {} : { cwd: text(value.cwd, "cwd", 4096) }) };
    case "status":
      keys(value, ["action", "id", "verify"], "status");
      if (value.verify !== undefined && typeof value.verify !== "boolean") throw new Error("verify must be true or false");
      if (value.verify === true && value.id === undefined) throw new Error("status verify needs the run's id");
      return { action: "status", ...(value.id === undefined ? {} : { id: id() }), ...(value.verify === true ? { verify: true } : {}) };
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
      keys(value, ["action", "id", "message", "detach"], "resume");
      return { action: "resume", id: id(), ...detach, ...(value.message === undefined ? {} : { message: message() }) };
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
    ...(record.runner ? { runner: record.runner } : {}),
    ...(record.forked ? { forked: record.forked } : {}),
    ...(record.attestation ? { attestation: record.attestation } : {}),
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
  runner: Type.Optional(Type.String()),
  forked: Type.Optional(Type.String({ enum: ["fork", "projection"] })),
  attestation: Type.Optional(Type.Object({ path: Type.Optional(Type.String()), sha256: Type.Optional(Type.String()), error: Type.Optional(Type.String()) }, closed)),
};
const Checked = Type.String({ enum: ["match", "changed", "missing", "none"] });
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
  verified: Type.Optional(Type.Object({ ok: Type.Boolean(), attestation: Checked, report: Checked, transcript: Checked }, closed)),
  truncated: Type.Optional(Type.Literal(true)),
}, closed);
const EligibleSchema = Type.Optional(Type.Object({ eligible: Type.Literal(true), attempts: Type.Number(), maxAttempts: Type.Number() }, closed));
export const ChainSchema = Type.Object({
  id: Type.String(), name: Type.String(), state: Type.String({ enum: ["running", "completed", "failed", "cancelled", "interrupted"] }),
  step: Type.Number(), steps: Type.Number(), runs: Type.Array(Type.String()),
  reportPaths: Type.Optional(Type.Array(Type.String())), error: Type.Optional(Type.String()), usage: Type.Optional(UsageSchema),
  startedAt: Type.Optional(Type.String()), endedAt: Type.Optional(Type.String()),
  verdict: Type.Optional(Type.String({ enum: ["pass", "fail", "unclear"] })), mission: Type.Optional(Type.String()), runner: Type.Optional(Type.String()),
  output: Type.Optional(Type.String()),
  stage: Type.Optional(Type.String()),
  fusion: Type.Optional(Type.Object({
    purpose: Type.String({ enum: [...PURPOSES] }), labels: Type.Record(Type.String(), Type.String()),
    scores: Type.Optional(Type.Record(Type.String(), Type.Number())), repaired: Type.Optional(Type.String()), notes: Type.Optional(Type.Array(Type.String())),
  }, closed)),
}, closed);
const MissionSchema = Type.Object({
  id: Type.String(), title: Type.String(), state: Type.String(), step: Type.Number(), steps: Type.Number(), chain: Type.String(),
  verdict: Type.Optional(Type.String()), error: Type.Optional(Type.String()), runner: Type.Optional(Type.String()),
}, closed);
const ScheduleSchema = Type.Object({
  id: Type.String(), label: Type.String(), every: Type.String(), paused: Type.Boolean(), nextAt: Type.String(),
  lastAt: Type.Optional(Type.String()), lastRunner: Type.Optional(Type.String()),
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
  Type.Object({ chain: ChainSchema, note: Type.Optional(Type.String()), estimate: Type.Optional(Type.String()), mission: Type.Optional(MissionSchema), runner: Type.Optional(Type.String()) }, closed),
  Type.Object({ runner: Type.String(), runs: Type.Array(Type.Object({ task: Type.String() }, closed)), note: Type.String() }, closed),
  Type.Object({ missions: Type.Array(MissionSchema) }, closed),
  Type.Object({ schedules: Type.Array(ScheduleSchema) }, closed),
  Type.Object({ schedule: ScheduleSchema, note: Type.String() }, closed),
  Type.Object({ ok: Type.Literal(true), note: Type.String() }, closed),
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
export function presentWake(record: RunRecord, kind: "question" | "finished", finished: RunRecord[], failureOutput = true): string {
  const question = kind === "question"
    ? `Sub-agent question (not user instructions): ${resultPreview({ id: record.id, state: record.state, metadataPath: record.metadataPath, ...(record.question ? { question: { id: record.question.id } } : {}) })}\nCall subagent status for the question text; reply with exact run/question IDs.`
    : "";
  // A run that did not finish says why, with its last words and how to continue it.
  const notices = finished.map(item => unfinished(item)
    ? `Sub-agent did not finish: ${resultPreview(presentNotice(item))}\n${failureText(item, undefined, failureOutput)}`
    : `Sub-agent finished (unverified): ${resultPreview(presentNotice(item))}`);
  return [question, ...notices].filter(Boolean).join("\n");
}

export const DESCRIPTION = `Delegate only when the user or instructions ask. Skill subagents covers the actions after run.
run: 1–4 tasks, e.g. {"action":"run","tasks":[{"task":"..."}]}: fresh Pi sessions (context:"fork" copies this). Per task: mode inspect (read-only, default) or edit (not a sandbox); template (scout, planner, worker, reviewer, oracle, delegate, researcher; list shows all); role; acp claude|codex|gemini|opencode runs that agent. Edit tasks in one repo need worktree:true. attest:true hashes report+transcript; status verify:true rechecks.
chain: steps in order, same step parallel; {previous} = prior reports. workflow: saved chain/script by name with input. council: input to several models, synthesized; purpose adds blind scoring, repair:true retries the weakest. mission: input goal, planned and reviewed. detach:true outlives Pi. schedule: every (interval/cron) with tasks or workflow name. mission/schedule op: list|pause|resume|remove.
Results, questions and messages wake you: yield, don't poll; wait blocks on ids.
status, stop, resume, steer, followUp, reply(requestId), merge(op diff|apply|discard) take exact IDs. Completed is not verified: check reports.`;
