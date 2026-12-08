import { Type } from "typebox";

export const MAX_QUESTIONS = 4;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const MAX_HEADER_LENGTH = 16;
export const MAX_LABEL_LENGTH = 60;
export const RESERVED_LABELS = ["Other", "Type something.", "Next"] as const;

export const DECLINE_MESSAGE = "User declined to answer questions";
export const ENVELOPE_PREFIX = "User has answered your questions:";
export const ENVELOPE_SUFFIX = "You can now continue with the user's answers in mind.";

export const ERROR_MESSAGES = {
  no_ui: "Error: UI not available (running in non-interactive mode)",
  no_custom_ui:
    "Error: this client cannot render the questionnaire (custom UI is unavailable, e.g. RPC/ACP hosts such as Zed or Paseo). The user never saw the questions — do NOT treat this as a decline. Ask the questions as plain chat text instead, without using this tool.",
  no_questions: "Error: At least one question is required",
  too_many_questions: `Error: At most ${MAX_QUESTIONS} questions are allowed per invocation`,
  duplicate_question: "Error: Question text must be unique within an invocation",
  empty_options: `Error: Each question requires at least ${MIN_OPTIONS} options`,
  reserved_label: `Error: Option label is reserved (${RESERVED_LABELS.join(", ")})`,
  duplicate_option_label: "Error: Option labels must be unique within a question",
} as const;

export type LegacyQuestionnaireError =
  | "no_ui"
  | "no_custom_ui"
  | "no_questions"
  | "empty_options"
  | "too_many_questions"
  | "duplicate_question"
  | "duplicate_option_label"
  | "reserved_label";

export interface LegacyOption {
  label: string;
  description: string;
  preview?: string;
}

export interface LegacyQuestion {
  question: string;
  header: string;
  options: LegacyOption[];
  multiSelect?: boolean;
}

export interface LegacyParams {
  questions: LegacyQuestion[];
}

export interface LegacyAnswer {
  questionIndex: number;
  question: string;
  kind: "option" | "custom" | "multi";
  answer: string | null;
  selected?: string[];
  notes?: string;
  preview?: string;
}

export interface LegacyResult {
  answers: LegacyAnswer[];
  cancelled: boolean;
  globalNote?: string;
  unanswered?: number[];
  error?: LegacyQuestionnaireError;
}

export const legacySchema = Type.Object({
  questions: Type.Array(
    Type.Object({
      question: Type.String(),
      header: Type.String({ maxLength: MAX_HEADER_LENGTH }),
      options: Type.Array(
        Type.Object({
          label: Type.String({ maxLength: MAX_LABEL_LENGTH }),
          description: Type.String(),
          preview: Type.Optional(Type.String()),
        }),
        { minItems: MIN_OPTIONS, maxItems: MAX_OPTIONS },
      ),
      multiSelect: Type.Optional(Type.Boolean()),
    }),
    { minItems: 1, maxItems: MAX_QUESTIONS },
  ),
});

const RESERVED = new Set<string>(RESERVED_LABELS);

export type ValidationResult = { ok: true } | { ok: false; error: LegacyQuestionnaireError; message: string };

const failure = (error: LegacyQuestionnaireError): ValidationResult => ({ ok: false, error, message: ERROR_MESSAGES[error] });

/** Runtime guards in the same order as the contract: reserved labels before label duplicates. */
export function validateLegacy(params: LegacyParams): ValidationResult {
  if (!Array.isArray(params.questions) || params.questions.length === 0) return failure("no_questions");
  if (params.questions.length > MAX_QUESTIONS) return failure("too_many_questions");

  const seenQuestions = new Set<string>();
  for (const question of params.questions) {
    if (seenQuestions.has(question.question)) return failure("duplicate_question");
    seenQuestions.add(question.question);
  }

  for (const question of params.questions) {
    if (question.options.length < MIN_OPTIONS) return failure("empty_options");
    const labels = new Set<string>();
    for (const option of question.options) {
      if (RESERVED.has(option.label)) return failure("reserved_label");
      if (labels.has(option.label)) return failure("duplicate_option_label");
      labels.add(option.label);
    }
  }

  return { ok: true };
}

export interface ToolResult {
  content: { type: "text"; text: string }[];
  details: LegacyResult;
}

const scalar = (answer: LegacyAnswer): string => {
  if (answer.kind === "multi") {
    const values = [...(answer.selected ?? [])];
    if (answer.answer) values.push(answer.answer);
    return values.length > 0 ? values.join(", ") : "(no input)";
  }
  if (answer.kind === "custom") return answer.answer && answer.answer.length > 0 ? answer.answer : "(no input)";
  return answer.answer ?? "(no input)";
};

const answerSegment = (answer: LegacyAnswer): string => {
  const parts = [`"${answer.question}"="${scalar(answer)}"`];
  if (answer.preview) parts.push(`selected preview: ${answer.preview}`);
  if (answer.notes) parts.push(`user notes: ${answer.notes}`);
  return `${parts.join(". ")}.`;
};

const toolResult = (text: string, details: LegacyResult): ToolResult => ({
  content: [{ type: "text", text }],
  details,
});

/** Builds the model-facing envelope. `unansweredOverride` is used by callers that already know the indexes. */
export function buildEnvelope(result: LegacyResult, params: LegacyParams, unansweredOverride?: readonly number[]): ToolResult {
  if (result.cancelled) {
    return toolResult(DECLINE_MESSAGE, {
      answers: result.answers,
      cancelled: true,
      ...(result.globalNote ? { globalNote: result.globalNote } : {}),
    });
  }

  const segments: string[] = [];
  const unanswered: number[] = [];
  for (let index = 0; index < params.questions.length; index += 1) {
    const answer = result.answers.find((entry) => entry.questionIndex === index);
    if (answer) segments.push(answerSegment(answer));
    else unanswered.push(index);
  }

  const hasNote = Boolean(result.globalNote);
  if (segments.length === 0 && !hasNote) return toolResult(DECLINE_MESSAGE, { answers: result.answers, cancelled: true });

  const missing = unansweredOverride ? [...unansweredOverride] : unanswered;
  if (missing.length > 0) {
    segments.push(`unanswered: ${missing.map((index) => `"${params.questions[index]?.question}"`).join(", ")}.`);
  }
  if (result.globalNote) segments.push(`global note: ${result.globalNote}.`);

  const details: LegacyResult = { ...result, ...(missing.length > 0 ? { unanswered: missing } : {}) };
  return toolResult(`${ENVELOPE_PREFIX} ${segments.join(" ")} ${ENVELOPE_SUFFIX}`, details);
}

export function errorResult(error: LegacyQuestionnaireError): ToolResult {
  return toolResult(ERROR_MESSAGES[error], { answers: [], cancelled: true, error });
}
