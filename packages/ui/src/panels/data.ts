import { homedir } from "node:os";
import { sep } from "node:path";
import type { PanelData } from "./stack.js";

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
    lines: [`${contextBar(percent)}`, `${used} / ${total}${cache ? ` · cache ${cache}` : ""}`],
  };
}

export function todosPanel(items: readonly TodoItem[]): PanelData {
  const open = items.filter((item) => item.status !== "completed");
  return {
    summary: `${open.length} open`,
    lines: items.length > 0 ? items.map((item) => `${ICON[item.status]} ${item.text}`) : ["no todos"],
  };
}

/** `~/…` for paths under the home directory, as Pi's footer shows them. */
export function tildify(path: string, home = homedir()): string {
  if (!home || home === "/") return path;
  if (path === home) return "~";
  return path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
}

export function workspacePanel(rawCwd: string, branch?: string): PanelData {
  const cwd = tildify(rawCwd);
  return { summary: branch ? `${cwd} · ${branch}` : cwd, lines: [cwd, ...(branch ? [branch] : [])] };
}

export function usagePanel(tokens: string, cost: string, speed?: string): PanelData {
  return { summary: `${tokens} · ${cost}`, lines: [tokens, cost, ...(speed ? [speed] : [])] };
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
