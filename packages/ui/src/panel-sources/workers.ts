import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { panelFromData, subagentsPanel, type PanelContribution, type SubagentRun } from "../index.js";
import { bindPanel, hasTool } from "./bind.js";

/** Runs pushed by @anorebel/pi-ano-subagents (pi-ano's `subagent` tool); asked for at session_start. */
export const PIANO_RUNS_EVENT = "pi-ano:subagents:runs:v1";
export const PIANO_RUNS_REQUEST = "pi-ano:subagents:runs:request:v1";
/** Asks pi-ano-subagents to hide this session's finished runs (their reports stay on disk). */
export const PIANO_CLEAR_EVENT = "pi-ano:subagents:clear:v1";
/** pi-subagents' documented in-process RPC (docs/extension-api.md, "In-process event-bus RPC"). */
export const RPC_REQUEST = "subagents:rpc:v1:request";
export const RPC_REPLY_PREFIX = "subagents:rpc:v1:reply:";
export const RPC_READY = "subagents:rpc:v1:ready";
/** Events after which pi-subagents' docs say to re-read `status`. */
export const SUBAGENT_EVENTS = [
  "subagent:jobs-changed",
  "subagent:async-started",
  "subagent:async-complete",
  "subagent:child-status",
  "subagent:process-terminal",
] as const;

interface Run {
  name: string;
  state: string;
  startedAt?: number;
  endedAt?: number;
  cost?: string;
}

export interface WorkerPanelSource {
  snapshot(): { runs: readonly { name: string; state: string; elapsed?: string; cost?: string }[]; available?: boolean; reason?: string; hint?: string };
}

const STATES: Record<string, SubagentRun["state"]> = {
  queued: "queued",
  running: "running",
  complete: "done",
  failed: "failed",
  rejected: "failed",
  partial: "failed",
  stopped: "stopped",
  paused: "stopped",
  // @anorebel/pi-ano-subagents
  starting: "queued",
  waiting_for_agent: "running",
  cancelling: "running",
  completed: "done",
  cancelled: "stopped",
  interrupted: "stopped",
  cleanup_unknown: "failed",
};

export function createWorkersPanel(source: WorkerPanelSource, clear?: PanelContribution["clear"]): PanelContribution {
  return panelFromData("subagents", "SUBAGENTS", () => {
    const state = source.snapshot();
    if (state.available === false) return { summary: "-", available: false, unavailableReason: state.reason ?? "subagent transport unavailable" };
    const data = subagentsPanel(state.runs.map((run) => ({ ...run, state: STATES[run.state] ?? (run.state as SubagentRun["state"]) })));
    return state.hint && state.runs.length ? { ...data, lines: [...(data.lines ?? []), state.hint] } : data;
  }, clear);
}

function elapsed(from: number | undefined, to: number): string | undefined {
  if (typeof from !== "number") return undefined;
  const seconds = Math.max(0, Math.round((to - from) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;
}

const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry === "object") : [];
const time = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

/** Active runs (foreground and background) from `fleet`, finished background runs from `asyncSnapshot`. */
export function readStatus(data: unknown): Run[] {
  const value = (data ?? {}) as { fleet?: { entries?: unknown }; asyncSnapshot?: { runs?: unknown } };
  const active = list(value.fleet?.entries).map((entry) => ({
    name: String(entry.agent ?? "subagent"),
    state: "running",
    ...(time(entry.startedAt) !== undefined ? { startedAt: time(entry.startedAt) } : {}),
  }));
  const finished = list(value.asyncSnapshot?.runs)
    .filter((run) => run.state !== "running" && run.state !== "queued")
    .map((run) => ({
      name: String(run.label ?? run.id ?? "subagent"),
      state: String(run.state),
      ...(time(run.startedAt) !== undefined ? { startedAt: time(run.startedAt) } : {}),
      ...(time(run.endedAt) !== undefined ? { endedAt: time(run.endedAt) } : {}),
    }));
  return [...active, ...finished];
}

/** Runs from a pi-ano-subagents push, or undefined when the payload is not for `sessionId`. */
export function readPianoRuns(data: unknown, sessionId: string | undefined): Run[] | undefined {
  const value = (data ?? {}) as { version?: unknown; sessionId?: unknown; runs?: unknown };
  if (value.version !== 1 || sessionId === undefined || value.sessionId !== sessionId) return undefined;
  return list(value.runs).map((run) => ({
    name: String(run.name ?? run.id ?? "subagent"),
    state: String(run.state),
    ...(time(run.startedAt) !== undefined ? { startedAt: time(run.startedAt) } : {}),
    ...(time(run.endedAt) !== undefined ? { endedAt: time(run.endedAt) } : {}),
    ...(typeof run.cost === "string" ? { cost: run.cost.slice(0, 16) } : {}),
  }));
}

/**
 * Subagent runs pushed by pi-ano's own subagents package or, when that is not running, read
 * through pi-subagents' event-bus RPC. Imports neither.
 */
export default function workersPanel(pi: ExtensionAPI): void {
  let available = false;
  let error: string | undefined;
  let runs: Run[] = [];
  let hint: string | undefined;
  let sessionId: string | undefined;
  /** Set once pi-ano-subagents answered for this session; pi-subagents is then not polled. */
  let piano = false;
  let inFlight = false;
  let again = false;
  let live = false;

  const changed = bindPanel(
    pi,
    createWorkersPanel({
      snapshot: () => {
        if (!available) return { runs: [], available: false, reason: "no subagent tool loaded" };
        if (error) return { runs: [], available: false, reason: `pi-subagents: ${error}` };
        const now = Date.now();
        return {
          runs: runs.map((run) => {
            const took = elapsed(run.startedAt, run.endedAt ?? now);
            return { name: run.name, state: run.state, ...(took ? { elapsed: took } : {}), ...(run.cost ? { cost: run.cost } : {}) };
          }),
          ...(piano && hint ? { hint } : {}),
        };
      },
    }, {
      label: () => {
        const done = piano ? runs.filter((run) => !["running", "queued"].includes(STATES[run.state] ?? run.state)).length : 0;
        return done ? `clear ${done} finished` : undefined;
      },
      run: () => pi.events.emit(PIANO_CLEAR_EVENT, { version: 1, sessionId }),
    }),
    (ctx) => {
      live = true;
      sessionId = ctx.sessionManager.getSessionId();
      piano = false;
      available = hasTool(pi, "subagent");
      error = undefined;
      runs = [];
      pi.events.emit(PIANO_RUNS_REQUEST, { version: 1, sessionId });
      poll();
    },
  );

  pi.events.on(PIANO_RUNS_EVENT, (data) => {
    const next = live ? readPianoRuns(data, sessionId) : undefined;
    if (!next) return;
    piano = true;
    available = true;
    error = undefined;
    runs = next;
    const pushed = (data as { hint?: unknown } | null)?.hint;
    hint = typeof pushed === "string" ? pushed.slice(0, 40) : undefined;
    changed();
  });

  // One status read at a time; events arriving mid-read queue exactly one more.
  function poll(): void {
    if (!live || piano) return;
    if (inFlight) {
      again = true;
      return;
    }
    inFlight = true;
    const requestId = randomUUID();
    const finish = (): void => {
      off();
      clearTimeout(timer);
      inFlight = false;
      changed();
      if (again) {
        again = false;
        poll();
      }
    };
    const off = pi.events.on(`${RPC_REPLY_PREFIX}${requestId}`, (raw) => {
      const reply = raw as { success?: unknown; data?: unknown; error?: { message?: unknown } };
      available = true;
      if (reply?.success === true) {
        error = undefined;
        runs = readStatus(reply.data);
      } else {
        error = String(reply?.error?.message ?? "status failed");
      }
      finish();
    });
    const timer = setTimeout(finish, 2000);
    (timer as { unref?: () => void }).unref?.();
    pi.events.emit(RPC_REQUEST, { version: 1, requestId, method: "status" });
  }

  for (const name of [RPC_READY, ...SUBAGENT_EVENTS]) pi.events.on(name, () => poll());
  pi.on("tool_execution_start", (event) => {
    if (event.toolName === "subagent") poll();
  });
  pi.on("tool_execution_end", (event) => {
    if (event.toolName === "subagent") poll();
  });
  pi.on("session_shutdown", () => {
    live = false;
    runs = [];
  });
}
