import type { AskQuestion, FormAnswer, FormResult } from "./types.js";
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
}

export interface PresentOptions {
  title?: string;
  timeoutSeconds?: number;
  signal: AbortSignal;
}

export type Presenter = (questions: readonly AskQuestion[], options: PresentOptions) => Promise<FormResult>;

export interface AskDeps {
  presenter?: Presenter;
  send?: (text: string) => void;
  signal?: AbortSignal;
}

const empty = (status: AskStatus): AskOutput => ({ status, answers: {}, unanswered: [], skipped: [], expired: [] });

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

/** Text delivered to the agent for a background or deferred answer. */
export function formatAskText(questions: readonly AskQuestion[], result: FormResult): string {
  const segments = questions
    .filter((question) => result.answers[question.id])
    .map((question) => `"${question.prompt}"="${formatAnswer(result.answers[question.id] as FormAnswer)}"`);
  if (segments.length === 0) return "User declined to answer questions";
  return `${ENVELOPE_PREFIX} ${segments.join(", ")}. ${ENVELOPE_SUFFIX}`;
}

function fallbackAnswers(questions: readonly AskQuestion[]): Record<string, FormAnswer> {
  const answers: Record<string, FormAnswer> = {};
  const expired: string[] = [];
  for (const question of questions) {
    const fallback = question.fallback;
    if (fallback === undefined) {
      expired.push(question.id);
      continue;
    }
    const values = Array.isArray(fallback) ? fallback : [fallback];
    answers[question.id] = { values, labels: values };
    expired.push(question.id);
  }
  return answers;
}

/**
 * Runs one questionnaire. Presentation is injected, so this module stays testable
 * and the tool layer chooses inline/centered dialogs.
 */
export async function runAsk(input: AskInput, deps: AskDeps): Promise<AskOutput> {
  const validation = validateAskInput(input);
  if (!validation.ok) return { ...empty("invalid"), comment: validation.message };
  if (!deps.presenter) return empty("unavailable");

  // A background question outlives the turn, so only a blocking one follows its signal.
  const controller = new AbortController();
  const turn = input.background ? undefined : deps.signal;
  const forward = () => controller.abort();
  turn?.addEventListener("abort", forward, { once: true });
  if (turn?.aborted) controller.abort();

  const present = deps.presenter(validation.questions, {
    title: input.title,
    timeoutSeconds: input.timeoutSeconds,
    signal: controller.signal,
  });

  if (input.background) {
    void present
      .then((result) => {
        if (result?.status === "submitted" && deps.send) deps.send(formatAskText(validation.questions, result));
      })
      .catch(() => {});
    return empty("queued");
  }

  const timeoutMs = input.timeoutSeconds ? input.timeoutSeconds * 1000 : 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = timeoutMs > 0
    ? await Promise.race([
        present.catch(() => null),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
          timer.unref?.();
        }),
      ])
    : await present;
  clearTimeout(timer);
  turn?.removeEventListener("abort", forward);

  if (!result) {
    // Expired: close the form so a later answer cannot be silently lost.
    controller.abort();
    return { ...empty("expired"), answers: fallbackAnswers(validation.questions), expired: validation.questions.map((question) => question.id) };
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
