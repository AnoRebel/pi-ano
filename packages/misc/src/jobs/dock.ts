import type { Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, matchesKey, truncateToWidth, type Component, type Focusable, type TUI } from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { clean, duration, logSize, readRange, stateText, type Job } from "./store.ts";

export interface DockActions {
  jobs(): Job[];
  kill(job: Job): Promise<Job>;
  rerun(job: Job): Job;
  /** Copies text to the clipboard; undefined when the host has no clipboard. */
  copy?(text: string): Promise<void>;
  seen(job: Job): void;
  /** Deletes a finished job's folder and log. */
  remove?(job: Job): void;
  /** The dock closed. */
  closed(): void;
}

const ICON: Record<Job["state"], string> = { running: "●", done: "✓", failed: "✗", killed: "■", lost: "?" };
const COLOR: Record<Job["state"], "accent" | "success" | "error" | "warning" | "muted"> = { running: "accent", done: "success", failed: "error", killed: "warning", lost: "muted" };
const TAIL_BYTES = 128 * 1024;
const tildify = (file: string) => { const home = homedir(); return file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file; };
const ago = (iso: string | undefined, now: number) => {
  if (!iso) return "";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};
/** Running first, then the newest finished. */
export const dockOrder = (jobs: Job[]) => [...jobs].sort((a, b) =>
  Number(b.state === "running") - Number(a.state === "running") || (b.endedAt ?? b.startedAt).localeCompare(a.endedAt ?? a.startedAt));

/** The footer dock: every job of the project, a live output tail, and stop / rerun / copy. */
export class JobsDock implements Component, Focusable {
  focused = true;
  readonly capturesViewportInput = true;
  private selected = 0;
  private detail?: string;
  /** Lines scrolled up from the bottom of the detail output; 0 follows the tail. */
  private scroll = 0;
  private note = "";
  private confirm?: { ids: string[]; label: string; remove?: boolean };
  private cache?: { id: string; size: number; lines: string[] };
  private readonly tick: ReturnType<typeof setInterval>;
  private closed = false;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly actions: DockActions;
  private readonly done: () => void;

  constructor(tui: TUI, theme: Theme, actions: DockActions, done: () => void, open?: string) {
    this.tui = tui; this.theme = theme; this.actions = actions; this.done = done;
    const jobs = this.list();
    if (open) { const index = jobs.findIndex(job => job.id === open); if (index >= 0) { this.selected = index; this.detail = open; } }
    for (const job of jobs) if (job.state !== "running" && !job.seen) actions.seen(job);
    this.tick = setInterval(() => tui.requestRender(), 1000);
    (this.tick as { unref?: () => void }).unref?.();
  }
  dispose(): void {
    if (this.closed) return;
    this.closed = true; clearInterval(this.tick);
    // What ended while the dock was open was seen too.
    for (const job of this.actions.jobs()) if (job.state !== "running" && !job.seen) this.actions.seen(job);
    this.actions.closed(); this.done();
  }
  invalidate(): void { this.cache = undefined; }

  private list(): Job[] { return dockOrder(this.actions.jobs()); }
  private current(jobs: Job[]): Job | undefined {
    if (this.detail) return jobs.find(job => job.id === this.detail);
    return jobs[Math.min(this.selected, jobs.length - 1)];
  }
  private rows(): number { return this.tui.terminal?.rows ?? process.stdout.rows ?? 24; }
  /** Output lines the detail view shows. */
  private outputHeight(): number { return Math.max(4, Math.floor(this.rows() * 0.9) - 7); }

  /** The log's last 128 KiB as clean lines, re-read only when it grew. */
  private output(job: Job): string[] {
    const size = logSize(job.log);
    if (this.cache?.id === job.id && this.cache.size === size) return this.cache.lines;
    let lines: string[] = [];
    try {
      const from = Math.max(0, size - TAIL_BYTES);
      let text = clean(readRange(job.log, from, size - from).toString("utf8"));
      if (from > 0) text = text.slice(text.indexOf("\n") + 1);
      lines = text.replace(/\n$/, "").split("\n");
      if (lines.length === 1 && lines[0] === "") lines = [];
    } catch { lines = []; }
    this.cache = { id: job.id, size, lines };
    return lines;
  }

  handleInput(data: string): void {
    const jobs = this.list();
    const job = this.current(jobs);
    if (this.confirm) {
      const { ids, label, remove } = this.confirm;
      this.confirm = undefined;
      if (matchesKey(data, "enter") || matchesKey(data, "y")) void this.stop(jobs.filter(item => ids.includes(item.id)), label, remove);
      else this.note = remove ? "Kept" : "Not stopped";
      this.tui.requestRender(); return;
    }
    this.note = "";
    if (matchesKey(data, "escape") || matchesKey(data, "q") || matchesKey(data, "ctrl+c")) { this.dispose(); return; }
    if (this.detail) {
      const total = job ? this.output(job).length : 0, page = this.outputHeight();
      const max = Math.max(0, total - page);
      if (matchesKey(data, "left") || matchesKey(data, "backspace")) { this.detail = undefined; this.scroll = 0; }
      else if (matchesKey(data, "up")) this.scroll = Math.min(max, this.scroll + 1);
      else if (matchesKey(data, "down")) this.scroll = Math.max(0, this.scroll - 1);
      else if (matchesKey(data, "pageUp")) this.scroll = Math.min(max, this.scroll + page);
      else if (matchesKey(data, "pageDown")) this.scroll = Math.max(0, this.scroll - page);
      else if (matchesKey(data, "end") || matchesKey(data, "r")) { this.scroll = 0; this.cache = undefined; }
      else if (matchesKey(data, "home")) this.scroll = max;
      else this.act(data, job, jobs);
    } else {
      const page = Math.max(1, this.listHeight(jobs.length));
      if (matchesKey(data, "up")) this.selected = Math.max(0, this.selected - 1);
      else if (matchesKey(data, "down")) this.selected = Math.min(Math.max(0, jobs.length - 1), this.selected + 1);
      else if (matchesKey(data, "pageUp")) this.selected = Math.max(0, this.selected - page);
      else if (matchesKey(data, "pageDown")) this.selected = Math.min(Math.max(0, jobs.length - 1), this.selected + page);
      else if (job && (matchesKey(data, "enter") || matchesKey(data, "right"))) { this.detail = job.id; this.scroll = 0; this.actions.seen(job); }
      else this.act(data, job, jobs);
    }
    this.tui.requestRender();
  }

  private act(data: string, job: Job | undefined, jobs: Job[]): void {
    if (matchesKey(data, "shift+k")) {
      const running = jobs.filter(item => item.state === "running");
      if (!running.length) { this.note = "Nothing is running"; return; }
      this.confirm = { ids: running.map(item => item.id), label: `${running.length} job${running.length === 1 ? "" : "s"}` };
      return;
    }
    if (matchesKey(data, "shift+x")) {
      const ended = jobs.filter(item => item.state !== "running");
      if (!this.actions.remove) return;
      if (!ended.length) { this.note = "Nothing finished to clear"; return; }
      this.confirm = { ids: ended.map(item => item.id), label: `${ended.length} finished job${ended.length === 1 ? "" : "s"}`, remove: true };
      return;
    }
    if (!job) return;
    if (matchesKey(data, "x") || matchesKey(data, "delete")) {
      if (!this.actions.remove) return;
      if (job.state === "running") { this.confirm = { ids: [job.id], label: job.name, remove: true }; return; }
      this.removeJobs([job]);
      this.note = `Cleared ${job.name}`;
      return;
    }
    if (matchesKey(data, "k")) {
      if (job.state !== "running") this.note = `${job.name} already ended`;
      else this.confirm = { ids: [job.id], label: job.name };
    } else if (matchesKey(data, "shift+r")) {
      try {
        const next = this.actions.rerun(job);
        this.note = `Started again as ${next.id}`;
        if (this.detail) { this.detail = next.id; this.scroll = 0; } else this.selected = 0;
      } catch (error) { this.note = `Could not rerun: ${error instanceof Error ? error.message : String(error)}`; }
    } else if (matchesKey(data, "c")) {
      if (!this.actions.copy) { this.note = `Log: ${job.log}`; return; }
      this.actions.copy(job.log).then(() => { this.note = "Log path copied"; this.tui.requestRender(); },
        () => { this.note = `Could not copy; log: ${job.log}`; this.tui.requestRender(); });
    }
  }

  private removeJobs(jobs: Job[]): number {
    let failed = 0;
    for (const job of jobs) { try { this.actions.remove!(job); } catch { failed++; } }
    if (this.detail && jobs.some(job => job.id === this.detail)) { this.detail = undefined; this.scroll = 0; }
    this.cache = undefined;
    return failed;
  }

  private async stop(jobs: Job[], label: string, remove = false): Promise<void> {
    const running = jobs.filter(job => job.state === "running");
    this.note = running.length ? `Stopping ${label}…` : `Clearing ${label}…`;
    this.tui.requestRender();
    const results = await Promise.allSettled(running.map(job => this.actions.kill(job)));
    const failed = results.filter(result => result.status === "rejected").length;
    if (remove) {
      // A job that would not stop keeps its folder: deleting it would lose the only handle on a live process.
      const stopped = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      const gone = this.removeJobs([...jobs.filter(job => job.state !== "running"), ...stopped]);
      this.note = failed || gone ? `Could not clear ${failed + gone} of ${jobs.length}` : `Cleared ${label}`;
    } else this.note = failed ? `Could not stop ${failed} of ${jobs.length}` : `Stopped ${label}`;
    this.cache = undefined;
    if (!this.closed) this.tui.requestRender();
  }

  private listHeight(count: number): number { return Math.max(1, Math.min(count, Math.floor(this.rows() * 0.9) - 12, 10)); }

  private line(job: Job, width: number, selected: boolean, now: number): string {
    const when = job.state === "running" ? duration(job, now) : `${duration(job, now)} · ${ago(job.endedAt, now)}`;
    const right = `${stateText(job)} · ${when}`;
    const left = `${selected ? "›" : " "} ${ICON[job.state]} `;
    const name = truncateToWidth(job.name, Math.max(4, width - left.length - right.length - 3), "…");
    const pad = " ".repeat(Math.max(1, width - left.length - name.length - right.length - 1));
    const text = `${left}${name}${pad}${right}`;
    if (selected) return `${CURSOR_MARKER}${this.theme.fg("accent", truncateToWidth(text, width, ""))}`;
    return `${this.theme.fg(COLOR[job.state], left)}${this.theme.fg(job.state === "running" ? "text" : "muted", truncateToWidth(`${name}${pad}${right}`, Math.max(0, width - left.length), ""))}`;
  }

  render(width: number): string[] {
    const w = Math.max(20, width), now = Date.now(), t = this.theme;
    const jobs = this.list();
    if (this.detail && !jobs.some(job => job.id === this.detail)) this.detail = undefined;
    this.selected = Math.min(this.selected, Math.max(0, jobs.length - 1));
    const job = this.current(jobs);
    const rule = t.fg("dim", "─".repeat(w));
    const fit = (text: string) => truncateToWidth(text, w, "…");
    const running = jobs.filter(item => item.state === "running").length;
    const out: string[] = [];
    const hints = (keys: string) => this.confirm
      ? t.fg("warning", fit(this.confirm.remove
        ? `Clear ${this.confirm.label}?${this.confirm.ids.some(id => jobs.find(item => item.id === id)?.state === "running") ? " It is still running and will be stopped." : ""} Enter or y clears; any other key keeps it`
        : `Stop ${this.confirm.label}? Enter or y stops it; any other key keeps it running`))
      : t.fg("dim", fit(this.note ? `${this.note} · ${keys}` : keys));
    if (this.detail && job) {
      out.push(t.fg("accent", fit(`${ICON[job.state]} ${job.name} · ${stateText(job)} · ${duration(job, now)}`)));
      out.push(t.fg("text", fit(`$ ${job.command.replace(/\s*\n\s*/g, " ⏎ ")}`)));
      out.push(t.fg("muted", fit(`${job.id} · ${tildify(job.cwd)}${job.state === "running" ? ` · pid ${job.pid}` : ""} · started ${new Date(job.startedAt).toTimeString().slice(0, 8)} · ${tildify(job.log)}`)));
      out.push(rule);
      const lines = this.output(job), height = this.outputHeight();
      this.scroll = Math.min(this.scroll, Math.max(0, lines.length - height));
      const end = lines.length - this.scroll;
      const shown = lines.slice(Math.max(0, end - height), end);
      if (!shown.length) out.push(t.fg("dim", fit(job.state === "running" ? "  (no output yet)" : "  (no output)")));
      for (const text of shown) out.push(fit(`  ${text}`));
      for (let i = shown.length || 1; i < Math.min(height, 4); i++) out.push("");
      const where = this.scroll ? `paused · ${this.scroll} lines up · End follows` : job.state === "running" ? "following" : `${lines.length} lines`;
      out.push(rule);
      out.push(hints(`${where} · ← back · ↑↓ PgUp PgDn scroll · ${job.state === "running" ? "k stop · " : ""}R rerun · c copy log path · x clear · Esc close`));
      return out;
    }
    const finished = jobs.length - running;
    out.push(t.fg("accent", fit(`Background jobs · ${running} running · ${finished} finished`)));
    if (!jobs.length) {
      out.push(t.fg("dim", fit("  No jobs in this project yet. The agent starts them with the background tool.")));
      out.push(hints("Esc close"));
      return out;
    }
    const height = this.listHeight(jobs.length);
    const start = Math.max(0, Math.min(this.selected - Math.floor(height / 2), jobs.length - height));
    if (start > 0) out.push(t.fg("dim", fit(`  ↑ ${start} more`)));
    for (let i = start; i < Math.min(jobs.length, start + height); i++) out.push(this.line(jobs[i]!, w, i === this.selected, now));
    if (start + height < jobs.length) out.push(t.fg("dim", fit(`  ↓ ${jobs.length - start - height} more`)));
    if (job) {
      out.push(t.fg("dim", fit(`── ${job.name} ${"─".repeat(w)}`)));
      const tail = this.output(job).slice(-5);
      if (!tail.length) out.push(t.fg("dim", fit("  (no output yet)")));
      for (const text of tail) out.push(t.fg("muted", fit(`  ${text}`)));
    }
    out.push(rule);
    out.push(hints(`↑↓ select · Enter details${job?.state === "running" ? " · k stop" : ""}${running ? " · K stop all" : ""} · R rerun · c copy log path · x clear · X clear finished · Esc close`));
    return out;
  }
}
