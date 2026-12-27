import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DEFAULT_UI_CONFIG, loadUiConfig, panelFromData, todosPanel, type PanelContribution, type TodoItem } from "../index.js";
import { bindPanel, hasTool } from "./bind.js";

export interface TodoPanelSource {
  snapshot(): { items: readonly TodoItem[]; available?: boolean; reason?: string };
}

const STATUSES = new Set(["pending", "in_progress", "completed", "deleted"]);
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;

/** A sidebar row plus what identifies its task across snapshots (rpiv-todo reuses ids after `clear`). */
export interface TodoTask extends TodoItem {
  id?: number;
  key: string;
}

/** rpiv-todo's persisted `{ tasks, nextId }` snapshot, mapped to sidebar rows; undefined when malformed. */
function tasks(details: unknown): TodoTask[] | undefined {
  const list = object(details)?.tasks;
  if (!Array.isArray(list)) return undefined;
  const rows: TodoTask[] = [];
  for (const task of list) {
    const value = object(task);
    if (!value || typeof value.subject !== "string" || !STATUSES.has(value.status as string)) return undefined;
    if (value.status === "deleted") continue;
    const id = typeof value.id === "number" ? value.id : undefined;
    rows.push({ text: value.subject, status: value.status as TodoItem["status"], ...(id !== undefined ? { id } : {}), key: `${id ?? ""}:${value.subject}` });
  }
  return rows;
}

/** Session entry of what the person cleared from view: task key → the status it had. */
export const TODO_CLEARED_ENTRY = "pi-ano-todo-cleared";

export interface TodoView {
  /** The latest snapshot without the completed rows a run boundary cleared. */
  items: TodoTask[];
  /** Assistant turns since the list was last written or read through the `todo` tool. */
  staleTurns: number;
}

/**
 * Replays rpiv-todo's latest snapshot from the session branch, as rpiv-todo does
 * itself: `rpiv-todo-state` custom entries are authoritative once present,
 * otherwise the last `todo` tool result's `details`.
 *
 * Finished rows are dropped at run boundaries found in the branch, so a reload, resume or
 * compaction replays to the same view: each user prompt drops the rows completed before it,
 * and with `settled` (no run in progress) a list whose every task is completed is dropped whole.
 * View only; rpiv-todo's data is untouched.
 */
export function readTodoView(branch: Iterable<unknown>, settled = true): TodoView {
  let fromEntries: TodoTask[] | undefined;
  let fromResults: TodoTask[] | undefined;
  const cleared = new Set<string>();
  // Cleared by the person: hidden until the task's status changes.
  const dismissed = new Map<string, unknown>();
  let staleTurns = 0;
  for (const raw of branch) {
    const entry = object(raw);
    if (entry?.type === "custom" && entry.customType === "rpiv-todo-state") {
      const next = tasks(entry.data);
      if (next) [fromEntries, staleTurns] = [next, 0];
    }
    if (entry?.type === "custom" && entry.customType === TODO_CLEARED_ENTRY) for (const [key, status] of Object.entries(object(object(entry.data)?.tasks) ?? {})) dismissed.set(key, status);
    const message = entry?.type === "message" ? object(entry.message) : undefined;
    if (message?.role === "toolResult" && message.toolName === "todo") {
      const next = tasks(message.details);
      if (next) [fromResults, staleTurns] = [next, 0];
    } else if (message?.role === "assistant") staleTurns += 1;
    else if (message?.role === "user") for (const task of fromEntries ?? fromResults ?? []) if (task.status === "completed") cleared.add(task.key);
  }
  const latest = fromEntries ?? fromResults ?? [];
  if (settled && latest.every((task) => task.status === "completed")) for (const task of latest) cleared.add(task.key);
  return { items: latest.filter((task) => (task.status !== "completed" || !cleared.has(task.key)) && dismissed.get(task.key) !== task.status), staleTurns };
}

/** The sidebar rows of `readTodoView`. */
export function readTodos(branch: Iterable<unknown>, settled = true): TodoItem[] {
  return readTodoView(branch, settled).items.map(({ text, status }) => ({ text, status }));
}

const REMINDER_TASKS = 10;
const REMINDER_SUBJECT = 80;

/** The reminder text, or undefined when nothing is open or the list is fresh. */
export function staleReminder(view: TodoView, turns: number): string | undefined {
  const open = view.items.filter((task) => task.status !== "completed");
  if (open.length === 0 || view.staleTurns < turns) return undefined;
  const rows = open.slice(0, REMINDER_TASKS).map((task) => {
    const subject = task.text.length > REMINDER_SUBJECT ? `${task.text.slice(0, REMINDER_SUBJECT - 1)}…` : task.text;
    return `- ${task.id !== undefined ? `#${task.id} ` : ""}[${task.status}] ${subject}`;
  });
  if (open.length > rows.length) rows.push(`- …and ${open.length - rows.length} more`);
  return [
    `<system-reminder>The todo list has not been updated for ${view.staleTurns} turns. Open tasks:`,
    ...rows,
    "If any are done or no longer needed, update them with the todo tool; otherwise carry on. Do not mention this reminder.</system-reminder>",
  ].join("\n");
}

/** `todoReminder` and `todoReminderTurns` from ui.json; defaults when the file is missing or broken. */
function reminderSettings(): { on: boolean; turns: number } {
  try {
    const config = loadUiConfig();
    return { on: config.todoReminder, turns: config.todoReminderTurns };
  } catch {
    return { on: DEFAULT_UI_CONFIG.todoReminder, turns: DEFAULT_UI_CONFIG.todoReminderTurns };
  }
}

export function createTodoPanel(source: TodoPanelSource, clear?: PanelContribution["clear"]): PanelContribution {
  return panelFromData("todos", "TODOS", () => {
    const state = source.snapshot();
    if (state.available === false) return { summary: "-", available: false, unavailableReason: state.reason ?? "todo store unavailable" };
    return todosPanel(state.items);
  }, clear);
}

/**
 * Todos from rpiv-todo's session entries; no import of rpiv-todo itself. While tasks stay open
 * and untouched for `todoReminderTurns` turns, each model request carries a reminder appended
 * through Pi's per-request `context` hook (never written to the session).
 */
export default function todoPanel(pi: ExtensionAPI): void {
  let ctx: ExtensionContext | undefined;
  let available = false;
  let running = false;
  /** Rows completed when the user last prompted, before that prompt reaches the branch. */
  let promptCleared = new Set<string>();
  let todos: TodoTask[] = [];
  const view = (context: ExtensionContext | undefined = ctx): TodoView => {
    const read = context ? readTodoView(context.sessionManager.getBranch(), !running) : { items: [], staleTurns: 0 };
    return { ...read, items: read.items.filter((task) => task.status !== "completed" || !promptCleared.has(task.key)) };
  };
  const replay = (): void => {
    try {
      todos = view().items;
    } catch {
      todos = [];
    }
  };
  const changed = bindPanel(
    pi,
    createTodoPanel({ snapshot: () => (available ? { items: todos } : { items: [], available: false, reason: "rpiv-todo not loaded" }) }, {
      label: () => {
        const done = todos.filter((task) => task.status === "completed").length;
        return done ? `clear ${done} done` : todos.length ? `hide ${todos.length} open` : undefined;
      },
      // View only: finished tasks first; with none left, the open ones nobody works on any more.
      run: () => {
        const done = todos.filter((task) => task.status === "completed");
        const gone = done.length ? done : todos;
        if (gone.length) pi.appendEntry(TODO_CLEARED_ENTRY, { tasks: Object.fromEntries(gone.map((task) => [task.key, task.status])) });
        refresh();
      },
    }),
    (next) => {
      ctx = next;
      available = hasTool(pi, "todo");
      running = false;
      promptCleared = new Set();
      replay();
    },
  );
  const refresh = (): void => {
    replay();
    changed();
  };
  pi.on("session_tree", () => {
    promptCleared = new Set();
    refresh();
  });
  pi.on("session_compact", refresh);
  pi.on("tool_execution_end", (event) => {
    if (event.toolName === "todo") refresh();
  });
  // Run boundaries: a prompt drops the rows finished before it; the end of a run drops an all-done list.
  pi.on("before_agent_start", (event) => {
    if ((event as { messageType?: string }).messageType === "custom") return;
    for (const task of todos) if (task.status === "completed") promptCleared.add(task.key);
    refresh();
  });
  pi.on("agent_start", () => {
    running = true;
  });
  pi.on("agent_end", () => {
    running = false;
    refresh();
  });
  pi.on("context", (event, context) => {
    if (!available) return undefined;
    try {
      const current = view(context);
      if (!current.items.some((task) => task.status !== "completed")) return undefined;
      const settings = reminderSettings();
      const text = settings.on ? staleReminder(current, settings.turns) : undefined;
      if (!text) return undefined;
      return { messages: [...event.messages, { role: "user" as const, content: [{ type: "text" as const, text }], timestamp: Date.now() }] };
    } catch {
      return undefined;
    }
  });
  pi.on("session_shutdown", () => {
    ctx = undefined;
    todos = [];
  });
}
