import type { AskQuestion, FormAnswer, FormDraft, FormResult } from "./types.js";
import { ENVELOPE_PREFIX, ENVELOPE_SUFFIX } from "./legacy.js";

export type AskStatus = "submitted" | "cancelled" | "unavailable" | "invalid" | "queued" | "deferred" | "expired";

export interface AskInput {
  questions: AskQuestion[];
  title?: string;
  background?: boolean;
  timeoutSeconds?: number;
  comment?: string;
}

export interface AskOutput {
  status: AskStatus;
  answers: Record<string, FormAnswer>;
  unanswered: string[];
  skipped: string[];
  expired: string[];
  comment?: string;
  /** Ties a `queued`/`deferred` receipt to the answer delivered later. */
  requestId?: string;
  /** Forms waiting, this one included (`queued` only). */
  pending?: number;
}

export interface PresentOptions {
  title?: string;
  timeoutSeconds?: number;
  signal: AbortSignal;
  /** Restores an earlier draft. */
  draft?: FormDraft;
  /** Every change to the answers, for the session journal. */
  onChange?: (draft: FormDraft) => void;
  /** Ctrl+L ("answer later") ends the form as `deferred`. */
  allowDefer?: boolean;
  /** Esc defers instead of cancelling. */
  escapeDefers?: boolean;
  /** The first key pressed in the form. */
  onInteract?: () => void;
  notice?: string;
}

export type Presenter = (questions: readonly AskQuestion[], options: PresentOptions) => Promise<FormResult>;

export interface AskDeps {
  presenter?: Presenter;
  signal?: AbortSignal;
  /** Extra presentation options: draft journaling, "answer later". */
  present?: Omit<PresentOptions, "signal" | "title" | "timeoutSeconds">;
}

export const emptyOutput = (status: AskStatus): AskOutput => ({ status, answers: {}, unanswered: [], skipped: [], expired: [] });

export type AskValidation = { ok: true; questions: AskQuestion[] } | { ok: false; message: string };

export function validateAskInput(input: AskInput): AskValidation {
  const questions = Array.isArray(input.questions) ? input.questions : [];
  if (questions.length === 0) return { ok: false, message: "at least one question is required" };
  if (input.timeoutSeconds !== undefined && (!Number.isFinite(input.timeoutSeconds) || input.timeoutSeconds <= 0)) {
    return { ok: false, message: "timeoutSeconds must be a positive number" };
  }

  const ids = new Set<string>();
  for (const question of questions) {
    if (!question.id || !question.prompt) return { ok: false, message: "every question needs an id and a prompt" };
    if (ids.has(question.id)) return { ok: false, message: `duplicate question id: ${question.id}` };
    ids.add(question.id);
    if (question.type !== "single" && question.type !== "multi" && question.type !== "text") {
      return { ok: false, message: `question ${question.id} has an unknown type` };
    }
    if (question.type !== "text" && (!question.options || question.options.length === 0)) {
      return { ok: false, message: `question ${question.id} needs at least one option` };
    }
  }
  return { ok: true, questions };
}

function formatAnswer(answer: FormAnswer): string {
  const values = answer.values.length > 0 ? answer.values : answer.customText ? [answer.customText] : [];
  return values.length > 0 ? values.join(", ") : "(no input)";
}

/** Text sent to the agent for answers given outside a tool call (`/answer`). */
export function formatAskText(questions: readonly AskQuestion[], result: FormResult): string {
  const segments = questions
    .filter((question) => result.answers[question.id])
    .map((question) => `"${question.prompt}"="${formatAnswer(result.answers[question.id] as FormAnswer)}"`);
  if (segments.length === 0) return "User declined to answer questions";
  return `${ENVELOPE_PREFIX} ${segments.join(", ")}. ${ENVELOPE_SUFFIX}`;
}

function fallbackAnswers(questions: readonly AskQuestion[]): Record<string, FormAnswer> {
  const answers: Record<string, FormAnswer> = {};
  for (const question of questions) {
    if (question.fallback === undefined) continue;
    const values = Array.isArray(question.fallback) ? question.fallback : [question.fallback];
    answers[question.id] = { values, labels: values };
  }
  return answers;
}

/**
 * Runs one blocking questionnaire. Presentation is injected, so this module stays testable and
 * the tool layer chooses inline/centered dialogs. Background questions are queued by the tool
 * layer (see background.ts) and never reach this function.
 */
export async function runAsk(input: AskInput, deps: AskDeps): Promise<AskOutput> {
  const validation = validateAskInput(input);
  if (!validation.ok) return { ...emptyOutput("invalid"), comment: validation.message };
  if (!deps.presenter) return emptyOutput("unavailable");

  const controller = new AbortController();
  const turn = deps.signal;
  const forward = () => controller.abort();
  turn?.addEventListener("abort", forward, { once: true });
  if (turn?.aborted) controller.abort();

  const timeoutMs = input.timeoutSeconds ? input.timeoutSeconds * 1000 : 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry =
    timeoutMs > 0
      ? new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
          timer.unref?.();
        })
      : undefined;

  const present = deps.presenter(validation.questions, {
    ...deps.present,
    title: input.title,
    timeoutSeconds: input.timeoutSeconds,
    signal: controller.signal,
    onInteract: () => {
      // Any key stops the countdown for good; the form then waits like any other.
      clearTimeout(timer);
      deps.present?.onInteract?.();
    },
  });

  const result = expiry ? await Promise.race([present.catch(() => null), expiry]) : await present;
  clearTimeout(timer);
  turn?.removeEventListener("abort", forward);

  if (!result) {
    // Expired: close the form so a later answer cannot be silently lost.
    controller.abort();
    const ids = validation.questions.map((question) => question.id);
    const answers = fallbackAnswers(validation.questions);
    return { ...emptyOutput("expired"), answers, unanswered: ids.filter((id) => !answers[id]), expired: Object.keys(answers) };
  }

  return {
    status: result.status,
    answers: result.answers,
    unanswered: result.unanswered,
    skipped: result.skipped,
    expired: [],
    ...(result.comment ? { comment: result.comment } : {}),
  };
}
