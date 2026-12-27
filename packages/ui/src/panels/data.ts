import { homedir } from "node:os";
import { sep } from "node:path";
import { MAX_BODY_ROWS, type PanelData } from "./stack.js";

export interface TodoItem {
  text: string;
  status: "pending" | "in_progress" | "completed";
}

export interface SubagentRun {
  name: string;
  state: "queued" | "running" | "done" | "failed" | "stopped";
  elapsed?: string;
  cost?: string;
}

const ICON: Record<TodoItem["status"], string> = { pending: "○", in_progress: "●", completed: "✓" };
const RUN_ICON: Record<SubagentRun["state"], string> = { queued: "◐", running: "◐", done: "✓", failed: "✕", stopped: "■" };

/** Bar width in cells; the percentage is clamped instead of overflowing. */
export function contextBar(percent: number, width = 20): string {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.max(0, Math.min(width, Math.round((clamped / 100) * width)));
  return `${"█".repeat(filled)}${"░".repeat(Math.max(0, width - filled))} ${clamped}%`;
}

export function contextPanel(percent: number, used: string, total: string, cache?: string): PanelData {
  return {
    summary: `${contextBar(percent)} · ${used}/${total}`,
    // the summary already says the bar and the totals; the body only adds what it lacks
    lines: cache ? [`cache ${cache}`] : [],
  };
}

/** Which rows give way first when the list is longer than the panel: finished, then waiting, then active. */
const KEEP: Record<TodoItem["status"], number> = { in_progress: 0, pending: 1, completed: 2 };
const STATUS_LABEL: Record<TodoItem["status"], string> = { completed: "completed", in_progress: "in progress", pending: "pending" };

/**
 * `done/total` progress; past `limit` rows, completed rows are hidden first (then pending from the end)
 * and the last row says what was hidden: `+3 more (2 completed, 1 pending)`.
 */
export function todosPanel(items: readonly TodoItem[], limit = MAX_BODY_ROWS): PanelData {
  if (items.length === 0) return { summary: "no todos", lines: [] };
  const done = items.filter((item) => item.status === "completed").length;
  const row = (item: TodoItem): string => `${ICON[item.status]} ${item.text}`;
  if (items.length <= limit) return { summary: `${done}/${items.length}`, lines: items.map(row) };
  const keep = new Set([...items].sort((a, b) => KEEP[a.status] - KEEP[b.status]).slice(0, Math.max(0, limit - 1)));
  const hidden = items.filter((item) => !keep.has(item));
  const counts = (["completed", "in_progress", "pending"] as const)
    .map((status) => [status, hidden.filter((item) => item.status === status).length] as const)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${count} ${STATUS_LABEL[status]}`);
  return {
    summary: `${done}/${items.length}`,
    lines: [...items.filter((item) => keep.has(item)).map(row), `+${hidden.length} more (${counts.join(", ")})`],
  };
}

/** `~/…` for paths under the home directory, as Pi's footer shows them. */
export function tildify(path: string, home = homedir()): string {
  if (!home || home === "/") return path;
  if (path === home) return "~";
  return path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
}

export function workspacePanel(rawCwd: string, branch?: string, session?: string): PanelData {
  const cwd = tildify(rawCwd);
  return { summary: [session, cwd, branch].filter(Boolean).join(" · "), lines: [] };
}

export function usagePanel(tokens: string, cost: string, speed?: string): PanelData {
  return { summary: `${tokens} · ${cost}`, lines: speed ? [speed] : [] };
}

export function subagentsPanel(runs: readonly SubagentRun[]): PanelData {
  const active = runs.filter((run) => run.state === "running" || run.state === "queued");
  return {
    summary: `${active.length} active`,
    lines: runs.map((run) => `${RUN_ICON[run.state]} ${run.name}${run.elapsed ? ` · ${run.elapsed}` : ""}${run.cost ? ` · ${run.cost}` : ""}`),
  };
}

export function toolsPanel(active: readonly string[], available: number): PanelData {
  return {
    summary: `${active.length} active / ${available}`,
    lines: active.length > 0 ? [...active] : ["no tools running"],
  };
}

export function alertsPanel(alerts: readonly string[]): PanelData {
  return { summary: `${alerts.length}`, lines: alerts.length > 0 ? [...alerts] : ["none"] };
}

export function diagnosticsPanel(items: readonly string[], available: boolean, reason?: string): PanelData {
  if (!available) return { summary: "-", available: false, ...(reason ? { unavailableReason: reason } : {}) };
  return { summary: `${items.length}`, lines: items.length > 0 ? [...items] : ["no diagnostics"] };
}
