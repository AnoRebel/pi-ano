import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { panelFromData, todosPanel, type PanelContribution, type TodoItem } from "@anorebel/pi-ano-ui";
import { bindPanel, hasTool } from "./bind.js";

export interface TodoPanelSource {
  snapshot(): { items: readonly TodoItem[]; available?: boolean; reason?: string };
}

const STATUSES = new Set(["pending", "in_progress", "completed", "deleted"]);
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : undefined;

/** rpiv-todo's persisted `{ tasks, nextId }` snapshot, mapped to sidebar rows; undefined when malformed. */
function items(details: unknown): TodoItem[] | undefined {
  const tasks = object(details)?.tasks;
  if (!Array.isArray(tasks)) return undefined;
  const rows: TodoItem[] = [];
  for (const task of tasks) {
    const value = object(task);
    if (!value || typeof value.subject !== "string" || !STATUSES.has(value.status as string)) return undefined;
    if (value.status !== "deleted") rows.push({ text: value.subject, status: value.status as TodoItem["status"] });
  }
  return rows;
}

/**
 * Replays rpiv-todo's latest snapshot from the session branch, as rpiv-todo does
 * itself: `rpiv-todo-state` custom entries are authoritative once present,
 * otherwise the last `todo` tool result's `details`.
 */
export function readTodos(branch: Iterable<unknown>): TodoItem[] {
  let fromEntries: TodoItem[] | undefined;
  let fromResults: TodoItem[] | undefined;
  for (const raw of branch) {
    const entry = object(raw);
    if (entry?.type === "custom" && entry.customType === "rpiv-todo-state") fromEntries = items(entry.data) ?? fromEntries;
    const message = object(entry?.message);
    if (entry?.type === "message" && message?.role === "toolResult" && message.toolName === "todo") fromResults = items(message.details) ?? fromResults;
  }
  return fromEntries ?? fromResults ?? [];
}

export function createTodoPanel(source: TodoPanelSource): PanelContribution {
  return panelFromData("todos", "TODOS", () => {
    const state = source.snapshot();
    if (state.available === false) return { summary: "-", available: false, unavailableReason: state.reason ?? "todo store unavailable" };
    return todosPanel(state.items);
  });
}

/** Todos from rpiv-todo's session entries; no import of rpiv-todo itself. */
export default function todoPanel(pi: ExtensionAPI): void {
  let ctx: ExtensionContext | undefined;
  let available = false;
  let todos: TodoItem[] = [];
  const replay = (): void => {
    try {
      todos = ctx ? readTodos(ctx.sessionManager.getBranch()) : [];
    } catch {
      todos = [];
    }
  };
  const changed = bindPanel(
    pi,
    createTodoPanel({ snapshot: () => (available ? { items: todos } : { items: [], available: false, reason: "rpiv-todo not loaded" }) }),
    (next) => {
      ctx = next;
      available = hasTool(pi, "todo");
      replay();
    },
  );
  const refresh = (): void => {
    replay();
    changed();
  };
  pi.on("session_tree", refresh);
  pi.on("session_compact", refresh);
  pi.on("tool_execution_end", (event) => {
    if (event.toolName === "todo") refresh();
  });
  pi.on("session_shutdown", () => {
    ctx = undefined;
    todos = [];
  });
}
