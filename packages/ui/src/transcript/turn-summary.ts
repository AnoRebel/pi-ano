// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * A receipt under each agent run: "Worked for 1m 5s · 14:03 · 6 actions (3 inspected · 2 edited · 1 ran)",
 * the files the run changed through edit/write, and (expanded with Pi's tool-expand key) the run's
 * tool log. It is a custom session entry (`pi.appendEntry` + `registerEntryRenderer`): Pi renders it
 * in the transcript and on resume but never puts custom entries in the model's context.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, type Component } from "@earendil-works/pi-tui";
import { isAbsolute, relative } from "node:path";

export const TURN_ENTRY = "pi-ano-ui.turn";
const MAX_LOG = 100;
const MAX_TITLE = 160;

export interface TurnLogItem {
  tool: string;
  title: string;
  error?: boolean;
}

/** Persisted in the session; keep it small (titles only, no tool output). */
export interface TurnRecord {
  v: 1;
  elapsedMs: number;
  finishedAt: number;
  actions: number;
  breakdown: string;
  files: string[];
  log: TurnLogItem[];
}

export interface TurnSummaryFlags {
  turnLog: boolean;
  filesModified: boolean;
}

type ThemeLike = { fg(color: string, text: string): string };

export function isShellTool(toolName: string): boolean {
  return toolName === "bash" || toolName === "powershell";
}

export function eventTitle(toolName: string, input: Record<string, unknown> | undefined): string {
  const text = (key: string) => (typeof input?.[key] === "string" ? (input[key] as string) : undefined);
  const path = text("path");
  const command = text("command");
  const pattern = text("pattern");
  if (toolName === "read" || toolName === "edit" || toolName === "write") return path ? `${toolName} ${path}` : toolName;
  if (isShellTool(toolName)) return command ? `${toolName} ${command}` : toolName;
  if (toolName === "subagent") return [text("agent"), text("task")].filter(Boolean).join(" · ") || "subagent";
  if (path) return `${toolName} ${path}`;
  if (pattern) return `${toolName} ${pattern}`;
  return toolName;
}

type ActivityCategory = "inspected" | "edited" | "ran" | "delegated";
const INSPECTION_TOOLS = new Set(["read", "grep", "find", "ls"]);
const ACTIVITY_CATEGORIES: ActivityCategory[] = ["inspected", "edited", "ran", "delegated"];

function activityCategory(toolName: string): ActivityCategory | undefined {
  if (INSPECTION_TOOLS.has(toolName)) return "inspected";
  if (toolName === "edit" || toolName === "write") return "edited";
  if (isShellTool(toolName)) return "ran";
  if (toolName === "subagent") return "delegated";
  return undefined;
}

/** Disjoint activity counts, e.g. "3 inspected · 2 edited · 1 ran". */
export function turnImpact(tools: readonly string[]): string {
  const counts = new Map<ActivityCategory, number>();
  for (const tool of tools) {
    const category = activityCategory(tool);
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return ACTIVITY_CATEGORIES.flatMap((category) => (counts.get(category) ? [`${counts.get(category)} ${category}`] : [])).join(" · ");
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

const clip = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
};

/** Tool calls observed between agent_start and agent_end. */
export class TurnTracker {
  private startedAt: number | null = null;
  private calls = new Map<string, { tool: string; title: string; path?: string; error?: boolean; done: boolean }>();

  start(now: number): void {
    this.startedAt = now;
    this.calls.clear();
  }

  toolStart(id: string, tool: string, args: unknown): void {
    if (this.startedAt === null) return;
    const input = args && typeof args === "object" ? (args as Record<string, unknown>) : undefined;
    const path = (tool === "edit" || tool === "write") && typeof input?.path === "string" ? input.path : undefined;
    this.calls.set(id, { tool, title: clip(eventTitle(tool, input)), path, done: false });
  }

  toolEnd(id: string, tool: string, isError: boolean): void {
    if (this.startedAt === null) return;
    const call = this.calls.get(id) ?? { tool, title: tool, done: false };
    call.done = true;
    call.error = isError;
    this.calls.set(id, call);
  }

  /** The run's record, or undefined when no run was observed. Resets the tracker. */
  finish(now: number, cwd: string): TurnRecord | undefined {
    if (this.startedAt === null) return undefined;
    const calls = [...this.calls.values()];
    const files = new Set<string>();
    for (const call of calls) {
      if (!call.path || call.error || !call.done) continue;
      const rel = isAbsolute(call.path) ? relative(cwd, call.path) : call.path;
      files.add(rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : call.path);
    }
    const record: TurnRecord = {
      v: 1,
      elapsedMs: Math.max(0, now - this.startedAt),
      finishedAt: now,
      actions: calls.length,
      breakdown: turnImpact(calls.map((call) => call.tool)),
      files: [...files],
      log: calls.slice(0, MAX_LOG).map((call) => ({ tool: call.tool, title: call.title, ...(call.error ? { error: true } : {}) })),
    };
    this.reset();
    return record;
  }

  reset(): void {
    this.startedAt = null;
    this.calls.clear();
  }
}

function clock(at: number): string {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** Plain (uncolored) rows of a receipt; undefined when nothing is enabled to show. */
export function turnRows(record: TurnRecord, flags: TurnSummaryFlags, expanded: boolean): { text: string; tone: string }[] | undefined {
  const rows: { text: string; tone: string }[] = [];
  if (flags.turnLog) {
    const actions = record.actions === 0 ? "no tools" : `${record.actions} ${record.actions === 1 ? "action" : "actions"}`;
    const impact = record.breakdown ? ` (${record.breakdown})` : "";
    rows.push({ text: `Worked for ${formatDuration(record.elapsedMs)} · ${clock(record.finishedAt)} · ${actions}${impact}`, tone: "dim" });
  }
  if (flags.filesModified && record.files.length > 0) {
    const noun = record.files.length === 1 ? "file" : "files";
    rows.push({ text: `Modified ${record.files.length} ${noun}: ${record.files.join(", ")}`, tone: "muted" });
  }
  if (flags.turnLog && expanded) {
    for (const item of record.log) rows.push({ text: `  ${item.error ? "✗" : "✓"} ${item.title}`, tone: item.error ? "error" : "muted" });
    if (record.actions > record.log.length) rows.push({ text: `  … ${record.actions - record.log.length} more`, tone: "dim" });
  }
  return rows.length > 0 ? rows : undefined;
}

class TurnReceipt implements Component {
  private cache?: { width: number; lines: string[] };
  constructor(private readonly rows: { text: string; tone: string }[], private readonly theme: ThemeLike) {}
  invalidate(): void {
    this.cache = undefined;
  }
  render(width: number): string[] {
    if (width <= 1) return [];
    if (this.cache?.width === width) return this.cache.lines;
    // One column of padding, like Pi's own message text.
    const lines = this.rows.map((row) => ` ${this.theme.fg(row.tone, truncateToWidth(row.text, width - 1, "…"))}`);
    this.cache = { width, lines };
    return lines;
  }
}

function isTurnRecord(value: unknown): value is TurnRecord {
  const record = value as TurnRecord | undefined;
  return !!record && record.v === 1 && Array.isArray(record.files) && Array.isArray(record.log) && typeof record.elapsedMs === "number";
}

/**
 * Needs `registerEntryRenderer` and `appendEntry` (Pi 1.7 and 1.8); otherwise nothing is installed.
 * `flags` is read per render and per run, so toggles apply at once, also to receipts already shown.
 */
export function installTurnSummary(pi: ExtensionAPI, flags: () => TurnSummaryFlags): boolean {
  const host = pi as Partial<Pick<ExtensionAPI, "registerEntryRenderer" | "appendEntry">>;
  if (typeof host.registerEntryRenderer !== "function" || typeof host.appendEntry !== "function") return false;
  host.registerEntryRenderer.call(pi, TURN_ENTRY, (entry, options, theme) => {
    if (!isTurnRecord(entry.data)) return undefined;
    const rows = turnRows(entry.data, flags(), options.expanded);
    return rows ? new TurnReceipt(rows, theme) : undefined;
  });
  const tracker = new TurnTracker();
  pi.on("agent_start", () => tracker.start(Date.now()));
  pi.on("tool_execution_start", (event) => tracker.toolStart(event.toolCallId, event.toolName, event.args));
  pi.on("tool_execution_end", (event) => tracker.toolEnd(event.toolCallId, event.toolName, event.isError));
  pi.on("agent_end", (_event, ctx) => {
    const current = flags();
    const record = tracker.finish(Date.now(), ctx.cwd);
    // Headless runs (print, json, rpc) get no receipts in their session file.
    if (!record || ctx.mode !== "tui" || !turnRows(record, current, false)) return;
    try {
      host.appendEntry!.call(pi, TURN_ENTRY, record);
    } catch { /* Presentation only; never break the run's end. */ }
  });
  pi.on("session_shutdown", () => tracker.reset());
  return true;
}
