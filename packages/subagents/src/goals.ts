/**
 * `/goal`: the person's goals, built on missions. A read-only planner proposes an objective, ordered
 * tasks and completion requirements; the person starts, revises or drops the plan; Start runs it as a
 * mission (each task worked, then reviewed). One goal per session is in focus: a line above the input
 * shows its progress and expands to the task tree. An optional final audit checks the whole goal.
 *
 * Nothing here reaches the main agent: no tool, no skill text, no prompt hook. The planner and the
 * audit are the person's own runs (`side`), so they never wake it; the mission's own wake-up is the
 * only thing it gets, as for any mission.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { sideModel } from "./btw.ts";
import { atomicWrite, readJson } from "./detached.ts";
import { listMissions, MISSION_GATE, newMission, removeMission, saveMission, type Mission } from "./missions.ts";
import type { Owner } from "./owner.ts";
import { taskTitle } from "./presentation.ts";
import { parseTask } from "./tool.ts";
import { errorText, isLive, type Config, type RunRecord, type Task, type Thinking, type Usage } from "./types.ts";
import { formatElapsed, plain } from "./ui.ts";
import { compact, measuredUsage } from "./usage.ts";
import { MAX_PLAN, verdict, type Chain, type ChainRecord, type ChainState, type Step } from "./workflows.ts";

/** The focused goal of this session, saved so a /reload or restart keeps it (not sent to the model). */
export const GOAL_ENTRY = "pi-ano-subagents:goal";
/** Expands or collapses the progress line. Free in Pi 1.10 (thinking is Alt+T, the roster ↓/←, automode Shift+Tab). */
export const GOAL_KEY = "alt+g";
const WIDGET = "pi-ano-subagents:goal";
export const goalsRoot = (agentDir: string) => path.join(agentDir, "pi-ano", "subagents", "goals");
export const USAGE = "Usage: /goal <idea> plans a goal for you to confirm · /goal --direct <objective> starts at once · "
  + "/goal:list · /goal:status · /goal:focus [id] · /goal:pause · /goal:resume [note] · /goal:tweak <change> · /goal:clear";

export interface PlannedTask { title: string; task: string; template?: string; mode?: "inspect" | "edit" }
export interface GoalPlan { objective: string; requirements: string[]; tasks: PlannedTask[] }
export interface Goal {
  version: 1;
  /** The mission's ID. */
  id: string;
  project: string;
  createdAt: string;
  objective: string;
  requirements: string[];
  /** Task titles, in order; the mission's steps carry the briefs. */
  tasks: string[];
  audit?: { state: "running" | "pass" | "fail" | "error"; at: string; findings?: string; run?: string };
  archived?: { at: string; reason: "complete" | "cleared" };
}

/** What the extension lends: its owner (runs and chains) and settings. */
export interface GoalPort {
  agentDir: string;
  /** The session's owner and project, made on first use. */
  host(ctx: ExtensionContext): Promise<{ own: Owner; project: string }>;
  /** What a planner is told about the person's own agents ("" when there are none). */
  agents?(cwd: string): Promise<string>;
  /** The owner, if there is one yet (display only). */
  owner(): Owner | undefined;
  /** Throws while launches are blocked (unknown cleanup). */
  healthy(): void;
  /** goal settings, read fresh so a change applies to the next audit. */
  config(): Config["goal"];
  thinking(): Thinking;
}

const clean = (value: string, max: number) => plain(value.trim(), max).replace(/\s+/g, " ").trim();

/** A planner's report: the last ```json block, `{ objective, requirements, tasks: [{ title, task, template? }] }` (a bare task list works too). */
export function parseGoalPlan(report: string, allowEmpty = false): GoalPlan {
  const blocks = [...report.matchAll(/```json\s*([\s\S]*?)```/g)];
  const raw = blocks.at(-1)?.[1] ?? report.slice(report.indexOf("{"), report.lastIndexOf("}") + 1);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("the plan has no JSON block with an objective, tasks and requirements"); }
  if (Array.isArray(value)) value = { tasks: value };
  if (!value || typeof value !== "object") throw new Error("the plan is not a JSON object");
  const data = value as Record<string, unknown>;
  const list = data.tasks ?? [];
  if (!Array.isArray(list) || list.length > MAX_PLAN || (!allowEmpty && list.length < 1)) throw new Error(`the plan must list 1–${MAX_PLAN} tasks`);
  const tasks = list.map((item, index): PlannedTask => {
    if (!item || typeof item !== "object") throw new Error(`plan task ${index + 1} is not an object`);
    const entry = item as Record<string, unknown>;
    const parsed = parseTask({ task: entry.task, ...(entry.template === undefined && entry.mode === undefined ? { template: "worker" } : {}),
      ...(entry.template === undefined ? {} : { template: entry.template }), ...(entry.mode === undefined ? {} : { mode: entry.mode }) });
    const title = clean(typeof entry.title === "string" && entry.title.trim() ? entry.title : taskTitle(parsed.task), 80);
    return { title, task: parsed.task, ...(parsed.template ? { template: parsed.template } : {}), ...(parsed.mode ? { mode: parsed.mode } : {}) };
  });
  const requirements = (Array.isArray(data.requirements) ? data.requirements : [])
    .filter((item): item is string => typeof item === "string").map(item => clean(item, 400)).filter(Boolean).slice(0, 12);
  return { objective: typeof data.objective === "string" ? clean(data.objective, 600) : "", requirements, tasks };
}

const MARK = /^Goal task (\d+)\/\d+: /;
/** The mission's steps for these tasks, numbered from `offset + 1`; each is reviewed (the mission's gate). */
export function goalSteps(objective: string, tasks: PlannedTask[], offset = 0): Step[] {
  const total = offset + tasks.length;
  return tasks.map((item, index) => ({ gated: true, tasks: [{
    ...(item.template ? { template: item.template } : {}), ...(item.mode ? { mode: item.mode } : {}), ...(!item.template && !item.mode ? { template: "worker" } : {}),
    task: `Goal task ${offset + index + 1}/${total}: ${item.title}\n\n${item.task}\n\nThis task is one part of the goal: ${objective}\nDo this task only; the other tasks cover the rest.`,
  } satisfies Task] }));
}
/** What each task's review checks against: the objective, one task at a time. */
const reviewGoal = (objective: string) => `${objective} (review only the task reported below; the goal's other tasks cover the rest)`;

/** Which goal task a mission step belongs to (a review belongs to the task before it). */
function taskAt(plan: Step[], index: number): number {
  for (let i = Math.min(index, plan.length - 1); i >= 0; i--) {
    const found = plan[i]!.kind === "gate" ? undefined : MARK.exec(plan[i]!.tasks[0]?.task ?? "");
    if (found) return Number(found[1]);
  }
  return 1;
}
export interface Progress {
  done: number; total: number; current?: number; phase?: "working" | "reviewing" | "revising";
  state: ChainRecord["state"] | "unknown"; error?: string; usage?: Usage; startedAt?: string; endedAt?: string;
}
/** Tasks done, the current one and what it is doing, from the mission's saved or live state. */
export function goalProgress(goal: Pick<Goal, "tasks">, state: ChainState | undefined): Progress {
  const total = goal.tasks.length;
  if (!state) return { done: 0, total, state: "unknown" };
  const { plan, record } = state, at = state.done ?? 0;
  const base = { total, state: record.state, ...(record.error ? { error: record.error } : {}), ...(record.usage ? { usage: record.usage } : {}),
    startedAt: record.startedAt, ...(record.endedAt ? { endedAt: record.endedAt } : {}) };
  if (at >= plan.length) return { ...base, done: total };
  const step = plan[at]!, current = taskAt(plan, at);
  const phase = step.kind === "gate" ? "reviewing" : step.tasks[0]?.task.includes("## Review of your last attempt") ? "revising" : "working";
  return { ...base, done: Math.min(total, current - 1), current, phase };
}

/** Everything the progress line shows, computed once per tick (rendering only formats it). */
export interface GoalView {
  id: string; title: string; progress: Progress; tasks: string[]; requirements: string[]; objective: string;
  tokens?: number; question?: string; pausing?: boolean; audit?: Goal["audit"]; archived?: Goal["archived"]; review?: string;
}
export interface Planning { label: string; idea: string; since: number }

type Paint = Pick<Theme, "fg" | "bold">;
/** The compact line: `◎ Goal: Add CSV export · 2/5 tasks · now: Implement export · 12m · 48k tok`. */
/** Elapsed time and tokens, as shown at the end of the line. */
export function goalMeta(view: GoalView, now = Date.now()): string[] {
  const p = view.progress;
  return [p.startedAt ? formatElapsed((p.endedAt ? Date.parse(p.endedAt) : now) - Date.parse(p.startedAt)) : "", view.tokens ? `${compact(view.tokens)} tok` : ""].filter(Boolean);
}
export function goalLine(view: GoalView | undefined, planning: Planning | undefined, theme: Paint, width: number, now = Date.now(), hint = true): string {
  const sep = theme.fg("dim", " · ");
  if (planning) {
    return truncateToWidth(`${theme.fg("accent", "◎ Goal:")} ${theme.fg("muted", `${planning.label}…`)}${sep}${plain(planning.idea, 120)}${sep}${theme.fg("dim", formatElapsed(now - planning.since))}`, width);
  }
  if (!view) return "";
  const p = view.progress, title = view.tasks[(p.current ?? 1) - 1] ?? "";
  let status: string;
  if (view.archived?.reason === "complete" || (p.state === "completed" && view.audit?.state === "pass")) status = theme.fg("success", "✓ complete");
  else if (view.audit?.state === "running") status = theme.fg("accent", "auditing…");
  else if (view.audit?.state === "fail") status = theme.fg("warning", "audit failed · /goal:resume fixes it");
  else if (view.audit?.state === "error") status = theme.fg("warning", "audit did not finish · /goal:resume runs it again");
  else if (view.question) status = theme.fg("warning", `needs you: ${plain(view.question, 60)}`);
  else if (p.state === "running") status = view.pausing ? theme.fg("muted", `pausing after: ${title}`)
    : `${p.phase === "reviewing" ? "reviewing" : p.phase === "revising" ? "revising" : "now"}: ${title}`;
  else if (p.state === "interrupted") status = theme.fg("warning", `${p.error === "Paused" ? "paused" : "interrupted"} · /goal:resume`);
  else if (p.state === "completed") status = theme.fg("success", "✓ complete");
  else status = theme.fg("error", `stopped · /goal:status`);
  const meta = goalMeta(view, now), prefix = `${theme.fg("accent", "◎ Goal:")} `;
  const tail = `${sep}${p.done}/${p.total} tasks${sep}${status}${meta.length ? `${sep}${theme.fg("dim", meta.join(" · "))}` : ""}`;
  // Narrow terminals: the title gives way first, so the progress and status stay readable.
  const room = width - visibleWidth(prefix) - visibleWidth(tail);
  const name = plain(view.title, 80), line = `${prefix}${theme.bold(room >= visibleWidth(name) ? name : truncateToWidth(name, Math.max(12, room), "…"))}${tail}`;
  const more = theme.fg("dim", `  ${GOAL_KEY} details`);
  return hint && visibleWidth(line) + visibleWidth(more) <= width ? line + more : truncateToWidth(line, width);
}
/** The expanded tree: tasks with ✓/●/○, the requirements, the latest review and the audit. */
export function goalTree(view: GoalView, theme: Paint, width: number, now = Date.now()): string[] {
  const inner = Math.max(10, width - 2), p = view.progress;
  const wrap = (text: string, indent: string, tone: "muted" | "dim" | "text" = "text") =>
    wrapTextWithAnsi(text, Math.max(1, inner - visibleWidth(indent))).map(line => `${indent}${tone === "text" ? line : theme.fg(tone, line)}`);
  const lines = [goalLine(view, undefined, theme, width, now, false)];
  if (view.objective) lines.push(...wrap(view.objective, "  ", "muted"));
  lines.push(theme.fg("dim", "  Tasks"));
  view.tasks.forEach((task, index) => {
    const n = index + 1, finished = n <= p.done || p.state === "completed";
    const now = !finished && n === p.current && p.state === "running";
    const mark = finished ? theme.fg("success", "✓") : now ? theme.fg("accent", "●") : theme.fg("dim", "○");
    const note = now && p.phase !== "working" ? theme.fg("dim", ` (${p.phase})`) : "";
    lines.push(truncateToWidth(`   ${mark} ${n}. ${plain(task, 200)}${note}`, width));
  });
  if (view.requirements.length) {
    lines.push(theme.fg("dim", "  Requirements"));
    for (const requirement of view.requirements) lines.push(...wrap(`• ${requirement}`, "   "));
  }
  if (view.review) { lines.push(theme.fg("dim", "  Latest review")); lines.push(...view.review.split("\n").flatMap(line => wrap(line, "   ", "muted"))); }
  if (view.audit?.findings && view.audit.state !== "running") {
    lines.push(theme.fg(view.audit.state === "pass" ? "dim" : "warning", `  Audit ${view.audit.state === "pass" ? "passed" : view.audit.state === "fail" ? "failed" : "did not finish"}`));
    lines.push(...clip(view.audit.findings, 6).split("\n").flatMap(line => wrap(plain(line, 400), "   ", "muted")));
  }
  if (p.error && p.state !== "running" && p.error !== "Paused") lines.push(...wrap(`Stopped: ${plain(p.error, 300)}`, "  ", "muted"));
  lines.push(theme.fg("dim", truncateToWidth(`  ${GOAL_KEY} or click collapses · /goal:status for everything`, inner)));
  return lines;
}
/** The last `count` non-empty lines. */
function clip(text: string, count: number): string {
  return text.split("\n").map(line => plain(line.trimEnd(), 400)).filter(line => line.trim()).slice(-count).join("\n");
}
/** Notification text: control characters out, line breaks kept. */
const tidy = (text: string, max = 4000) => text.split("\n").map(line => plain(line, max)).join("\n").slice(0, max);
/** A step's own brief, without its "Goal task n/m: title" line, the goal reminder or a handoff. */
function briefOf(text: string): string {
  return text.replace(MARK, "").split("\n\n").slice(1).join("\n\n").split("\n\nThis task is one part of the goal:")[0]!.trim();
}

class GoalWidget implements Component {
  constructor(private readonly theme: Theme, private readonly read: () => { view?: GoalView; planning?: Planning; expanded: boolean }, private readonly toggle: () => void) {}
  invalidate(): void {}
  render(width: number): string[] {
    const { view, planning, expanded } = this.read();
    if (!view && !planning) return [];
    if (expanded && view && !planning) return goalTree(view, this.theme, width);
    return [goalLine(view, planning, this.theme, width)];
  }
  handleMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left") return;
    this.toggle();
    return { handled: true as const };
  }
}

type Choice = "start" | "edit" | "cancel";
/** The plan as dialog lines, readable at 80 columns. `kept`: tasks a tweak leaves as they are. */
export function planLines(plan: GoalPlan, theme: Paint, width: number, options: { kept?: string[]; audit: boolean }): string[] {
  const inner = Math.max(20, width - 4);
  const wrap = (text: string, indent: string, tone?: "muted" | "dim") => wrapTextWithAnsi(text, Math.max(10, inner - visibleWidth(indent))).map(line => `${indent}${tone ? theme.fg(tone, line) : line}`);
  const kept = options.kept ?? [];
  const lines = [theme.fg("accent", theme.bold("Objective")), ...wrap(plan.objective || "(the planner gave none; the tasks define the goal)", "  "), ""];
  lines.push(theme.fg("accent", theme.bold(`Tasks (${kept.length + plan.tasks.length})`)));
  kept.forEach((title, index) => lines.push(...wrap(`${theme.fg("success", "✓")} ${index + 1}. ${title}`, "  ", "dim")));
  plan.tasks.forEach((task, index) => {
    const agent = task.template ?? task.mode ?? "worker";
    lines.push(...wrap(`${kept.length + index + 1}. ${task.title} ${theme.fg("dim", `· ${agent}`)}`, "  "));
    const brief = plain(task.task.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join(" "), 2000);
    const shown = wrap(brief, "     ", "dim");
    lines.push(...shown.slice(0, 2), ...(shown.length > 2 ? [`     ${theme.fg("dim", "…")}`] : []));
  });
  lines.push("", theme.fg("accent", theme.bold("Completion requirements")));
  if (plan.requirements.length) for (const requirement of plan.requirements) lines.push(...wrap(`• ${requirement}`, "  "));
  else lines.push(...wrap("(none given: each task's review is the check)", "  ", "dim"));
  lines.push("", theme.fg("dim", `Final audit: ${options.audit ? "on" : "off"} (goal.audit, in the Subagents settings)`));
  return lines;
}
/** The plan as plain text, for a host without the terminal UI. */
export function planText(plan: GoalPlan, kept: string[] = []): string {
  const none = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as unknown as Paint;
  return planLines(plan, none, 100, { kept, audit: false }).slice(0, -2).join("\n");
}

class PlanDialog implements Component {
  private choice = 0;
  private scroll = 0;
  constructor(private readonly tui: TUI, private readonly theme: Theme, private readonly keys: { matches(data: string, id: string): boolean },
    private readonly title: string, private readonly lines: (width: number) => string[], private readonly labels: [string, string, string], private readonly done: (choice: Choice) => void) {}
  invalidate(): void {}
  render(width: number): string[] {
    const body = this.lines(width).map(line => ` ${truncateToWidth(line, Math.max(1, width - 2))}`);
    const room = Math.max(6, (process.stdout.rows ?? 30) - 8);
    this.scroll = Math.max(0, Math.min(this.scroll, body.length - room));
    const shown = body.length > room ? body.slice(this.scroll, this.scroll + room) : body;
    const above = this.scroll, below = Math.max(0, body.length - this.scroll - shown.length);
    const rule = (text: string) => { const head = truncateToWidth(`── ${text} `, width, ""); return this.theme.fg("accent", head + "─".repeat(Math.max(0, width - visibleWidth(head)))); };
    const buttons = this.labels.map((label, index) => index === this.choice ? this.theme.fg("accent", this.theme.bold(`▸ ${label}`)) : this.theme.fg("muted", `  ${label}`)).join("   ");
    const keys = `←→ choose · enter confirm · ${this.labels[0]![0]!.toLowerCase()}/e/c${body.length > room ? " · ↑↓ scroll" : ""} · esc cancel`;
    return [
      rule(this.title),
      ...(above ? [this.theme.fg("dim", ` ▴ ${above} more above`)] : []),
      ...shown,
      ...(below ? [this.theme.fg("dim", ` ▾ ${below} more below`)] : []),
      "",
      ` ${buttons}`,
      this.theme.fg("dim", truncateToWidth(` ${keys}`, width)),
      this.theme.fg("accent", "─".repeat(Math.max(1, width))),
    ];
  }
  handleInput(data: string): void {
    const key = (id: string) => { try { return this.keys.matches(data, id); } catch { return false; } };
    if (matchesKey(data, "escape") || key("tui.select.cancel")) { this.done("cancel"); return; }
    if (matchesKey(data, "enter") || key("tui.select.confirm")) { this.done((["start", "edit", "cancel"] as const)[this.choice]!); return; }
    if (matchesKey(data, "left") || matchesKey(data, "shift+tab")) this.choice = (this.choice + 2) % 3;
    else if (matchesKey(data, "right") || matchesKey(data, "tab")) this.choice = (this.choice + 1) % 3;
    else if (matchesKey(data, "up") || key("tui.select.up")) this.scroll--;
    else if (matchesKey(data, "down") || key("tui.select.down")) this.scroll++;
    else if (matchesKey(data, "pageUp")) this.scroll -= 8;
    else if (matchesKey(data, "pageDown")) this.scroll += 8;
    else if (matchesKey(data, this.labels[0]![0]!.toLowerCase() as "s")) { this.done("start"); return; }
    else if (matchesKey(data, "e")) { this.done("edit"); return; }
    else if (matchesKey(data, "c")) { this.done("cancel"); return; }
    else return;
    this.scroll = Math.max(0, this.scroll);
    this.tui.requestRender();
  }
}

/** Planner briefs. The planner is read-only (its template), so planning never changes the workspace. */
const PLAN_FORMAT = "End your reply with the plan in a ```json block, exactly this shape:\n"
  + "{\"objective\": \"…\", \"tasks\": [{\"title\": \"…\", \"task\": \"…\", \"template\": \"worker\"}], \"requirements\": [\"…\"]}";
const TASK_RULES = `Each task is something one sub-agent can do and verify on its own: a short title (at most 60 characters), an agent `
  + "(template: scout finds things out, worker changes code and verifies it, researcher does web research, reviewer reviews), and a self-contained "
  + "brief (task) naming the exact files, what to change, and the check that proves it (a command and its expected result).";
export function planBrief(idea: string): string {
  return `Goal plan: ${taskTitle(idea)}\n\nThe person wants to reach this goal. Plan it for them to review before any work starts:\n\n${idea}\n\n`
    + "Inspect the code first; change nothing. Then propose:\n"
    + "- objective: one or two sentences on what done looks like.\n"
    + `- tasks: 1–${MAX_PLAN} ordered tasks. ${TASK_RULES}\n`
    + "- requirements: 1–8 completion requirements a reviewer can check at the end (tests that pass, behaviour that holds, docs that exist).\n\n"
    + PLAN_FORMAT;
}
export function reviseBrief(idea: string, plan: GoalPlan, change: string, kept: string[] = []): string {
  const current = JSON.stringify({ objective: plan.objective, tasks: plan.tasks, requirements: plan.requirements }, null, 2);
  return `Goal plan revision: ${taskTitle(change)}\n\nRevise a goal's plan for the person. The goal as they first put it:\n\n${idea}\n\n`
    + (kept.length ? `Tasks 1–${kept.length} are done or under way and stay as they are:\n${kept.map((title, index) => `${index + 1}. ${title}`).join("\n")}\n\n`
      + "Plan only the work after them (0 tasks is fine if nothing is left).\n\n" : "")
    + `The ${kept.length ? "remaining " : ""}plan now:\n\n\`\`\`json\n${current}\n\`\`\`\n\nThe change they want:\n\n${change}\n\n`
    + `Inspect the code where the change needs it; change nothing. ${TASK_RULES} Keep what the change does not touch.\n\n${PLAN_FORMAT}`;
}
function auditBrief(goal: Goal, reports: string): string {
  return `Goal audit: ${taskTitle(goal.objective)}\n\n` + "Final audit of a goal. Check the objective and every completion requirement against the workspace and the task reports below. "
    + "Change nothing; read the changed files and rerun the checks where you can.\n\n"
    + `## Objective\n\n${goal.objective}\n\n## Completion requirements\n\n${goal.requirements.length ? goal.requirements.map((item, index) => `${index + 1}. ${item}`).join("\n") : "(none listed: judge the objective)"}\n\n`
    + `## Tasks\n\n${goal.tasks.map((item, index) => `${index + 1}. ${item}`).join("\n")}\n\n## Task reports\n\n${reports}\n\n`
    + "Report each requirement as met or not met, with evidence (file and line, or a command and its output). "
    + "End with one line: `VERDICT: PASS` if the objective and every requirement are met, or `VERDICT: FAIL` and what is still needed.";
}

export interface Goals {
  /** Reads the focused goal of this session and shows it. */
  restore(ctx: ExtensionContext): void;
  /** A side run that is this module's (planner, audit): handled here, never the btw thread's. */
  side(ctx: ExtensionContext, record: RunRecord, event: "question" | "finished"): boolean;
  /** A mission settled (its normal wake-up still goes to the agent). */
  settled(ctx: ExtensionContext, chain: ChainRecord): void;
  /** The runtime ends: stop the clock and remove the line. */
  close(): void;
}

export function registerGoals(pi: ExtensionAPI, port: GoalPort): Goals {
  const root = goalsRoot(port.agentDir);
  const goals = new Map<string, Goal | null>();
  const owned = new Set<string>();
  const pausing = new Set<string>();
  const auditing = new Set<string>();
  const seen = new Map<string, { done: number; state: string; ended?: string; question?: string }>();
  const reviews = new Map<string, string>();
  let ctxRef: ExtensionContext | undefined;
  let focus: string | undefined;
  let planning: (Planning & { run?: string; cancelled?: boolean }) | undefined;
  let expanded = false;
  let view: GoalView | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let tui: TUI | undefined;
  let shown = false;

  const notify = (ctx: ExtensionContext | undefined, message: string, level: "info" | "warning" | "error" = "info") => {
    try { ctx?.ui.notify(tidy(message), level); } catch { /* No UI. */ }
  };
  const file = (id: string) => path.join(root, `${id}.json`);
  function load(id: string): Goal | undefined {
    if (!goals.has(id)) { const goal = readJson<Goal>(file(id)); goals.set(id, goal?.version === 1 ? goal : null); }
    return goals.get(id) ?? undefined;
  }
  function save(goal: Goal): void { atomicWrite(file(goal.id), goal); goals.set(goal.id, goal); }
  function listGoals(project: string): Goal[] {
    let names: string[] = [];
    try { names = readdirSync(root); } catch { /* None yet. */ }
    return names.filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).map(name => { goals.delete(name.slice(0, -5)); return load(name.slice(0, -5)); })
      .filter((goal): goal is Goal => Boolean(goal) && goal!.project === project).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }
  const missions = new Map<string, Mission>();
  function missionOf(goal: Goal): Mission | undefined {
    if (!missions.has(goal.id)) { const found = listMissions(port.agentDir).find(mission => mission.id === goal.id); if (found) missions.set(goal.id, found); }
    return missions.get(goal.id);
  }
  function keepMission(mission: Mission): void { saveMission(port.agentDir, mission); missions.set(mission.id, mission); }
  const liveChain = (mission: Mission): Chain | undefined => port.owner()?.chains.get(mission.chainId);
  function chainState(mission: Mission | undefined): ChainState | undefined {
    if (!mission) return undefined;
    const live = liveChain(mission);
    return live ? live.saved() : readJson<ChainState>(mission.chainFile);
  }
  function persist(): void {
    try { pi.appendEntry(GOAL_ENTRY, { focus: focus ?? null }); } catch { /* The focus still holds in this runtime. */ }
  }
  const focused = (): Goal | undefined => focus ? load(focus) : undefined;

  /** A finished run's report, or undefined. */
  function reportOf(state: ChainState, id: string): string | undefined {
    const own = port.owner();
    const record = own?.manager.has(id) ? own.manager.status(id) : readJson<RunRecord>(state.metadata[id] ?? "");
    if (!record?.reportPath) return undefined;
    try { return readFileSync(record.reportPath, "utf8"); } catch { return undefined; }
  }
  function latestReview(state: ChainState): string | undefined {
    const at = state.done ?? 0;
    for (let i = Math.min(at, state.plan.length) - 1; i >= 0; i--) {
      if (state.plan[i]!.kind !== "gate") continue;
      const id = state.stepRuns[i]?.[0];
      if (!id) return undefined;
      if (!reviews.has(id)) { const text = reportOf(state, id); if (text === undefined) return undefined; reviews.set(id, clip(text, 4)); }
      return reviews.get(id);
    }
    return undefined;
  }
  function viewOf(goal: Goal): GoalView {
    const mission = missionOf(goal), state = chainState(mission), progress = goalProgress(goal, state);
    const own = port.owner();
    let tokens = progress.usage ? progress.usage.input + progress.usage.output : 0, question: string | undefined;
    if (state && own && progress.state === "running") {
      for (const id of state.stepRuns[state.done ?? 0] ?? []) {
        if (!own.manager.has(id)) continue;
        const run = own.manager.status(id), usage = measuredUsage(run.usage);
        if (isLive(run.state) && usage) tokens += usage.input + usage.output;
        if (run.question) question = run.question.message;
      }
    }
    if (progress.state !== "running") pausing.delete(goal.id);
    const review = state && expanded ? latestReview(state) : undefined;
    return { id: goal.id, title: taskTitle(goal.objective) || goal.tasks[0] || "Goal", progress, tasks: goal.tasks, requirements: goal.requirements, objective: goal.objective,
      ...(tokens ? { tokens } : {}), ...(question ? { question } : {}), ...(pausing.has(goal.id) ? { pausing: true } : {}),
      ...(goal.audit ? { audit: goal.audit } : {}), ...(goal.archived ? { archived: goal.archived } : {}), ...(review ? { review } : {}) };
  }

  /** Recomputes the line, notices what changed, and keeps the clock only while something moves. */
  function refresh(): void {
    const ctx = ctxRef;
    const own = port.owner();
    let moving = Boolean(planning) || auditing.size > 0;
    for (const chain of own?.chains.values() ?? []) {
      const goal = chain.record.mission ? load(chain.record.mission) : undefined;
      if (!goal) continue;
      if (chain.record.state === "running") moving = true;
      observe(ctx, goal, chain.saved());
    }
    const goal = focused();
    try { view = goal ? viewOf(goal) : undefined; } catch { view = undefined; }
    show(ctx);
    if (moving && !timer) { timer = setInterval(refresh, 1000); timer.unref?.(); }
    else if (!moving && timer) { clearInterval(timer); timer = undefined; }
  }
  function show(ctx: ExtensionContext | undefined): void {
    if (!ctx || ctx.mode !== "tui") return;
    const visible = Boolean(view || planning);
    try {
      if (!visible) { if (shown) ctx.ui.setWidget(WIDGET, undefined); shown = false; tui = undefined; return; }
      if (!shown) {
        ctx.ui.setWidget(WIDGET, (host, theme) => { tui = host; return new GoalWidget(theme, () => ({ view, planning, expanded }), toggle); }, { placement: "aboveEditor" });
        shown = true;
      }
      tui?.requestRender();
    } catch { /* Display only. */ }
  }
  function toggle(): void {
    if (!view) { notify(ctxRef, planning ? "The plan opens once it is ready" : `No goal in focus · ${USAGE}`); return; }
    expanded = !expanded;
    refresh();
  }

  /** Step done, a question, a pause, a stop, the end: each told once. */
  function observe(ctx: ExtensionContext | undefined, goal: Goal, state: ChainState): void {
    const p = goalProgress(goal, state), last = seen.get(goal.id), record = state.record;
    let question: string | undefined;
    const own = port.owner();
    for (const id of state.stepRuns[state.done ?? 0] ?? []) if (own?.manager.has(id)) question ??= own.manager.status(id).question?.message;
    seen.set(goal.id, { done: p.done, state: p.state, ...(record.endedAt ? { ended: record.endedAt } : {}), ...(question ? { question } : {}) });
    const name = taskTitle(goal.objective);
    if (p.state === "running") {
      if (last && p.done > last.done) notify(ctx, `Goal: task ${p.done}/${p.total} done${p.current ? ` · now: ${goal.tasks[p.current - 1] ?? ""}` : ""}`);
      if (question && question !== last?.question) notify(ctx, `Goal needs you: ${taskTitle(question)} · answer in the roster (↓) or /subagents`, "warning");
      return;
    }
    if (last && last.state !== "running" && last.ended === record.endedAt) return;
    if (p.state === "completed") { void complete(ctx, goal, state); return; }
    if (!last || last.state !== "running") return; // An old stop: nothing new to tell.
    if (record.error === "Paused") notify(ctx, `Goal paused${p.current ? ` at task ${p.current}/${p.total}: ${goal.tasks[p.current - 1] ?? ""}${p.phase === "reviewing" ? " (its review is next)" : ""}` : `: ${name}`} · /goal:resume continues`);
    else notify(ctx, `Goal stopped: ${plain(record.error ?? record.state, 300)} · /goal:resume [note] tries again from task ${p.current ?? p.done}`, "error");
  }

  /** The mission is done: audit it if that is on, else archive it as complete. Safe to call again. */
  async function complete(ctx: ExtensionContext | undefined, goal: Goal, state: ChainState): Promise<void> {
    if (goal.archived || auditing.has(goal.id) || (goal.audit && goal.audit.state !== "running")) return;
    const settings = port.config();
    if (!settings.audit && !goal.audit) {
      save({ ...goal, archived: { at: new Date().toISOString(), reason: "complete" } });
      notify(ctx, `Goal complete: ${taskTitle(goal.objective)} · all ${goal.tasks.length} tasks done and reviewed`);
      refresh();
      return;
    }
    auditing.add(goal.id);
    try { await audit(ctx, goal, state); }
    finally { auditing.delete(goal.id); refresh(); }
  }
  async function audit(ctx: ExtensionContext | undefined, goal: Goal, state: ChainState): Promise<void> {
    const mission = missionOf(goal);
    if (!ctx || !mission) return;
    const own = port.owner();
    let id = goal.audit?.state === "running" && goal.audit.run && own?.manager.has(goal.audit.run) ? goal.audit.run : undefined;
    try {
      if (!id) {
        const settings = port.config();
        const choice = sideModel(ctx, settings.auditModel, settings.auditThinking ?? port.thinking());
        if (choice.error) throw new Error(choice.error);
        if (choice.warning) notify(ctx, choice.warning.replace("btw.model", "goal.auditModel"), "warning");
        const byTask = new Map<number, string>();
        state.plan.forEach((step, index) => {
          if (step.kind === "gate") return;
          const run = state.stepRuns[index]?.[0], report = run ? reportOf(state, run) : undefined;
          if (report) byTask.set(taskAt(state.plan, index), report.length > 4000 ? `${report.slice(0, 4000)}\n[clipped]` : report.trim());
        });
        const reports = [...byTask.entries()].sort(([a], [b]) => a - b).map(([n, text]) => `### Task ${n}: ${goal.tasks[n - 1] ?? ""}\n\n${text}`).join("\n\n").slice(0, 32000);
        const { own: owner } = await port.host(ctx);
        [id] = await owner.start([{ task: auditBrief(goal, reports || "(no reports were saved)"), template: "reviewer", name: "goal-audit",
          ...(choice.model ? { model: choice.model } : {}), ...(choice.thinking ? { thinking: choice.thinking } : {}) }], mission.cwd, undefined, { side: true });
        owned.add(id!);
        save({ ...goal, audit: { state: "running", at: new Date().toISOString(), run: id! } });
        notify(ctx, `Goal: all ${goal.tasks.length} tasks done · auditing the result…`);
        refresh();
      }
      owned.add(id!);
      const record = await port.owner()!.manager.settledRecord(id!);
      const report = record.reportPath ? await readFile(record.reportPath, "utf8").catch(() => "") : "";
      const latest = load(goal.id) ?? goal;
      if (latest.archived) return;
      if (record.state !== "completed" || !report.trim()) {
        save({ ...latest, audit: { state: "error", at: new Date().toISOString(), findings: plain(record.error ?? `the audit ${record.state}`, 600) } });
        notify(ctx, `Goal audit did not finish: ${plain(record.error ?? record.state, 200)} · /goal:resume runs it again`, "error");
        return;
      }
      const findings = report.trim().slice(0, 16000);
      if (verdict(report) === "pass") {
        save({ ...latest, audit: { state: "pass", at: new Date().toISOString(), findings }, archived: { at: new Date().toISOString(), reason: "complete" } });
        notify(ctx, `Goal complete: ${taskTitle(goal.objective)} · the audit passed`);
      } else {
        save({ ...latest, audit: { state: "fail", at: new Date().toISOString(), findings } });
        notify(ctx, `Goal audit failed: ${taskTitle(clip(report, 2).split("\n")[0] ?? "")} · /goal:status shows the findings, /goal:resume fixes them`, "warning");
      }
    } catch (error) {
      const latest = load(goal.id) ?? goal;
      save({ ...latest, audit: { state: "error", at: new Date().toISOString(), findings: plain(errorText(error), 600) } });
      notify(ctx, `Goal audit not started: ${errorText(error)} · /goal:resume tries again`, "error");
    }
  }

  /** One planner run (read-only, the person's own); its parsed plan. */
  async function plan(ctx: ExtensionContext, brief: string, label: string, idea: string, options: { fork?: boolean; allowEmpty?: boolean } = {}): Promise<GoalPlan> {
    if (!ctx.isProjectTrusted()) throw new Error("Trust the agent project in Pi first");
    port.healthy();
    const mine = { label, idea, since: Date.now() } as NonNullable<typeof planning>;
    planning = mine;
    refresh();
    try {
      const { own } = await port.host(ctx);
      const [id] = await own.start([{ task: brief + (await port.agents?.(ctx.cwd).catch(() => "") ?? ""), template: "planner", name: "goal-planner", ...(options.fork ? { context: "fork" as const } : {}) }], ctx.cwd, undefined, { side: true });
      owned.add(id!);
      mine.run = id;
      const record = await own.manager.settledRecord(id!);
      if (mine.cancelled) throw new Error("cancelled");
      if (record.state !== "completed" || !record.reportPath) throw new Error(`the planner ${record.state === "failed" ? "failed" : record.state}${record.error ? `: ${record.error}` : ""}`);
      return parseGoalPlan(await readFile(record.reportPath, "utf8"), options.allowEmpty);
    } finally {
      if (planning === mine) planning = undefined;
      refresh();
    }
  }
  /** Start / Edit / Cancel. The terminal dialog in the TUI; a plain select elsewhere. */
  async function confirm(ctx: ExtensionContext, title: string, proposal: GoalPlan, labels: [string, string, string], kept: string[] = []): Promise<Choice> {
    const audit = Boolean(port.config().audit);
    if (ctx.mode === "tui") {
      return ctx.ui.custom<Choice>((host, theme, keys, done) =>
        new PlanDialog(host, theme, keys as never, title, width => planLines(proposal, theme, width, { kept, audit }), labels, done));
    }
    const picked = await ctx.ui.select(`${title}\n\n${planText(proposal, kept)}`, labels);
    return picked === labels[0] ? "start" : picked === labels[1] ? "edit" : "cancel";
  }
  /** Plans (or takes) a plan, lets the person revise it, then hands it to `accept`. Never awaited by a command. */
  async function review(ctx: ExtensionContext, idea: string, first: () => Promise<GoalPlan>, title: string, labels: [string, string, string],
    accept: (proposal: GoalPlan) => Promise<void>, kept: string[] = [], cancelled = "Goal not started; nothing changed"): Promise<void> {
    let proposal: GoalPlan;
    try { proposal = await first(); }
    catch (error) { if (errorText(error) !== "cancelled") notify(ctx, `Goal not planned: ${errorText(error)} · /goal --direct <objective> starts without the review`, "error"); else notify(ctx, cancelled); return; }
    for (;;) {
      let choice: Choice;
      try { choice = ctx.hasUI ? await confirm(ctx, title, proposal, labels, kept) : "start"; }
      catch (error) { notify(ctx, `The plan dialog failed: ${errorText(error)}`, "error"); return; }
      if (choice === "cancel") { notify(ctx, cancelled); return; }
      if (choice === "start") { await accept(proposal); return; }
      const change = (await ctx.ui.input("What should change in the plan?", "e.g. skip the docs task, add a migration test"))?.trim();
      if (!change) continue;
      notify(ctx, "Revising the plan… the input stays free; the plan opens again when it is ready");
      try { proposal = await plan(ctx, reviseBrief(idea, proposal, change, kept), "revising the plan", change, { allowEmpty: kept.length > 0 }); }
      catch (error) { notify(ctx, errorText(error) === "cancelled" ? cancelled : `Not revised: ${errorText(error)} · the earlier plan is shown again`, errorText(error) === "cancelled" ? "info" : "error"); if (errorText(error) === "cancelled") return; }
    }
  }

  async function start(ctx: ExtensionContext, proposal: GoalPlan): Promise<void> {
    try {
      if (!ctx.isProjectTrusted()) throw new Error("Trust the agent project in Pi first");
      port.healthy();
      const { own, project } = await port.host(ctx);
      const chainId = randomUUID(), chainFile = own.chainFile(chainId);
      if (!chainFile) throw new Error("this session cannot save a mission's state");
      const text = [proposal.objective, ...proposal.requirements.length ? ["", "Completion requirements:", ...proposal.requirements.map(item => `- ${item}`)] : []].join("\n");
      const mission = newMission({ title: taskTitle(proposal.objective) || proposal.tasks[0]!.title, goal: text, project, cwd: ctx.cwd, chainFile, chainId });
      const goal: Goal = { version: 1, id: mission.id, project, createdAt: mission.createdAt, objective: proposal.objective || proposal.tasks[0]!.title,
        requirements: proposal.requirements, tasks: proposal.tasks.map(task => task.title) };
      keepMission(mission);
      save(goal);
      const chain = own.chain("goal", goalSteps(goal.objective, proposal.tasks), ctx.cwd, undefined, false,
        { gate: MISSION_GATE, goal: reviewGoal(goal.objective), mission: mission.id, id: chainId });
      await chain.started.catch(error => {
        removeMission(port.agentDir, mission); missions.delete(mission.id);
        rmSync(file(goal.id), { force: true }); goals.delete(goal.id);
        throw error;
      });
      focus = goal.id; expanded = false; persist();
      seen.set(goal.id, { done: 0, state: "running" });
      refresh();
      notify(ctx, `Goal started: ${taskTitle(goal.objective)} · ${goal.tasks.length} task${goal.tasks.length === 1 ? "" : "s"}, each reviewed${ctx.mode === "tui" ? ` · ${GOAL_KEY} expands the progress` : ""} · /goal:pause stops after a step`);
    } catch (error) { notify(ctx, `Goal not started: ${errorText(error)}`, "error"); }
  }

  /** Rebuilds the mission's chain from its saved state, changed by `mutate`, ready to resume. */
  async function rewrite(ctx: ExtensionContext, goal: Goal, mutate: (state: ChainState) => void = () => {}): Promise<Chain> {
    const mission = missionOf(goal);
    if (!mission) throw new Error("its mission is gone (removed with /subagents mission remove?)");
    const { own } = await port.host(ctx);
    const live = own.chains.get(mission.chainId);
    if (live?.record.state === "running") throw new Error("it is still running");
    const state = live ? live.saved() : readJson<ChainState>(mission.chainFile);
    if (!state) throw new Error("its saved state could not be read");
    mutate(state);
    const target = own.chainFile(mission.chainId) ?? mission.chainFile;
    atomicWrite(target, state);
    own.chains.delete(mission.chainId);
    const chain = own.restoreChain(target);
    if (!chain) throw new Error("its saved state could not be read");
    if (target !== mission.chainFile) keepMission({ ...mission, chainFile: target });
    return chain;
  }
  /** `note` goes into the brief of the next work step (a review's brief only when no work is left). */
  function addNote(state: ChainState, note: string): void {
    const at = state.done ?? 0;
    const step = state.plan.slice(at).find(item => item.kind !== "gate") ?? state.plan[at];
    if (!step || !note) return;
    step.tasks = step.tasks.map(task => ({ ...task, task: `${task.task}\n\n## Note from the person\n\n${note}`.slice(0, 32768) }));
  }
  async function resume(ctx: ExtensionContext, note: string): Promise<void> {
    const goal = focused();
    if (!goal) { notify(ctx, `No goal in focus · /goal:list shows them, /goal:focus <id> picks one`, "warning"); return; }
    if (goal.archived) { notify(ctx, `This goal is archived (${goal.archived.reason}); /goal <idea> starts a new one`, "warning"); return; }
    try {
      const mission = missionOf(goal);
      const live = mission && liveChain(mission);
      if (live?.record.state === "running") {
        notify(ctx, pausing.has(goal.id) ? "The goal is still finishing its current step before it pauses; /goal:resume once it has paused" : "The goal is already running", "warning");
        return;
      }
      if (goal.audit?.state === "error" || (goal.audit?.state === "running" && !auditing.has(goal.id))) {
        const state = chainState(mission);
        if (!state) throw new Error("its saved state could not be read");
        const { audit: _old, ...rest } = goal;
        save(rest);
        auditing.add(goal.id);
        void audit(ctx, rest, state).finally(() => { auditing.delete(goal.id); refresh(); });
        return;
      }
      if (goal.audit?.state === "running") { notify(ctx, "The audit is still running", "warning"); return; }
      const fix = goal.audit?.state === "fail" ? goal.audit.findings ?? "" : undefined;
      const total = goal.tasks.length + (fix === undefined ? 0 : 1);
      const chain = await rewrite(ctx, goal, state => {
        if (fix !== undefined) {
          state.plan.push(...goalSteps(goal.objective, [{ title: "Address the audit findings", template: "worker",
            task: `The final audit found the goal unmet. Fix what it found, then rerun the checks.\n\n## Audit findings\n\n${fix.slice(0, 12000)}` }], goal.tasks.length));
          state.record.steps = state.plan.length;
          if (state.record.state === "completed") { state.record.state = "interrupted"; state.record.error = "Paused"; }
        }
        addNote(state, note);
      });
      if (!chain.resumable) throw new Error(`it is ${chain.record.state}`);
      const { audit: _audit, ...rest } = goal;
      const next: Goal = fix === undefined ? goal : { ...rest, tasks: [...goal.tasks, "Address the audit findings"] };
      save(next);
      void chain.resume();
      const p = goalProgress(next, chain.saved());
      seen.set(goal.id, { done: p.done, state: "running" });
      refresh();
      notify(ctx, `Goal resumes${p.current ? ` at task ${p.current}/${total}: ${next.tasks[p.current - 1] ?? ""}${p.phase === "reviewing" ? " (its review)" : ""}` : ""}${note ? " · with your note" : ""}`);
    } catch (error) { notify(ctx, `Goal not resumed: ${errorText(error)}`, "error"); }
  }
  function pause(ctx: ExtensionContext): void {
    const goal = focused();
    if (!goal) { notify(ctx, "No goal in focus to pause", "warning"); return; }
    const mission = missionOf(goal), live = mission && liveChain(mission);
    if (live?.record.state !== "running") { notify(ctx, `The goal is not running (${goalProgress(goal, chainState(mission)).state}); /goal:resume continues it`, "warning"); return; }
    live.pause();
    pausing.add(goal.id);
    const p = goalProgress(goal, live.saved());
    refresh();
    notify(ctx, `Goal pauses after its current step${p.current ? ` (task ${p.current}/${p.total}: ${goal.tasks[p.current - 1] ?? ""})` : ""} · /goal:resume continues`);
  }
  async function tweak(ctx: ExtensionContext, change: string): Promise<void> {
    const goal = focused();
    if (!change) { notify(ctx, "Usage: /goal:tweak <change>, e.g. /goal:tweak also export to JSON", "warning"); return; }
    if (!goal) { notify(ctx, "No goal in focus to tweak", "warning"); return; }
    if (goal.archived) { notify(ctx, "This goal is archived; /goal <idea> starts a new one", "warning"); return; }
    if (planning) { notify(ctx, "A plan is already being made; wait for it, or /goal:clear cancels it", "warning"); return; }
    const mission = missionOf(goal), live = mission && liveChain(mission);
    const running = live?.record.state === "running";
    const state = chainState(mission);
    if (!state) { notify(ctx, "Goal not tweaked: its saved state could not be read", "error"); return; }
    if (running) { live!.pause(); pausing.add(goal.id); }
    const p = goalProgress(goal, state);
    // A task that has started (or waits for its review) is kept and finishes as planned; the rest is replanned.
    const keep = p.current !== undefined && (running || p.phase !== "working") ? p.current : p.done;
    const kept = goal.tasks.slice(0, keep);
    const remaining: GoalPlan = { objective: goal.objective, requirements: goal.requirements, tasks: state.plan.flatMap((step, index) =>
      step.kind === "gate" || index < (state.done ?? 0) || taskAt(state.plan, index) <= keep || !MARK.test(step.tasks[0]?.task ?? "") ? []
        : [{ title: goal.tasks[taskAt(state.plan, index) - 1] ?? "", task: briefOf(step.tasks[0]!.task), ...(step.tasks[0]!.template ? { template: step.tasks[0]!.template } : {}) }]) };
    notify(ctx, `Planning the change…${running ? " the goal pauses after its current step meanwhile" : ""} · the input stays free`);
    let applied = false;
    const resumeIfPaused = async () => {
      if (!running) return;
      const chain = mission && liveChain(mission);
      if (chain?.record.state === "running") await chain.done;
      try { (await rewrite(ctx, goal)).resume().catch(() => {}); } catch { /* Shown as paused; /goal:resume continues. */ }
      pausing.delete(goal.id);
      refresh();
    };
    await review(ctx, goal.objective, () => plan(ctx, reviseBrief(goal.objective, remaining, change, kept), "planning the change", change, { allowEmpty: kept.length > 0 }),
      "Goal · the revised plan", ["Apply", "Edit", "Cancel"], async revised => {
        try {
          const chain = liveChain(mission!);
          if (chain?.record.state === "running") { notify(ctx, "The change applies once the current step finishes…"); await chain.done; }
          const latest = load(goal.id) ?? goal;
          const objective = revised.objective || latest.objective;
          applied = true;
          const restored = await rewrite(ctx, latest, saved => {
            const at = saved.done ?? 0;
            let cut = at;
            while (cut < saved.plan.length && taskAt(saved.plan, cut) <= keep) cut++;
            saved.plan = [...saved.plan.slice(0, cut), ...goalSteps(objective, revised.tasks, keep)];
            saved.stepRuns = saved.stepRuns.slice(0, cut);
            saved.record.steps = saved.plan.length;
            saved.goal = reviewGoal(objective);
            if (saved.record.state === "completed" && saved.plan.length > at) { saved.record.state = "interrupted"; saved.record.error = "Paused"; }
          });
          const { audit: _audit, ...rest } = latest;
          save({ ...rest, objective, requirements: revised.requirements.length ? revised.requirements : latest.requirements, tasks: [...kept, ...revised.tasks.map(task => task.title)] });
          pausing.delete(goal.id);
          const count = kept.length + revised.tasks.length;
          if (running && restored.resumable) { void restored.resume(); notify(ctx, `Plan updated: ${count} tasks · the goal continues`); }
          else notify(ctx, `Plan updated: ${count} tasks · /goal:resume continues`);
          refresh();
        } catch (error) { notify(ctx, `Plan not updated: ${errorText(error)}`, "error"); }
      }, kept, running ? "Tweak cancelled; the plan is unchanged and the goal goes on" : "Tweak cancelled; the plan is unchanged");
    // A cancelled or failed tweak lets the paused goal go on.
    if (running && !applied) await resumeIfPaused();
  }

  function describe(goal: Goal): string {
    const v = viewOf(goal), p = v.progress;
    const state = goal.archived ? `archived (${goal.archived.reason})` : goal.audit?.state === "fail" ? "audit failed" : goal.audit?.state === "running" ? "auditing"
      : p.state === "interrupted" && p.error === "Paused" ? "paused" : p.state;
    return `${goal.id.slice(0, 8)} ${taskTitle(goal.objective)} · ${state} · ${p.done}/${p.total} tasks${p.state === "running" && p.current ? ` · now: ${goal.tasks[p.current - 1] ?? ""}` : ""}`;
  }
  function status(goal: Goal): string {
    const v = viewOf(goal), p = v.progress, at = (iso?: string) => iso ? new Date(iso).toLocaleString() : "";
    const lines = [`Goal ${goal.id.slice(0, 8)} · ${describe(goal).split(" · ").slice(1).join(" · ")}`, "", `Objective: ${goal.objective}`, "", "Tasks:"];
    goal.tasks.forEach((task, index) => {
      const n = index + 1, mark = n <= p.done || p.state === "completed" ? "✓" : n === p.current && p.state === "running" ? "●" : "○";
      lines.push(`  ${mark} ${n}. ${task}${n === p.current && p.state === "running" && p.phase !== "working" ? ` (${p.phase})` : ""}`);
    });
    if (goal.requirements.length) lines.push("", "Completion requirements:", ...goal.requirements.map(item => `  • ${item}`));
    const usage = p.usage ? `${compact(p.usage.input)} in · ${compact(p.usage.output)} out${p.usage.cost ? ` · $${p.usage.cost.toFixed(2)}` : ""}` : "not measured yet";
    lines.push("", `Started ${at(p.startedAt ?? goal.createdAt)}${goalMeta(v)[0] ? ` · ${goalMeta(v)[0]}` : ""} · tokens: ${usage}`);
    const state = chainState(missionOf(goal));
    const review = state ? latestReview(state) : undefined;
    if (review) lines.push("", "Latest review:", ...review.split("\n").map(line => `  ${line}`));
    if (goal.audit) lines.push("", `Audit (${goal.audit.state}, ${at(goal.audit.at)}):`, ...(goal.audit.findings ? clip(goal.audit.findings, 20).split("\n").map(line => `  ${line}`) : ["  running…"]));
    if (p.error && p.error !== "Paused" && p.state !== "running") lines.push("", `Stopped: ${p.error}`);
    const next = goal.archived ? "/goal:clear unfocuses it · /goal <idea> starts another"
      : p.state === "running" ? "/goal:pause · /goal:tweak <change>" : goal.audit?.state === "fail" ? "/goal:resume [note] fixes the findings · /goal:tweak <change>" : "/goal:resume [note] · /goal:tweak <change> · /goal:clear";
    lines.push("", `Next: ${next}`);
    return lines.join("\n");
  }

  const begin = (always: boolean) => async (args: string, ctx: ExtensionContext) => {
    ctxRef = ctx;
    let text = args.trim(), direct = always;
    if (/^--direct(\s|$)/.test(text)) { direct = true; text = text.slice(8).trim(); }
    if (!text) {
      if (direct) { notify(ctx, "Usage: /goal --direct <objective> starts at once (the planner still splits it into tasks)", "warning"); return; }
      const goal = focused();
      notify(ctx, planning ? `Planning a goal: ${planning.idea}` : goal ? `${describe(goal)}\n${ctx.mode === "tui" ? `${GOAL_KEY} expands the progress · ` : ""}/goal:status for everything` : USAGE);
      return;
    }
    if (planning) { notify(ctx, "A goal is already being planned; wait for its plan, or /goal:clear cancels it", "warning"); return; }
    notify(ctx, direct ? "Planning the tasks, then the goal starts at once… the input stays free" : "Planning the goal… the input stays free; the plan opens for you to confirm when it is ready");
    const first = () => plan(ctx, planBrief(text), "planning", text, { fork: true });
    if (direct || !ctx.hasUI) {
      void (async () => {
        let proposal: GoalPlan;
        try { proposal = await first(); } catch (error) { if (errorText(error) !== "cancelled") notify(ctx, `Goal not planned: ${errorText(error)}`, "error"); return; }
        await start(ctx, { ...proposal, objective: direct ? clean(text, 600) : proposal.objective });
      })();
      return;
    }
    void review(ctx, text, first, "New goal · review the plan", ["Start", "Edit", "Cancel"], proposal => start(ctx, proposal));
  };
  const QUESTION = "<idea>";
  pi.registerCommand("goal", { description: `Plan a goal, confirm it, and let sub-agents work it task by task: /goal ${QUESTION} (--direct starts at once; no text shows the focused goal)`, handler: begin(false) });
  pi.registerCommand("goal-direct", { description: "Start a goal at once, without reviewing the plan: /goal-direct <objective>", handler: begin(true) });
  const sub = (name: string, description: string, handler: (args: string, ctx: ExtensionContext) => Promise<void> | void) =>
    pi.registerCommand(`goal:${name}`, { description, handler: async (args, ctx) => { ctxRef = ctx; try { await handler(args.trim(), ctx); } catch (error) { notify(ctx, errorText(error), "error"); } } });
  const project = async (ctx: ExtensionContext) => (await port.host(ctx)).project;
  sub("list", "List this project's goals; ◎ marks the focused one", async (_args, ctx) => {
    const all = listGoals(await project(ctx)), open = all.filter(goal => !goal.archived);
    if (!all.length) { notify(ctx, `No goals in this project · ${USAGE}`); return; }
    notify(ctx, [`Goals in this project${open.length ? "" : ": none open"}`, ...open.map(goal => `${goal.id === focus ? "◎" : " "} ${describe(goal)}`),
      ...(all.length > open.length ? [`  ${all.length - open.length} archived${focus && load(focus)?.archived ? ` (◎ ${describe(load(focus)!)})` : ""}`] : []),
      "/goal:focus <id> switches"].join("\n"));
  });
  sub("status", "The focused goal in detail: tasks, requirements, latest review, audit", (_args, ctx) => {
    const goal = focused();
    notify(ctx, planning ? `Planning a goal: ${planning.idea} (${formatElapsed(Date.now() - planning.since)})` : goal ? status(goal) : `No goal in focus · ${USAGE}`);
  });
  sub("focus", "Focus a goal of this project: /goal:focus [id] (no id picks from a list)", async (args, ctx) => {
    const open = listGoals(await project(ctx)).filter(goal => !goal.archived);
    let goal = args ? open.find(item => item.id === args || (args.length >= 4 && item.id.startsWith(args))) : undefined;
    if (args && !goal) { notify(ctx, `No open goal ${args} in this project · /goal:list shows them`, "warning"); return; }
    if (!goal) {
      if (!open.length) { notify(ctx, `No open goals in this project · ${USAGE}`); return; }
      const labels = open.map(describe);
      const picked = ctx.hasUI ? await ctx.ui.select("Focus a goal", labels) : undefined;
      goal = open[labels.indexOf(picked ?? "")];
      if (!goal) { notify(ctx, ctx.hasUI ? "Focus unchanged" : "Usage: /goal:focus <id>"); return; }
    }
    focus = goal.id; expanded = false; persist(); refresh();
    notify(ctx, `Focused: ${describe(goal)}`);
  });
  sub("pause", "Pause the focused goal after its current step", (_args, ctx) => pause(ctx));
  sub("resume", "Resume the focused goal: /goal:resume [note] (the note goes to its next step; after a failed audit, it fixes the findings)", (args, ctx) => resume(ctx, args));
  sub("tweak", "Revise the focused goal's remaining plan: /goal:tweak <change> (you confirm the revised plan)", (args, ctx) => { void tweak(ctx, args); });
  sub("clear", "Archive the focused goal after you confirm (its mission stops); while planning, cancel the plan", async (_args, ctx) => {
    if (planning) {
      planning.cancelled = true;
      const run = planning.run;
      planning = undefined;
      if (run) await port.owner()?.manager.stop(run).catch(() => {});
      refresh();
      notify(ctx, "Planning cancelled; nothing started");
      return;
    }
    const goal = focused();
    if (!goal) { notify(ctx, "No goal in focus to clear"); return; }
    if (goal.archived) { focus = undefined; persist(); refresh(); notify(ctx, `Goal closed: ${taskTitle(goal.objective)} (${goal.archived.reason === "complete" ? "complete" : "archived"})`); return; }
    const mission = missionOf(goal), live = mission && liveChain(mission);
    const running = live?.record.state === "running";
    if (ctx.hasUI && !(await ctx.ui.confirm("Archive this goal?", `${describe(goal)}\n\n${running ? "Its mission stops now. " : ""}The record stays (/subagents missions); /goal:list counts it as archived.`))) {
      notify(ctx, "Goal kept"); return;
    }
    if (running) await live!.stop("Goal archived");
    save({ ...goal, archived: { at: new Date().toISOString(), reason: "cleared" } });
    focus = undefined; persist(); refresh();
    notify(ctx, `Goal archived: ${taskTitle(goal.objective)}${running ? " · its mission was stopped" : ""}`);
  });
  pi.registerShortcut?.(GOAL_KEY, { description: "Expand or collapse the goal progress", handler: ctx => { ctxRef = ctx; toggle(); } });

  return {
    restore(ctx) {
      ctxRef = ctx;
      focus = undefined;
      let entries: readonly { type: string; customType?: string; data?: unknown }[] = [];
      try { entries = ctx.sessionManager.getEntries?.() ?? []; } catch { /* Older hosts: no saved focus. */ }
      for (const entry of entries) {
        if (entry.type !== "custom" || entry.customType !== GOAL_ENTRY) continue;
        const data = entry.data as { focus?: string | null } | undefined;
        if (data && "focus" in data) focus = data.focus ?? undefined;
      }
      shown = false;
      refresh();
    },
    side(ctx, record, event) {
      if (!owned.has(record.id)) return false;
      if (event === "question") notify(ctx, `The goal's ${record.agent === "planner" ? "planner" : "auditor"} asks: ${taskTitle(record.question?.message ?? "")} · /subagents ${record.id.slice(0, 8)} answers`, "warning");
      return true;
    },
    settled(ctx, chain) {
      ctxRef = ctx;
      const goal = chain.mission ? load(chain.mission) : undefined;
      if (!goal) return;
      const mission = missionOf(goal), state = chainState(mission);
      if (state) observe(ctx, goal, state);
      refresh();
    },
    close() {
      if (timer) clearInterval(timer);
      timer = undefined;
      try { if (shown) ctxRef?.ui.setWidget(WIDGET, undefined); } catch { /* UI may be gone. */ }
      shown = false; tui = undefined; ctxRef = undefined;
    },
  };
}
