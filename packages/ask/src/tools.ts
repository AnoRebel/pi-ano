import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createPresenter } from "./presenter.js";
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
import { runAsk, type AskDeps, type AskInput, type AskOutput, type Presenter } from "./tool.js";
import type { AskQuestion, FormResult } from "./types.js";

export interface AskToolDeps {
  presenterFor?: (ctx: ExtensionContext) => Presenter | undefined;
  signal?: AbortSignal;
  send?: (text: string) => void;
  /** Another extension already owns ask_user_question (legacy permissions relay). */
  skipLegacy?: boolean;
}

function toLegacyAnswers(questions: LegacyParams["questions"], result: FormResult): LegacyAnswer[] {
  const answers: LegacyAnswer[] = [];
  questions.forEach((question, index) => {
    const answer = result.answers[String(index)];
    if (!answer) return;
    const optionLabels = new Set(question.options.map((option) => option.label));
    const fromOptions = answer.values.filter((value) => optionLabels.has(value));
    const note = answer.note ? { notes: answer.note } : {};

    if (question.multiSelect) {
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
  if (ctx.mode === "tui" && ctx.hasUI) return createPresenter(ctx.ui);
  return undefined;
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

  const result = await presenter(questions, { signal: deps.signal ?? new AbortController().signal });
  const legacy: LegacyResult = { answers: toLegacyAnswers(params.questions, result), cancelled: result.status === "cancelled" };
  const unanswered = result.unanswered.map(Number).filter((index) => Number.isSafeInteger(index));
  return buildEnvelope(legacy, params, result.status === "cancelled" ? undefined : unanswered);
}

/** New `ask_user`: background, timeout/fallback and statuses on top of the same form. */
export async function executeAsk(input: AskInput, ctx: ExtensionContext, deps: AskToolDeps = {}): Promise<{ content: { type: "text"; text: string }[]; details: AskOutput }> {
  const presenter = presenterFor(ctx, deps);
  const askDeps: AskDeps = {
    ...(presenter ? { presenter } : {}),
    ...(deps.signal ? { signal: deps.signal } : {}),
    ...(deps.send ? { send: deps.send } : {}),
  };
  const output = await runAsk(input, askDeps);
  const text = output.status === "invalid" && output.comment ? `Error: ${output.comment}` : JSON.stringify(output);
  return { content: [{ type: "text", text }], details: output };
}

export const askUserSchema = Type.Object({
  title: Type.Optional(Type.String()),
  background: Type.Optional(Type.Boolean()),
  timeoutSeconds: Type.Optional(Type.Number()),
  questions: Type.Array(
    Type.Object({
      id: Type.String(),
      label: Type.Optional(Type.String()),
      header: Type.Optional(Type.String()),
      prompt: Type.String(),
      type: Type.Union([Type.Literal("single"), Type.Literal("multi"), Type.Literal("text")]),
      options: Type.Optional(
        Type.Array(
          Type.Object({
            label: Type.String(),
            description: Type.Optional(Type.String()),
            preview: Type.Optional(Type.String()),
          }),
        ),
      ),
      fallback: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
    }),
  ),
});

export function registerAskTools(pi: ExtensionAPI, deps: AskToolDeps = {}): void {
  if (!deps.skipLegacy) pi.registerTool({
    name: "ask_user_question",
    description: "Ask the human one to four questions with options, custom answers and notes. Waits for the answer.",
    parameters: legacySchema,
    execute: async (_toolCallId: string, params: LegacyParams, signal: AbortSignal, _onUpdate: unknown, ctx: ExtensionContext) =>
      executeLegacy(params, ctx, { ...deps, signal }),
  } as never);

  pi.registerTool({
    name: "ask_user",
    description:
      "Ask the human structured questions. Supports background questions, timeouts with a fallback, custom answers and notes.",
    parameters: askUserSchema,
    execute: async (_toolCallId: string, params: AskInput, signal: AbortSignal, _onUpdate: unknown, ctx: ExtensionContext) =>
      executeAsk(params, ctx, {
        ...deps,
        signal,
        send: deps.send ?? ((text) => pi.sendUserMessage(text, { deliverAs: "followUp" })),
      }),
  } as never);
}
