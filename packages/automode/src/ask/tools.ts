import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { questionSubject, type AskRuntime } from "./background.js";
import { createPresenter } from "./presenter.js";
import { presenterForContext } from "./dialog-presenter.js";
import {
  errorResult,
  legacySchema,
  buildEnvelope,
  validateLegacy,
  type LegacyAnswer,
  type LegacyParams,
  type LegacyResult,
  type ToolResult,
} from "./legacy.js";
import { emptyOutput, runAsk, validateAskInput, type AskInput, type AskOutput, type Presenter } from "./tool.js";
import type { AskQuestion, FormResult } from "./types.js";

export interface AskToolDeps {
  presenterFor?: (ctx: ExtensionContext) => Presenter | undefined;
  signal?: AbortSignal;
  /** Journal, queue and delivery. Without it every call blocks and nothing is journalled. */
  runtime?: AskRuntime;
  /** Announces a question that starts waiting. */
  notify?: (subject: string) => void;
  /** Register `ask_user_question` too. Off by default: it costs context on every request. */
  legacyTool?: boolean;
  toolCallId?: string;
}

function toLegacyAnswers(questions: LegacyParams["questions"], result: FormResult): LegacyAnswer[] {
  const answers: LegacyAnswer[] = [];
  questions.forEach((question, index) => {
    const answer = result.answers[String(index)];
    if (!answer) return;
    const optionLabels = new Set(question.options.map((option) => option.label));
    const fromOptions = answer.values.filter((value) => optionLabels.has(value));
    const note = answer.note ? { notes: answer.note } : {};

    // `t` may have switched a single question to multi-select in the form.
    if (question.multiSelect || fromOptions.length > 1) {
      answers.push({
        questionIndex: index,
        question: question.question,
        kind: "multi",
        answer: answer.customText ?? null,
        selected: fromOptions,
        ...note,
      });
      return;
    }
    if (answer.customText && fromOptions.length === 0) {
      answers.push({ questionIndex: index, question: question.question, kind: "custom", answer: answer.customText, ...note });
      return;
    }
    const label = fromOptions[0] ?? answer.customText ?? "";
    const preview = question.options.find((option) => option.label === label)?.preview;
    answers.push({
      questionIndex: index,
      question: question.question,
      kind: "option",
      answer: label,
      ...(preview ? { preview } : {}),
      ...note,
    });
  });
  return answers;
}

function presenterFor(ctx: ExtensionContext, deps: AskToolDeps): Presenter | undefined {
  if (deps.presenterFor) return deps.presenterFor(ctx);
  return presenterForContext(ctx, createPresenter);
}

/** Legacy `ask_user_question`: same schema, validation, envelope and error codes as the current tool. */
export async function executeLegacy(params: LegacyParams, ctx: ExtensionContext, deps: AskToolDeps = {}): Promise<ToolResult> {
  if (!ctx.hasUI) return errorResult("no_ui");
  const validation = validateLegacy(params);
  if (!validation.ok) return errorResult(validation.error);

  const presenter = presenterFor(ctx, deps);
  if (!presenter) return errorResult("no_custom_ui");

  const questions: AskQuestion[] = params.questions.map((question, index) => ({
    id: String(index),
    prompt: question.question,
    type: question.multiSelect ? "multi" : "single",
    options: question.options.map((option) => ({ label: option.label, description: option.description, preview: option.preview })),
  }));

  deps.notify?.(questionSubject(questions));
  const present = () => presenter(questions, { signal: deps.signal ?? new AbortController().signal });
  const result = await (deps.runtime ? deps.runtime.foreground(ctx, undefined, present) : present());
  const legacy: LegacyResult = { answers: toLegacyAnswers(params.questions, result), cancelled: result.status !== "submitted" };
  const unanswered = result.unanswered.map(Number).filter((index) => Number.isSafeInteger(index));
  return buildEnvelope(legacy, params, result.status === "submitted" ? unanswered : undefined);
}

/** Rules that ride in the result, so they cost context only when they happen. */
const RESULT_NOTES: Partial<Record<AskOutput["status"], string>> = {
  queued: "Not an answer: it arrives later as a message naming this requestId. Keep working; do not re-ask.",
  deferred: "The user will answer later; it arrives as a message naming this requestId. Do not re-ask.",
  expired: "Nobody answered in time. Fallbacks are your own assumption, never approval; keep risky actions blocked.",
  cancelled: "Cancelled is not approval.",
};

function respond(output: AskOutput): { content: { type: "text"; text: string }[]; details: AskOutput } {
  const note = RESULT_NOTES[output.status];
  const text =
    output.status === "invalid" && output.comment ? `Error: ${output.comment}` : `${JSON.stringify(output)}${note ? `\n${note}` : ""}`;
  return { content: [{ type: "text", text }], details: output };
}

/** `ask_user`: background, timeout/fallback and statuses on top of the same form. */
export async function executeAsk(input: AskInput, ctx: ExtensionContext, deps: AskToolDeps = {}): Promise<{ content: { type: "text"; text: string }[]; details: AskOutput }> {
  const validation = validateAskInput(input);
  if (!validation.ok) return respond({ ...emptyOutput("invalid"), comment: validation.message });
  const presenter = presenterFor(ctx, deps);
  if (!presenter) return respond(emptyOutput("unavailable"));
  const { runtime } = deps;
  if (!runtime) return respond(await runAsk(input, { presenter, ...(deps.signal ? { signal: deps.signal } : {}) }));

  const form = { questions: validation.questions, ...(input.title ? { title: input.title } : {}) };
  const toolCallId = deps.toolCallId;
  if (input.background) {
    // Journalled first: the receipt promises an answer that survives a restart.
    const requestId = runtime.journal.recordForm({ mode: "background", form, ...(toolCallId ? { toolCallId } : {}) });
    return respond({ ...emptyOutput("queued"), requestId, pending: runtime.enqueue(ctx, requestId) });
  }

  // Journalled before any waiting, so a form that never returns can be recovered.
  const requestId = runtime.journal.recordForm({ mode: "foreground", form, ...(toolCallId ? { toolCallId } : {}) });
  deps.notify?.(questionSubject(validation.questions));
  return respond(
    await runtime.foreground(ctx, requestId, async () => {
      const output = await runAsk(input, {
        presenter,
        ...(deps.signal ? { signal: deps.signal } : {}),
        present: { onChange: runtime.journal.draftRecorder(requestId), allowDefer: true },
      });
      if (output.status === "deferred") {
        // "Answer later": the form keeps its place in the queue and its draft.
        runtime.journal.recordDefer(requestId);
        runtime.putAway();
        return { ...emptyOutput("deferred"), requestId };
      }
      const outcome = runtime.journal.recordOutcome(requestId, output, "tool");
      // The tool result follows this return; until it lands it must not be sent as a message too.
      runtime.returning.add(requestId);
      return outcome.result;
    }),
  );
}

export const askUserSchema = Type.Object({
  title: Type.Optional(Type.String()),
  background: Type.Optional(Type.Boolean()),
  timeoutSeconds: Type.Optional(Type.Number()),
  questions: Type.Array(
    Type.Object({
      id: Type.String(),
      label: Type.Optional(Type.String()),
      prompt: Type.String(),
      // A plain enum serialises far shorter than a union of literals.
      type: Type.Unsafe<"single" | "multi" | "text">({ type: "string", enum: ["single", "multi", "text"] }),
      options: Type.Optional(Type.Array(Type.Object({ label: Type.String(), description: Type.Optional(Type.String()) }))),
      fallback: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
    }),
  ),
});

// Field rules live here and in the results (RESULT_NOTES), never as per-field schema prose.
export const ASK_USER_DESCRIPTION =
  "Ask the user questions (single, multi or text; one decision each). background:true returns at once; the answer comes later. timeoutSeconds applies each fallback label.";
export const ASK_USER_SNIPPET = "Ask the user structured questions";

export function registerAskTools(pi: ExtensionAPI, deps: AskToolDeps = {}): void {
  if (deps.legacyTool) pi.registerTool({
    name: "ask_user_question",
    label: "Ask User Question",
    description: "Ask the human one to four questions with options, custom answers and notes. Waits for the answer.",
    parameters: legacySchema,
    execute: async (_toolCallId: string, params: LegacyParams, signal: AbortSignal, _onUpdate: unknown, ctx: ExtensionContext) =>
      executeLegacy(params, ctx, { ...deps, signal }),
  } as never);

  pi.registerTool({
    name: "ask_user",
    label: "Ask User",
    description: ASK_USER_DESCRIPTION,
    promptSnippet: ASK_USER_SNIPPET,
    parameters: askUserSchema,
    execute: async (toolCallId: string, params: AskInput, signal: AbortSignal, _onUpdate: unknown, ctx: ExtensionContext) =>
      executeAsk(params, ctx, { ...deps, signal, toolCallId }),
  } as never);
}
