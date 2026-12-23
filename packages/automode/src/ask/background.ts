// Adapted from pi-ask (MIT, Gagan Devagiri)
/**
 * Forms no tool call waits for: background calls, forms the user deferred with Ctrl+L, and forms
 * left open when Pi last stopped. They share one queue in request order, rebuilt from the session
 * journal of the active branch, and one way back to the agent (a follow-up message, delivery.ts).
 *
 * A queued form opens through the same dialog host as a blocking one, one at a time, and only
 * when the composer is empty, so it never takes over a draft. Ctrl+L or Esc puts it away; a line
 * under the composer counts what waits and `/ask-panel` brings it back.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createAskDelivery, type AskDelivery } from "./delivery.js";
import { createAskJournal, pendingForms, replayJournal, ASK_JOURNAL_ENTRY_TYPE, type AskJournal, type BranchEntryLike } from "./journal.js";
import type { AskOutput, Presenter } from "./tool.js";
import type { AskQuestion, FormResult } from "./types.js";

export const ASK_PENDING_WIDGET_KEY = "pi-ano-ask:pending";

export interface AskRuntime {
  journal: AskJournal;
  delivery: AskDelivery;
  /** Blocking forms on screen in this process: open, but not waiting in the queue. */
  live: Set<string>;
  /** Blocking calls whose outcome is journalled but whose tool result may not be on the branch yet. */
  returning: Set<string>;
  /** A journalled background or deferred form joins the queue. Returns how many forms wait. */
  enqueue(ctx: ExtensionContext, requestId: string): number;
  /** Runs a blocking form: an open queued form steps aside and comes back afterwards. */
  foreground<T>(ctx: ExtensionContext, requestId: string | undefined, run: () => Promise<T>): Promise<T>;
  /** The user chose "answer later": queued forms stay away until `/ask-panel`. */
  putAway(): void;
  /** `/ask-panel`: open the first waiting form even if it was put away. */
  open(ctx: ExtensionContext): void;
  /** The session started or the branch moved: rebuild from the journal. */
  attach(ctx: ExtensionContext): void;
  /** A run settled; deliver what waits and offer the next form. */
  settled(ctx: ExtensionContext, aborted: boolean): void;
  dispose(): void;
}

export interface AskRuntimeDeps {
  presenterFor: (ctx: ExtensionContext) => Presenter | undefined;
  /** Announces a question that starts waiting (terminal bell by default). */
  notify?: (subject: string) => void;
}

export const toOutput = (result: FormResult): AskOutput => ({
  status: result.status,
  answers: result.answers,
  unanswered: result.unanswered,
  skipped: result.skipped,
  expired: [],
  ...(result.comment ? { comment: result.comment } : {}),
});

export const questionSubject = (questions: readonly AskQuestion[]): string =>
  questions[0]?.label || questions[0]?.prompt || "A question is waiting";

export function createAskRuntime(pi: Pick<ExtensionAPI, "appendEntry" | "sendMessage">, deps: AskRuntimeDeps): AskRuntime {
  const journal = createAskJournal((entry) => pi.appendEntry(ASK_JOURNAL_ENTRY_TYPE, entry));
  const live = new Set<string>();
  const returning = new Set<string>();
  const delivery = createAskDelivery(pi, { isLive: (id) => live.has(id) || returning.has(id) });
  let shown: { requestId: string; controller: AbortController } | undefined;
  let hidden = false;
  // Blocking forms on screen, legacy ones included: a queued form never opens over them.
  let blocking = 0;
  let indicator: string | undefined;

  const pending = (ctx: ExtensionContext) =>
    pendingForms(replayJournal(ctx.sessionManager.getBranch() as unknown as BranchEntryLike[]), live);

  const updateIndicator = (ctx: ExtensionContext): void => {
    try {
      const waiting = pending(ctx).filter((record) => record.requestId !== shown?.requestId).length;
      const text = waiting === 0 ? undefined : `${waiting} question${waiting === 1 ? "" : "s"} waiting · /ask-panel`;
      if (text === indicator) return;
      indicator = text;
      ctx.ui.setWidget(ASK_PENDING_WIDGET_KEY, text === undefined ? undefined : [ctx.ui.theme.fg("dim", text)], { placement: "belowEditor" });
    } catch {
      // a stale context or no UI: the journal still has everything
    }
  };

  const showNext = (ctx: ExtensionContext, force = false): void => {
    if (shown || blocking > 0) return updateIndicator(ctx);
    if (hidden && !force) return updateIndicator(ctx);
    // A queued form never takes over a draft; the indicator says it waits.
    if (!force && (ctx.ui.getEditorText?.() ?? "").trim() !== "") return updateIndicator(ctx);
    let record;
    try {
      record = pending(ctx)[0];
    } catch {
      return; // stale context
    }
    const presenter = record && deps.presenterFor(ctx);
    if (!record || !presenter) return updateIndicator(ctx);
    hidden = false;
    const controller = new AbortController();
    const current = { requestId: record.requestId, controller };
    shown = current;
    updateIndicator(ctx);
    const recovered = record.mode === "foreground" && !record.deferred;
    const { requestId } = record;
    presenter(record.form.questions, {
      title: record.form.title,
      signal: controller.signal,
      draft: record.draft,
      onChange: journal.draftRecorder(requestId, record.draft),
      allowDefer: true,
      escapeDefers: true,
      notice: recovered ? "Left open when Pi stopped · Ctrl+L later" : "Answer now or Ctrl+L later",
    })
      .then((result) => {
        if (shown === current) shown = undefined;
        // Stepped aside for a blocking form, or the session moved: the journal keeps the draft.
        if (controller.signal.aborted) return;
        if (result.status === "deferred") {
          hidden = true;
          // A recovered blocking form must stay queued once the conversation moves on.
          if (recovered) journal.recordDefer(requestId);
        } else {
          journal.recordOutcome(requestId, toOutput(result), "message");
          delivery.post();
          delivery.pump(ctx);
        }
        showNext(ctx);
      })
      .catch((error: unknown) => {
        if (shown === current) shown = undefined;
        try {
          ctx.ui.notify(`ask: ${error instanceof Error ? error.message : String(error)}`, "error");
        } catch {
          // no UI left
        }
      });
  };

  const close = (): void => {
    shown?.controller.abort();
    shown = undefined;
  };

  return {
    journal,
    delivery,
    live,
    returning,
    enqueue(ctx, requestId) {
      const waiting = pending(ctx);
      const record = waiting.find((entry) => entry.requestId === requestId);
      if (record) deps.notify?.(questionSubject(record.form.questions));
      showNext(ctx);
      return waiting.length;
    },
    async foreground(ctx, requestId, run) {
      const displaced = !!shown;
      close();
      if (requestId) live.add(requestId);
      blocking += 1;
      try {
        return await run();
      } finally {
        blocking -= 1;
        if (requestId) live.delete(requestId);
        showNext(ctx, displaced);
      }
    },
    putAway() {
      hidden = true;
    },
    open(ctx) {
      if (shown) return;
      hidden = false;
      if (pending(ctx).length === 0) {
        ctx.ui.notify("No questions are waiting.", "info");
        return;
      }
      showNext(ctx, true);
    },
    attach(ctx) {
      close();
      hidden = false;
      indicator = undefined;
      try {
        delivery.attach(ctx);
        delivery.pump(ctx);
      } catch {
        // a stale context: the next lifecycle event rebuilds
      }
      updateIndicator(ctx);
    },
    settled(ctx, aborted) {
      returning.clear();
      delivery.pump(ctx, { trigger: "settled", aborted });
      showNext(ctx);
    },
    dispose: close,
  };
}

/** Lifecycle wiring: rebuild on session moves, deliver at turn boundaries, `/ask-panel`. */
export function registerAskBackground(pi: ExtensionAPI, runtime: AskRuntime): void {
  pi.on("session_start", (_event, ctx) => runtime.attach(ctx));
  pi.on("session_tree", (_event, ctx) => runtime.attach(ctx));
  pi.on("session_shutdown", () => runtime.dispose());
  pi.on("agent_start", () => runtime.delivery.started());
  pi.on("turn_end", (event, ctx) => runtime.delivery.boundary(ctx, event));
  pi.on("agent_before_settle", (event, ctx) => runtime.delivery.boundary(ctx, event));
  pi.on("agent_settled", (event, ctx) => runtime.settled(ctx, event.aborted));
  // A manual compaction keeps Pi busy without a run; pick up afterwards.
  pi.on("session_compact", (_event, ctx) => runtime.delivery.pump(ctx));
  pi.registerCommand("ask-panel", {
    description: "Show waiting ask_user questions",
    handler: async (_args, ctx) => runtime.open(ctx),
  });
}
