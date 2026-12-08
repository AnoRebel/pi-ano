import type { AskQuestion } from "./types.js";

export type QueueStatus = "queued" | "deferred" | "delivered" | "expired";

export interface QueueEntry {
  id: string;
  questions: readonly AskQuestion[];
  status: QueueStatus;
}

export interface QuestionQueue {
  enqueue(questions: readonly AskQuestion[]): string;
  take(id: string): QueueEntry | undefined;
  defer(id: string): QueueEntry | undefined;
  resume(id: string): QueueEntry | undefined;
  expire(id: string): QueueEntry | undefined;
  pending(): QueueEntry[];
  deferred(): QueueEntry[];
  get(id: string): QueueEntry | undefined;
}

/**
 * Waiting questions. `take` is the only delivery path, so each question is
 * delivered exactly once even when a timeout and a human answer race.
 */
export function createQueue(): QuestionQueue {
  const entries = new Map<string, QueueEntry>();
  const order: string[] = [];

  const byStatus = (status: QueueStatus): QueueEntry[] =>
    order.map((id) => entries.get(id)).filter((entry): entry is QueueEntry => entry?.status === status);

  return {
    enqueue(questions) {
      if (questions.length === 0) throw new Error("cannot queue an empty questionnaire");
      const id = crypto.randomUUID();
      entries.set(id, { id, questions: [...questions], status: "queued" });
      order.push(id);
      return id;
    },
    take(id) {
      const entry = entries.get(id);
      if (!entry || entry.status !== "queued") return undefined;
      entry.status = "delivered";
      return entry;
    },
    defer(id) {
      const entry = entries.get(id);
      if (!entry || entry.status !== "queued") return undefined;
      entry.status = "deferred";
      return entry;
    },
    resume(id) {
      const entry = entries.get(id);
      if (!entry || entry.status !== "deferred") return undefined;
      entry.status = "queued";
      return entry;
    },
    expire(id) {
      const entry = entries.get(id);
      if (!entry || (entry.status !== "queued" && entry.status !== "deferred")) return undefined;
      entry.status = "expired";
      return entry;
    },
    pending: () => byStatus("queued"),
    deferred: () => byStatus("deferred"),
    get: (id) => entries.get(id),
  };
}
