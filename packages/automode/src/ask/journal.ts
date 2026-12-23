// Adapted from pi-ask (MIT, Gagan Devagiri)
/**
 * Session journal of `ask_user` forms. Every form, draft and outcome is appended to the session as
 * a custom entry (never model context), so pending and answered questions survive `/reload`,
 * resume and fork. `replayJournal` rebuilds state from the ACTIVE branch only and ignores
 * anything it does not recognise.
 */
import { randomUUID } from "node:crypto";
import type { AskQuestion, FormDraft } from "./types.js";
import type { AskOutput } from "./tool.js";

/** `customType` of journal entries (`pi.appendEntry`). */
export const ASK_JOURNAL_ENTRY_TYPE = "pi-ano-ask:journal";
/** `customType` of the follow-up message that carries a late answer; it also proves delivery. */
export const ASK_ANSWER_MESSAGE_TYPE = "pi-ano-ask:answer";
export const ASK_JOURNAL_VERSION = 1;

/** `foreground`: the tool call waits on the form. `background`: the call returned `queued`. */
export type AskFormMode = "foreground" | "background";
/** `tool`: the outcome was the tool call's result. `message`: it is sent as a follow-up. */
export type AskOutcomeChannel = "tool" | "message";

export interface AskFormSnapshot {
  questions: AskQuestion[];
  title?: string;
}

interface EntryBase {
  v: typeof ASK_JOURNAL_VERSION;
  requestId: string;
  at: number;
}

export type AskJournalEntry =
  | (EntryBase & { kind: "form"; mode: AskFormMode; form: AskFormSnapshot; toolCallId?: string })
  | (EntryBase & { kind: "draft"; draft: FormDraft })
  /** A foreground form moved to the queue ("answer later"). */
  | (EntryBase & { kind: "defer" })
  | (EntryBase & { kind: "outcome"; outcomeId: string; channel: AskOutcomeChannel; result: AskOutput });

export type AskOutcomeEntry = Extract<AskJournalEntry, { kind: "outcome" }>;

/** `details` of the follow-up message. */
export interface AskAnswerMessageDetails {
  requestId: string;
  outcomeId: string;
  result: AskOutput;
}

export interface AskJournal {
  /** Saves an accepted form and returns its new request id. */
  recordForm(input: { form: AskFormSnapshot; mode: AskFormMode; toolCallId?: string }): string;
  /** Appends a draft entry only when the draft changed. */
  draftRecorder(requestId: string, initial?: FormDraft): (draft: FormDraft) => void;
  recordDefer(requestId: string): void;
  recordOutcome(requestId: string, result: AskOutput, channel: AskOutcomeChannel): AskOutcomeEntry;
}

type Unstamped = AskJournalEntry extends infer T ? (T extends unknown ? Omit<T, "v" | "at"> : never) : never;

export function createAskJournal(
  append: (entry: AskJournalEntry) => void,
  deps: { now?: () => number; newId?: () => string } = {},
): AskJournal {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => randomUUID().replace(/-/g, "").slice(0, 8));
  const write = <T extends Unstamped>(entry: T): T & EntryBase => {
    const full = { ...entry, v: ASK_JOURNAL_VERSION, at: now() } as T & EntryBase;
    append(full as unknown as AskJournalEntry);
    return full;
  };
  return {
    recordForm({ form, mode, toolCallId }) {
      const requestId = `ask-${newId()}`;
      write({ kind: "form", requestId, mode, form, ...(toolCallId ? { toolCallId } : {}) });
      return requestId;
    },
    draftRecorder(requestId, initial) {
      let last = JSON.stringify(initial ?? { answers: {} });
      return (draft) => {
        const key = JSON.stringify(draft);
        if (key === last) return;
        write({ kind: "draft", requestId, draft });
        last = key;
      };
    },
    recordDefer(requestId) {
      write({ kind: "defer", requestId });
    },
    recordOutcome(requestId, result, channel) {
      return write({ kind: "outcome", requestId, outcomeId: newId(), channel, result: { ...result, requestId } });
    },
  };
}

/** The parts of a Pi `SessionEntry` the replay reads. */
export interface BranchEntryLike {
  type: string;
  customType?: string;
  data?: unknown;
  details?: unknown;
  message?: unknown;
}

export interface AskJournalRecord {
  requestId: string;
  mode: AskFormMode;
  form: AskFormSnapshot;
  toolCallId?: string;
  draft?: FormDraft;
  deferred: boolean;
  /** Latest outcome; undefined while the form is open. */
  outcome?: AskOutcomeEntry;
  /** Outcome ids already on the branch as answer messages. */
  delivered: Set<string>;
  /** A user or assistant message landed while the form was open: the conversation went on. */
  supersededByMessage: boolean;
  /** Pi recorded the tool result for this foreground call. */
  toolResultOnBranch: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function parseEntry(data: unknown): AskJournalEntry | undefined {
  if (!isRecord(data) || data.v !== ASK_JOURNAL_VERSION || typeof data.requestId !== "string") return undefined;
  switch (data.kind) {
    case "form":
      return isRecord(data.form) && Array.isArray(data.form.questions) ? (data as unknown as AskJournalEntry) : undefined;
    case "draft":
      return isRecord(data.draft) && isRecord(data.draft.answers) ? (data as unknown as AskJournalEntry) : undefined;
    case "outcome":
      return typeof data.outcomeId === "string" && isRecord(data.result) ? (data as unknown as AskJournalEntry) : undefined;
    case "defer":
      return data as unknown as AskJournalEntry;
    default:
      return undefined;
  }
}

/** Records in request order, rebuilt from the active branch. */
export function replayJournal(entries: readonly BranchEntryLike[]): AskJournalRecord[] {
  const records = new Map<string, AskJournalRecord>();
  const delivered = new Map<string, string>();
  const toolResults = new Set<string>();
  for (const entry of entries) {
    const message = entry.message;
    if (entry.type === "message" && isRecord(message) && message.role === "toolResult" && typeof message.toolCallId === "string") {
      toolResults.add(message.toolCallId);
    }
  }
  for (const entry of entries) {
    if (entry.type === "custom_message") {
      if (entry.customType === ASK_ANSWER_MESSAGE_TYPE && isRecord(entry.details)) {
        const { outcomeId, requestId } = entry.details;
        if (typeof outcomeId === "string" && typeof requestId === "string") delivered.set(outcomeId, requestId);
      }
      continue;
    }
    if (entry.type === "message") {
      const role = isRecord(entry.message) ? entry.message.role : undefined;
      if (role === "user" || role === "assistant") {
        for (const record of records.values()) if (!record.outcome) record.supersededByMessage = true;
      }
      continue;
    }
    if (entry.type !== "custom" || entry.customType !== ASK_JOURNAL_ENTRY_TYPE) continue;
    const parsed = parseEntry(entry.data);
    if (!parsed) continue;
    if (parsed.kind === "form") {
      if (!records.has(parsed.requestId)) {
        records.set(parsed.requestId, {
          requestId: parsed.requestId,
          mode: parsed.mode === "background" ? "background" : "foreground",
          form: parsed.form,
          ...(parsed.toolCallId ? { toolCallId: parsed.toolCallId } : {}),
          deferred: false,
          delivered: new Set(),
          supersededByMessage: false,
          toolResultOnBranch: !!parsed.toolCallId && toolResults.has(parsed.toolCallId),
        });
      }
      continue;
    }
    // Anything about a form this branch never asked is ignored.
    const record = records.get(parsed.requestId);
    if (!record) continue;
    if (parsed.kind === "draft") record.draft = parsed.draft;
    else if (parsed.kind === "defer") record.deferred = true;
    else if (parsed.kind === "outcome") record.outcome = parsed;
  }
  for (const [outcomeId, requestId] of delivered) records.get(requestId)?.delivered.add(outcomeId);
  return [...records.values()];
}

/**
 * Forms waiting for an answer, first asked first: background and deferred forms, plus foreground
 * forms left open when Pi stopped that the conversation has not moved past. `live` are blocking
 * forms on screen in this process: open, not interrupted.
 */
export function pendingForms(records: readonly AskJournalRecord[], live: ReadonlySet<string> = new Set()): AskJournalRecord[] {
  return records.filter((record) => {
    if (record.outcome) return false;
    if (record.mode === "background" || record.deferred) return true;
    return !live.has(record.requestId) && !record.supersededByMessage;
  });
}

/**
 * Outcomes still to be sent as a follow-up. A foreground answer whose tool result never reached
 * the branch (Pi died in between) counts only with `unrecordedTool`, which is safe on a rebuild:
 * a live call may still be writing its result.
 */
export function undeliveredOutcomes(
  records: readonly AskJournalRecord[],
  options: { unrecordedTool?: boolean } = {},
): AskOutcomeEntry[] {
  return records
    .filter(
      (record) =>
        !!record.outcome &&
        !record.delivered.has(record.outcome.outcomeId) &&
        (record.outcome.channel === "message" ||
          (options.unrecordedTool === true && !!record.toolCallId && !record.toolResultOnBranch)),
    )
    .map((record) => record.outcome as AskOutcomeEntry);
}
