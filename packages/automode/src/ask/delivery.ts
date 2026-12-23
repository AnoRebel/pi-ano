// Adapted from pi-ask (MIT, Gagan Devagiri)
/**
 * Sends journalled outcomes to the agent as a follow-up message, for forms no tool call waits
 * for: background, deferred and recovered forms.
 *
 * Exactly-once rests on the session branch: an outcome is delivered when its answer message is on
 * the branch. Process-local state only tracks sends still in flight and foreground outcomes
 * orphaned before a restart.
 */
import type { BoundaryResult, BoundaryState, CustomMessageEntryDraft, ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  ASK_ANSWER_MESSAGE_TYPE,
  replayJournal,
  undeliveredOutcomes,
  type AskAnswerMessageDetails,
  type AskOutcomeEntry,
  type BranchEntryLike,
} from "./journal.js";
import type { AskOutput } from "./tool.js";
import type { AskQuestion } from "./types.js";

/**
 * - `propose`: a working agent's turn just ended; the answer joins as a boundary entry.
 * - `wake`: the agent is idle; the answer starts a turn.
 * - `append`: added without starting a turn (cancellations, and anything left after the user
 *   aborted the run: stopping the agent must not be undone by an answer).
 * - `hold`: already on its way, or a boundary or settle will follow.
 */
export type AskDeliveryAction = "propose" | "wake" | "append" | "hold";
/** `now`: just recorded or rebuilt. `boundary`: a turn ended. `settled`: the run is over. */
export type AskDeliveryTrigger = "now" | "boundary" | "settled";

export interface AskDeliveryItem {
  outcomeId: string;
  cancelled: boolean;
  inFlight: boolean;
}

export interface AskDeliverySituation {
  trigger: AskDeliveryTrigger;
  idle: boolean;
  aborted?: boolean;
}

/** One step per item, in request order. Pure. */
export function planDelivery(
  items: readonly AskDeliveryItem[],
  situation: AskDeliverySituation,
): { outcomeId: string; action: AskDeliveryAction }[] {
  const idle = situation.trigger === "settled" || situation.idle;
  let woken = false;
  return items.map(({ outcomeId, cancelled, inFlight }) => {
    const step = (action: AskDeliveryAction) => ({ outcomeId, action });
    if (inFlight) return step("hold");
    if (situation.trigger === "boundary") return step("propose");
    // Once one answer woke the agent, the rest join at its first boundary.
    if (!idle || woken) return step("hold");
    if (cancelled || situation.aborted) return step("append");
    woken = true;
    return step("wake");
  });
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Model-facing text: names the request and each question, so it stands without the original call. */
export function formatDeliveredOutcome(result: AskOutput, questions: readonly AskQuestion[], title?: string): string {
  const subject = `${result.requestId ?? ""}${title ? ` (${oneLine(title)})` : ""}`;
  const cancelled = result.status === "cancelled";
  const heading = cancelled
    ? `The user cancelled ask_user ${subject}. Cancellation is not approval.`
    : result.status === "expired"
      ? `ask_user ${subject} expired unanswered. Fallbacks are your own assumption, never approval.`
      : `The user answered ask_user ${subject}:`;
  const skipped = new Set(result.skipped);
  const fallbacks = new Set(result.expired);
  const lines = questions.map((question) => {
    const asked = `- ${question.id} "${oneLine(question.prompt)}"`;
    if (cancelled) return asked;
    if (skipped.has(question.id)) return `${asked}: (skipped; not an answer)`;
    const answer = result.answers[question.id];
    if (!answer) return `${asked}: (unanswered)`;
    const parts = [answer.values.join(", ")];
    if (answer.note) parts.push(`note: ${oneLine(answer.note)}`);
    return `${asked}: ${parts.filter(Boolean).join("; ")}${fallbacks.has(question.id) ? " (fallback)" : ""}`;
  });
  const reason = cancelled && result.comment ? [`Reason: ${oneLine(result.comment)}`] : [];
  return [heading, ...reason, ...lines].join("\n");
}

type DeliveryContext = Pick<ExtensionContext, "isIdle" | "sessionManager">;

export interface AskDelivery {
  /** The branch was (re)built: a foreground answer whose tool result never landed is adopted. */
  attach(ctx: DeliveryContext): void;
  /** An outcome was just journalled with channel `message`. */
  post(): void;
  /** A run started: sends the branch still lacks are retried by the next pump. */
  started(): void;
  /** Deliver what can be delivered now. */
  pump(ctx: DeliveryContext, situation?: { trigger?: AskDeliveryTrigger; aborted?: boolean }): void;
  /** `turn_end` / `agent_before_settle`: pending answers join the running work. */
  boundary(ctx: DeliveryContext, event: Pick<BoundaryState, "entries" | "outcome">): BoundaryResult | undefined;
}

export function createAskDelivery(
  pi: Pick<ExtensionAPI, "sendMessage">,
  { isLive = () => false }: { isLive?: (requestId: string) => boolean } = {},
): AskDelivery {
  const inFlight = new Set<string>();
  // False while the branch is known to have nothing pending, so ordinary boundaries cost nothing.
  let watching = true;
  let adopted = new Set<string>();

  const records = (ctx: DeliveryContext) => replayJournal(ctx.sessionManager.getBranch() as unknown as BranchEntryLike[]);

  const message = (outcome: AskOutcomeEntry, ctx: DeliveryContext) => {
    const record = records(ctx).find((entry) => entry.requestId === outcome.requestId);
    const details: AskAnswerMessageDetails = { requestId: outcome.requestId, outcomeId: outcome.outcomeId, result: outcome.result };
    return {
      customType: ASK_ANSWER_MESSAGE_TYPE,
      content: formatDeliveredOutcome(outcome.result, record?.form.questions ?? [], record?.form.title),
      display: true,
      details,
    };
  };

  const plan = (ctx: DeliveryContext, situation: AskDeliverySituation) => {
    if (!watching) return undefined;
    const pending = undeliveredOutcomes(records(ctx), { unrecordedTool: true }).filter(
      (outcome) => outcome.channel === "message" || adopted.has(outcome.outcomeId),
    );
    if (pending.length === 0) {
      watching = false;
      return undefined;
    }
    const byId = new Map(pending.map((outcome) => [outcome.outcomeId, outcome]));
    const steps = planDelivery(
      pending.map((outcome) => ({
        outcomeId: outcome.outcomeId,
        cancelled: outcome.result.status === "cancelled",
        inFlight: inFlight.has(outcome.outcomeId),
      })),
      situation,
    );
    return steps.map((step) => ({ ...step, outcome: byId.get(step.outcomeId) as AskOutcomeEntry }));
  };

  return {
    attach(ctx) {
      adopted = new Set(
        undeliveredOutcomes(records(ctx), { unrecordedTool: true })
          .filter((outcome) => outcome.channel === "tool" && !isLive(outcome.requestId))
          .map((outcome) => outcome.outcomeId),
      );
      watching = true;
    },
    post() {
      watching = true;
    },
    started() {
      inFlight.clear();
    },
    pump(ctx, situation = {}) {
      const idle = ctx.isIdle();
      if (idle) inFlight.clear();
      for (const step of plan(ctx, { trigger: situation.trigger ?? "now", aborted: situation.aborted, idle }) ?? []) {
        if (step.action !== "wake" && step.action !== "append") continue;
        inFlight.add(step.outcomeId);
        try {
          pi.sendMessage(message(step.outcome, ctx), { triggerTurn: step.action === "wake" });
        } catch {
          inFlight.delete(step.outcomeId); // not sent: retried by the next pump
        }
      }
    },
    boundary(ctx, event) {
      const proposed = (plan(ctx, { trigger: "boundary", idle: false }) ?? []).filter((step) => step.action === "propose");
      if (proposed.length === 0) return undefined;
      // Pi appends these as soon as the handlers return, so the branch answers the next check.
      const entries = [
        ...event.entries,
        ...proposed.map((step): CustomMessageEntryDraft => ({ type: "custom_message", ...message(step.outcome, ctx) })),
      ];
      const wantsTurn = event.outcome === "completed" && proposed.some((step) => step.outcome.result.status !== "cancelled");
      return wantsTurn ? { entries, continue: true } : { entries };
    },
  };
}
