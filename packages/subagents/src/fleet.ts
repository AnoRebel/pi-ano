import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, matchesKey, truncateToWidth, type Component, type Focusable, type TUI } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { errorText, isLive, type RunRecord } from "./types.ts";
import type { ChainRecord } from "./workflows.ts";
import { HumanState, stateLabel, taskTitle } from "./presentation.ts";
import { formatElapsed, plain } from "./ui.ts";
import { formatUsage, usageTotals } from "./usage.ts";

/** The pi-ano sidebar's column lease (pi-ano-shared `COLUMN_LEASE_KEY`), read without depending on pi-ano. */
const LEASE = Symbol.for("pi-ano.column-lease.v1");
function columnLease(): { side: "left" | "right"; columns(): number } | undefined {
  return (globalThis as { [LEASE]?: { side: "left" | "right"; columns(): number } })[LEASE];
}
/** The columns beside the sidebar and the offset that centers an overlay in them (as pi-ano-shared `mainColumn`). */
export function mainColumn(columns: number): { columns: number; offsetX: number } {
  const lease = columnLease();
  const reserved = lease ? Math.min(Math.max(0, lease.columns()), Math.max(0, columns - 20)) : 0;
  if (!lease || reserved <= 0) return { columns, offsetX: 0 };
  const shift = Math.round(reserved / 2);
  return { columns: columns - reserved, offsetX: lease.side === "right" ? -shift : shift };
}
/** pi-ano's dialog placement for `subagent` (<agent>/pi-ano/dialogs.json); inline when unset or unreadable. */
export function dialogPlacement(): "inline" | "centered" | "auto" {
  try {
    const raw = JSON.parse(readFileSync(path.join(getAgentDir(), "pi-ano", "dialogs.json"), "utf8")) as { default?: unknown; perDialog?: { subagent?: unknown } };
    const value = raw.perDialog?.subagent ?? raw.default;
    return value === "centered" || value === "auto" ? value : "inline";
  } catch { return "inline"; }
}

/** A full-height overlay in the main column: the sidebar's column lease stays visible. */
export function threadOverlay() {
  const columns = process.stdout.columns ?? 80;
  const main = mainColumn(columns);
  const reserved = columns - main.columns;
  if (reserved <= 0) return { anchor: "top-left" as const, width: "100%" as const, maxHeight: "100%" as const, margin: 0 };
  return { anchor: "top-left" as const, width: main.columns, maxHeight: "100%" as const, margin: 0,
    ...(columnLease()?.side === "left" ? { col: reserved } : {}) };
}

const HINT = "↑↓ select · Enter open · s stop · r resume · x clear · X clear finished · Esc close";

export interface FleetActions {
  runs(): RunRecord[];
  chains(): ChainRecord[];
  open(id: string): void;
  stop(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  subscribe(listener: () => void): () => void;
  /** Messages a run sent or received. */
  mail?(id: string): number;
  /** Clears settled runs from the roster, panel and fleet. */
  dismiss?(ids: string[]): void;
}

interface Row { id: string; depth: number; chain?: ChainRecord; run?: RunRecord }

/** Chains first with their runs beneath, then lone runs; nested runs sit under their parent. */
export function fleetRows(runs: RunRecord[], chains: ChainRecord[]): Row[] {
  const rows: Row[] = [];
  const byParent = new Map<string, RunRecord[]>();
  for (const run of runs) if (run.parent) byParent.set(run.parent, [...byParent.get(run.parent) ?? [], run]);
  const add = (run: RunRecord, depth: number) => {
    rows.push({ id: run.id, depth, run });
    for (const child of byParent.get(run.id) ?? []) add(child, depth + 1);
  };
  const ids = new Set(chains.map(chain => chain.id));
  for (const chain of chains) {
    rows.push({ id: chain.id, depth: 0, chain });
    for (const run of runs) if (run.group === chain.id && !run.parent) add(run, 1);
  }
  for (const run of runs) if (!(run.group && ids.has(run.group)) && !(run.parent && runs.some(other => other.id === run.parent))) add(run, 0);
  return rows;
}

/** Every run and chain of this session: Enter opens a thread, s stops, r resumes. */
export class FleetView implements Component, Focusable {
  focused = true;
  private selected = 0;
  private note = HINT;
  /** Set when the pending confirmation also clears the run once it stopped. */
  private confirmClear = false;
  private confirm?: string;
  private readonly unsubscribe: () => void;
  private readonly tick: ReturnType<typeof setInterval>;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly actions: FleetActions;
  private readonly state: HumanState;
  private readonly done: () => void;
  constructor(tui: TUI, theme: Theme, actions: FleetActions, state: HumanState, done: () => void) {
    this.tui = tui; this.theme = theme; this.actions = actions; this.state = state; this.done = done;
    this.unsubscribe = actions.subscribe(() => tui.requestRender());
    this.tick = setInterval(() => tui.requestRender(), 1000);
    (this.tick as { unref?: () => void }).unref?.();
  }
  dispose(): void { clearInterval(this.tick); this.unsubscribe(); this.done(); }
  invalidate(): void {}
  private rows(): Row[] { return fleetRows(this.actions.runs().filter(run => !this.state.dismissed.has(run.id)), this.actions.chains()); }
  handleInput(data: string): void {
    const rows = this.rows();
    const row = rows[Math.min(this.selected, rows.length - 1)];
    if (this.confirm) {
      const id = this.confirm, clear = this.confirmClear;
      if (matchesKey(data, "enter") || data === "y") {
        void this.act(async () => { await this.actions.stop(id); if (clear) this.actions.dismiss?.([id]); }, clear ? "Stopped and cleared" : "Stop requested");
      } else this.note = "Stop cancelled";
      this.confirm = undefined; this.confirmClear = false;
      this.tui.requestRender(); return;
    }
    if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || data === "q") { this.dispose(); return; }
    if (matchesKey(data, "up")) this.selected = Math.max(0, this.selected - 1);
    else if (matchesKey(data, "down")) this.selected = Math.min(Math.max(0, rows.length - 1), this.selected + 1);
    else if (row && (matchesKey(data, "enter") || matchesKey(data, "space"))) {
      if (row.run) { this.dispose(); this.actions.open(row.run.id); return; }
      this.note = "Chains have no thread; open one of their runs";
    } else if (row && data === "s") {
      const live = row.run ? isLive(row.run.state) : row.chain?.state === "running";
      if (!live) this.note = "Already settled";
      else { this.confirm = row.id; this.note = "Stop it? Enter or y confirms, any other key cancels"; }
    } else if (row?.run && data === "r") void this.act(() => this.actions.resume(row.run!.id), "Resume requested");
    else if (row?.run && this.actions.dismiss && (data === "x" || matchesKey(data, "delete"))) {
      if (isLive(row.run.state)) { this.confirm = row.id; this.confirmClear = true; this.note = "Still running: stop and clear it? Enter or y confirms, any other key cancels"; }
      else { this.actions.dismiss([row.run.id]); this.note = "Cleared"; }
    } else if (this.actions.dismiss && data === "X") {
      const settled = this.actions.runs().filter(run => !isLive(run.state) && !this.state.dismissed.has(run.id)).map(run => run.id);
      if (settled.length) this.actions.dismiss(settled);
      this.note = settled.length ? `Cleared ${settled.length} finished run${settled.length === 1 ? "" : "s"}` : "Nothing finished to clear";
    }
    this.tui.requestRender();
  }
  private async act(work: () => Promise<void>, ok: string): Promise<void> {
    try { await work(); this.note = ok; } catch (error) { this.note = plain(errorText(error)); }
    this.tui.requestRender();
  }
  render(width: number): string[] {
    const runs = this.actions.runs(), rows = this.rows(), inner = Math.max(10, width);
    this.state.remember(runs);
    this.selected = Math.min(this.selected, Math.max(0, rows.length - 1));
    const totals = usageTotals(runs);
    const lines = [this.theme.fg("accent", truncateToWidth(`Sub-agents · ${runs.filter(run => isLive(run.state)).length} live · ${runs.length} total · ${formatUsage(totals.usage)}`, inner))];
    if (!rows.length) lines.push(this.theme.fg("dim", "  No runs in this session."));
    const capacity = Math.max(3, (this.tui.terminal?.rows ?? 24) - 8);
    const start = Math.max(0, Math.min(this.selected - Math.floor(capacity / 2), rows.length - capacity));
    for (const [index, row] of rows.slice(start, start + capacity).entries()) {
      const selected = start + index === this.selected;
      const indent = "  ".repeat(row.depth);
      const text = row.chain
        ? `${indent}⛓ ${plain(row.chain.name)} · ${row.chain.stage ? plain(row.chain.stage, 80) : `step ${row.chain.step}/${row.chain.steps}`} · ${row.chain.state}${row.chain.usage ? ` · ${formatUsage(row.chain.usage)}` : ""}`
        : `${indent}${this.state.name(row.run!)} · ${taskTitle(row.run!.task)} · ${stateLabel(row.run!)} · ${formatElapsed(row.run!.elapsedMs)}`
          + `${row.run!.currentTool ? ` · ${plain(row.run!.currentTool, 32)}` : ""}${row.run!.usage ? ` · ${formatUsage(row.run!.usage, row.run!.usagePartial)}` : ""}`
          + `${row.run!.worktree && !row.run!.worktree.merged ? ` · ⎇ ${row.run!.worktree.branch}` : ""}`
          + `${this.actions.mail?.(row.run!.id) ? ` · ✉ ${this.actions.mail(row.run!.id)}` : ""}`;
      const color = selected ? "accent" : row.run?.question ? "warning" : row.run && isLive(row.run.state) || row.chain?.state === "running" ? "text" : "dim";
      lines.push(this.theme.fg(color, truncateToWidth(`${selected ? `${CURSOR_MARKER}› ` : "  "}${text}`, inner)));
    }
    lines.push(this.theme.fg("dim", truncateToWidth(this.note, inner)));
    return lines;
  }
}

/** Opens the fleet with the dialog placement configured for `subagent` in pi-ano's dialogs.json. */
export async function openFleet(ctx: ExtensionContext, actions: FleetActions, state: HumanState): Promise<void> {
  const placement = dialogPlacement();
  const rows = fleetRows(actions.runs(), actions.chains()).length + 3;
  const centered = placement === "centered" || (placement === "auto" && rows > Math.max(0, (process.stdout.rows ?? 24) - 8));
  await ctx.ui.custom<void>((tui, theme, _keys, done) => new FleetView(tui, theme, actions, state, () => done()), centered ? {
    overlay: true,
    overlayOptions: () => {
      const main = mainColumn(process.stdout.columns ?? 80);
      return { anchor: "center", width: Math.max(20, main.columns - 2), maxHeight: "90%", margin: 1, ...(main.offsetX ? { offsetX: main.offsetX } : {}) };
    },
  } : undefined);
}
