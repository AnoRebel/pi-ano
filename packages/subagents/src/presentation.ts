// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { isLive, type RunRecord } from "./types.ts";

export function safeText(value: string, max = 180): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").slice(0, max);
}
export function taskTitle(task: string): string {
  return safeText(task.split(/\r?\n/)[0] ?? task, 72).replace(/\s+/g, " ").trim();
}
export function stateLabel(run: RunRecord): string {
  if (run.question) return "Needs reply";
  if (run.side && run.state === "completed") return "Answered";
  if (run.state === "completed" && run.notificationError) return "Finished · report saved · delivery warning";
  if (run.state === "failed" && run.resume?.eligible) return "Failed · resumable";
  if (run.state === "interrupted") return run.resume?.eligible ? "Interrupted · resumable" : "Interrupted";
  if (run.watchdog && !isLive(run.state)) return "Stopped by run guard";
  return ({ starting: "Starting", running: "Running", waiting_for_agent: "Needs reply", cancelling: "Stopping",
    cleanup_unknown: "Cleanup unknown", completed: "Finished · report saved", failed: "Failed", cancelled: "Cancelled" })[run.state];
}
/** Compact multi-result headings never attribute the whole batch to its last member. */
/** A question heading names the triggering run, so any carried result needs a count; a lone finish keeps its own heading. */
export function batchSummary(finished: RunRecord[], question = false): string | undefined {
  if (finished.length < (question ? 1 : 2)) return undefined;
  const counts = new Map<string, number>();
  for (const run of finished) {
    const label = run.state === "completed" ? "finished" : run.state === "cleanup_unknown" ? "cleanup unknown" : run.state;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return `${finished.length} result${finished.length === 1 ? "" : "s"} · ${[...counts].map(([label, count]) => `${count} ${label}`).join(" · ")}`;
}

export interface Draft { text: string; questionId?: string; scroll: number; expanded: boolean; pageEnd?: number }
/** Presentation only: exact UUIDs still route every action through the manager. */
export class HumanState {
  private readonly ordinals = new Map<string, number>();
  private readonly sides = new Map<string, number>();
  private readonly read = new Map<string, string>();
  readonly drafts = new Map<string, Draft>();
  /** Settled runs the person cleared away: hidden from the roster, panel and fleet; their artifacts stay. */
  readonly dismissed = new Set<string>();
  selected?: string;
  open?: string;
  /** The current side thread's run: listed in the roster even once it answered. */
  keep?: string;
  remember(runs: RunRecord[]): void {
    for (const run of runs) {
      const counter = run.side && run.agent === "btw" ? this.sides : this.ordinals;
      if (!counter.has(run.id)) counter.set(run.id, counter.size + 1);
    }
  }
  name(run: RunRecord): string {
    this.remember([run]);
    // Side questions read as "btw", then "btw 2"…: the person's own threads, named by their question beside it. A goal's planner is named like any run.
    if (run.side && run.agent === "btw") { const nth = this.sides.get(run.id)!; return nth === 1 ? "btw" : `btw ${nth}`; }
    const role = safeText(run.agent, 32).replace(/-/g, " ");
    return `${role.charAt(0).toUpperCase()}${role.slice(1)} ${this.ordinals.get(run.id)}`;
  }
  title(run: RunRecord): string { return `${this.name(run)} · ${taskTitle(run.task)}`; }
  markRead(run: RunRecord): void { this.read.set(run.id, this.revision(run)); }
  unread(run: RunRecord): boolean { return this.read.get(run.id) !== this.revision(run); }
  visible(runs: RunRecord[]): RunRecord[] {
    this.remember(runs);
    return runs.filter(run => !this.dismissed.has(run.id) && (isLive(run.state) || run.id === this.keep));
  }
  recent(runs: RunRecord[]): RunRecord[] {
    return runs.filter(run => !isLive(run.state) && !this.dismissed.has(run.id) && !this.unread(run) && run.id !== this.selected && run.id !== this.open).slice(-6).reverse();
  }
  draft(run: RunRecord): Draft {
    let draft = this.drafts.get(run.id);
    if (!draft) { draft = { text: "", questionId: run.question?.id, scroll: 0, expanded: false }; this.drafts.set(run.id, draft); }
    return draft;
  }
  private revision(run: RunRecord): string { return `${run.state}:${run.question?.id ?? ""}:${run.endedAt ?? ""}:${run.error ?? ""}:${run.notificationError ?? ""}`; }
}
