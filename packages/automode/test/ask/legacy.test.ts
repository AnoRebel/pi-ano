import { expect, test } from "bun:test";
import { Value } from "typebox/value";
import {
  DECLINE_MESSAGE,
  ERROR_MESSAGES,
  buildEnvelope,
  errorResult,
  legacySchema,
  validateLegacy,
  type LegacyParams,
  type LegacyResult,
} from "../../src/ask/legacy";

const params: LegacyParams = {
  questions: [
    { question: "Scope?", header: "Scope", options: [{ label: "App", description: "ui" }, { label: "Core", description: "logic" }] },
    { question: "Checks?", header: "Checks", multiSelect: true, options: [{ label: "Unit", description: "unit" }, { label: "Render", description: "render" }] },
  ],
};

test("the schema enforces the documented header and label limits", () => {
  expect(Value.Check(legacySchema, params)).toBe(true);
  expect(Value.Check(legacySchema, { questions: [{ ...params.questions[0], header: "x".repeat(17) }] })).toBe(false);
  expect(
    Value.Check(legacySchema, {
      questions: [{ ...params.questions[0], options: [{ label: "x".repeat(61) }, { label: "b" }] }],
    }),
  ).toBe(false);
  expect(Value.Check(legacySchema, { questions: [] })).toBe(false);
  expect(Value.Check(legacySchema, { questions: [params.questions[0], params.questions[0], params.questions[0], params.questions[0], params.questions[0]] })).toBe(false);
});

test("validation rejects each documented condition with the exact message", () => {
  const cases: [unknown, string, string][] = [
    [{ questions: [] }, "no_questions", ERROR_MESSAGES.no_questions],
    [{ questions: [params.questions[0], params.questions[0]] }, "duplicate_question", ERROR_MESSAGES.duplicate_question],
    [{ questions: [{ ...params.questions[0], options: [{ label: "Only" }] }] }, "empty_options", ERROR_MESSAGES.empty_options],
    [{ questions: [{ ...params.questions[0], options: [{ label: "Next" }, { label: "B" }] }] }, "reserved_label", ERROR_MESSAGES.reserved_label],
    [
      { questions: [{ ...params.questions[0], options: [{ label: "A" }, { label: "A" }] }] },
      "duplicate_option_label",
      ERROR_MESSAGES.duplicate_option_label,
    ],
  ];
  for (const [input, error, message] of cases) {
    const result = validateLegacy(input as LegacyParams);
    expect(result).toEqual({ ok: false, error, message });
  }
});

test("reserved_label wins over duplicate_option_label", () => {
  const result = validateLegacy({
    questions: [{ ...params.questions[0], options: [{ label: "Other" }, { label: "Other" }] }],
  });
  expect(result.ok).toBe(false);
  expect(result.ok === false ? result.error : "").toBe("reserved_label");
});

test("valid input passes", () => {
  expect(validateLegacy(params)).toEqual({ ok: true });
});

test("a rejected call is cancelled with the error code and no answers", () => {
  const result = errorResult("no_ui");
  expect(result.details).toEqual({ answers: [], cancelled: true, error: "no_ui" });
  expect(result.content[0]?.text).toBe(ERROR_MESSAGES.no_ui);
});

test("the envelope for a full answer is byte-exact", () => {
  const results: LegacyResult = {
    cancelled: false,
    answers: [
      { questionIndex: 0, question: "Scope?", kind: "option", answer: "App" },
      { questionIndex: 1, question: "Checks?", kind: "multi", answer: null, selected: ["Unit", "Render"] },
    ],
  };
  const response = buildEnvelope(results, params, []);
  expect(response.content[0]?.text).toBe(
    'User has answered your questions: "Scope?"="App". "Checks?"="Unit, Render". You can now continue with the user\'s answers in mind.',
  );
  expect(response.details.cancelled).toBe(false);
});

test("preview, notes, custom text and the unanswered segment are included", () => {
  const withPreview: LegacyParams = {
    questions: [
      { question: "Pick", header: "Pick", options: [{ label: "A", preview: "**bold**" }, { label: "B" }] },
      { question: "Free", header: "Free", options: [{ label: "A" }, { label: "B" }] },
      { question: "Left", header: "Left", options: [{ label: "A" }, { label: "B" }] },
    ],
  };
  const result: LegacyResult = {
    cancelled: false,
    globalNote: "ship it",
    answers: [
      { questionIndex: 0, question: "Pick", kind: "option", answer: "A", preview: "**bold**", notes: "looks right" },
      { questionIndex: 1, question: "Free", kind: "custom", answer: "typed" },
    ],
  };
  const response = buildEnvelope(result, withPreview, [2]);
  expect(response.content[0]?.text).toBe(
    'User has answered your questions: "Pick"="A". selected preview: **bold**. user notes: looks right. "Free"="typed". unanswered: "Left". global note: ship it. You can now continue with the user\'s answers in mind.',
  );
  expect(response.details.unanswered).toEqual([2]);
});

test("no answers and no note collapse to the canonical decline", () => {
  const response = buildEnvelope({ cancelled: false, answers: [] }, params, []);
  expect(response.content[0]?.text).toBe(DECLINE_MESSAGE);
  expect(response.details).toEqual({ answers: [], cancelled: true });
});

test("a cancelled result keeps its note in details but declines in text", () => {
  const response = buildEnvelope({ cancelled: true, answers: [], globalNote: "later" }, params, []);
  expect(response.content[0]?.text).toBe(DECLINE_MESSAGE);
  expect(response.details.globalNote).toBe("later");
});
