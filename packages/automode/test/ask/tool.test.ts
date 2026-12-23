import { expect, test } from "bun:test";
import { formatAskText, runAsk, validateAskInput } from "../../src/ask/tool";
import type { FormResult } from "../../src/ask/types";

const input = {
  questions: [
    { id: "scope", prompt: "Scope?", type: "single" as const, options: [{ label: "App" }, { label: "Core" }] },
    { id: "extra", prompt: "Anything?", type: "text" as const },
  ],
};

const submitted: FormResult = {
  status: "submitted",
  answers: { scope: { values: ["App"], labels: ["App"] } },
  unanswered: ["extra"],
  skipped: [],
};

test("validation rejects unusable questionnaires", () => {
  expect(validateAskInput({ questions: [] }).ok).toBe(false);
  expect(validateAskInput({ questions: [input.questions[0], { ...input.questions[0] }] }).ok).toBe(false);
  expect(validateAskInput({ questions: [{ id: "x", prompt: "Pick", type: "single" }] }).ok).toBe(false);
  expect(validateAskInput({ questions: [input.questions[1]], timeoutSeconds: -1 }).ok).toBe(false);
  expect(validateAskInput(input).ok).toBe(true);
});

test("invalid input returns the invalid status without a dialog", async () => {
  let presented = false;
  const result = await runAsk(
    { questions: [] },
    { presenter: async () => { presented = true; return submitted; } },
  );
  expect(result.status).toBe("invalid");
  expect(presented).toBe(false);
});

test("submitted answers come back keyed by question id", async () => {
  const result = await runAsk(input, { presenter: async () => submitted });
  expect(result.status).toBe("submitted");
  expect(result.answers.scope).toEqual({ values: ["App"], labels: ["App"] });
  expect(result.unanswered).toEqual(["extra"]);
});

test("without a presenter the status is unavailable", async () => {
  const result = await runAsk(input, {});
  expect(result.status).toBe("unavailable");
});

test("cancel returns the comment and no answers", async () => {
  const result = await runAsk(input, {
    presenter: async () => ({ status: "cancelled", answers: {}, unanswered: ["scope", "extra"], skipped: [], comment: "later" }),
  });
  expect(result.status).toBe("cancelled");
  expect(result.comment).toBe("later");
  expect(result.answers).toEqual({});
});

test("a timeout applies the fallback, reports expired and closes the form", async () => {
  let signal: AbortSignal | undefined;
  const result = await runAsk(
    {
      timeoutSeconds: 0.02,
      questions: [
        { id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }, { label: "Core" }], fallback: "Core" },
      ],
    },
    {
      presenter: (_questions, options) => {
        signal = options.signal;
        return new Promise<FormResult>(() => {});
      },
    },
  );
  expect(signal?.aborted).toBe(true);
  expect(result.status).toBe("expired");
  expect(result.expired).toEqual(["scope"]);
  expect(result.answers.scope).toEqual({ values: ["Core"], labels: ["Core"] });
});

test("the delivered text lists every answered question", () => {
  const text = formatAskText(input.questions, submitted);
  expect(text).toContain('"Scope?"="App"');
  expect(text).toContain("continue with the user's answers");
});

test("an aborted turn closes the form and reports cancelled", async () => {
  const turn = new AbortController();
  const pending = runAsk(
    { questions: [{ id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }], fallback: "App" }] },
    {
      signal: turn.signal,
      presenter: (_questions, options) =>
        new Promise<FormResult>((resolve) => {
          options.signal.addEventListener("abort", () =>
            resolve({ status: "cancelled", answers: {}, unanswered: ["scope"], skipped: [] }),
          );
        }),
    },
  );
  turn.abort();
  const result = await pending;
  expect(result.status).toBe("cancelled");
  expect(result.answers).toEqual({});
});

test("any key in the form stops the countdown for good", async () => {
  let release: (value: FormResult) => void = () => {};
  const pending = runAsk(
    { timeoutSeconds: 0.02, questions: [{ id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }], fallback: "App" }] },
    {
      presenter: (_questions, options) =>
        new Promise<FormResult>((resolve) => {
          release = resolve;
          options.onInteract?.();
        }),
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  release(submitted);
  const result = await pending;
  expect(result.status).toBe("submitted");
});

test("a deferred form is reported as deferred", async () => {
  const result = await runAsk(input, {
    presenter: async () => ({ status: "deferred", answers: {}, unanswered: ["scope", "extra"], skipped: [] }),
  });
  expect(result.status).toBe("deferred");
});

