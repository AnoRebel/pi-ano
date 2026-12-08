import { expect, test } from "bun:test";
import { executeAsk, executeLegacy } from "../src/tools";
import type { LegacyParams } from "../src/legacy";
import type { FormResult } from "../src/types";

const ctx = { hasUI: true, mode: "tui", ui: {} } as any;
const noUi = { hasUI: false, mode: "print", ui: {} } as any;

const params: LegacyParams = {
  questions: [
    {
      question: "Scope?",
      header: "Scope",
      options: [
        { label: "App", description: "ui" },
        { label: "Core", description: "logic" },
      ],
    },
  ],
};

const presenterFor = (result: FormResult) => () => async () => result;

test("legacy execute returns the exact answered envelope", async () => {
  const result = await executeLegacy(params, ctx, {
    presenterFor: presenterFor({
      status: "submitted",
      answers: { "0": { values: ["App"], labels: ["App"] } },
      unanswered: [],
      skipped: [],
    }),
  });
  expect(result.details.cancelled).toBe(false);
  expect(result.content[0]?.text).toBe(
    'User has answered your questions: "Scope?"="App". You can now continue with the user\'s answers in mind.',
  );
});

test("legacy execute rejects without a UI", async () => {
  const result = await executeLegacy(params, noUi);
  expect(result.details).toEqual({ answers: [], cancelled: true, error: "no_ui" });
});

test("legacy execute validates before opening a dialog", async () => {
  const result = await executeLegacy(
    { questions: [{ ...params.questions[0], options: [{ label: "Only", description: "" }] }] },
    ctx,
  );
  expect(result.details.error).toBe("empty_options");
});

test("legacy custom answers and notes are preserved", async () => {
  const result = await executeLegacy(params, ctx, {
    presenterFor: presenterFor({
      status: "submitted",
      answers: { "0": { values: ["typed"], labels: ["typed"], customText: "typed", note: "careful" } },
      unanswered: [],
      skipped: [],
    }),
  });
  expect(result.content[0]?.text).toContain('"Scope?"="typed". user notes: careful.');
});

test("legacy cancel returns the canonical decline", async () => {
  const result = await executeLegacy(params, ctx, {
    presenterFor: presenterFor({ status: "cancelled", answers: {}, unanswered: ["0"], skipped: [] }),
  });
  expect(result.content[0]?.text).toBe("User declined to answer questions");
});

test("the rich tool validates input without a presenter", async () => {
  const result = await executeAsk({ questions: [] }, ctx);
  expect(result.details.status).toBe("invalid");
  expect(result.content[0]?.text).toContain("Error:");
});

test("the rich tool returns submitted answers", async () => {
  const result = await executeAsk(
    { questions: [{ id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }, { label: "Core" }] }] },
    ctx,
    {
      presenterFor: presenterFor({
        status: "submitted",
        answers: { scope: { values: ["Core"], labels: ["Core"] } },
        unanswered: [],
        skipped: [],
      }),
    },
  );
  expect(result.details.status).toBe("submitted");
  expect(result.details.answers.scope?.values).toEqual(["Core"]);
  expect(result.content[0]?.text).toContain('"submitted"');
});

test("the rich tool returns unavailable outside a TUI", async () => {
  const result = await executeAsk(
    { questions: [{ id: "a", prompt: "A?", type: "text" }] },
    noUi,
  );
  expect(result.details.status).toBe("unavailable");
});

test("a background answer is delivered once with followUp text", async () => {
  let release: (value: FormResult) => void = () => {};
  const sent: string[] = [];
  const result = await executeAsk(
    { background: true, questions: [{ id: "a", prompt: "A?", type: "text" }] },
    ctx,
    {
      presenterFor: () => () => new Promise<FormResult>((resolve) => { release = resolve; }),
      send: (text) => sent.push(text),
    },
  );
  expect(result.details.status).toBe("queued");
  release({ status: "submitted", answers: { a: { values: ["yes"], labels: ["yes"] } }, unanswered: [], skipped: [] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('"A?"="yes"');
});

test("the legacy details are shaped for the permission relay", async () => {
  const result = await executeLegacy(params, ctx, {
    presenterFor: presenterFor({
      status: "submitted",
      answers: { "0": { values: ["Core"], labels: ["Core"] } },
      unanswered: [],
      skipped: [],
    }),
  });
  expect(result.details.answers[0]).toMatchObject({
    questionIndex: 0,
    question: "Scope?",
    kind: "option",
    answer: "Core",
  });
});
