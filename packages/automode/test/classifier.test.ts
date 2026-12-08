import { expect, test } from "bun:test";
import { classifyCall } from "../src/classifier";
import type { ClassifierVerdict } from "../src/classifier";

const call = { tool: "bash", command: "npm test", path: undefined, contents: "SECRET", args: { token: "x" } } as any;

const verdict = (label: ClassifierVerdict["label"], confidence: number) => async () => ({ label, confidence });

test("safe at or above the threshold allows", async () => {
  expect(await classifyCall(call, { threshold: 0.65, classify: verdict("safe", 0.65) })).toEqual({
    action: "allow",
    reason: "classifier: safe 0.65",
  });
});

test("safe below the threshold asks", async () => {
  const decision = await classifyCall(call, { threshold: 0.8, classify: verdict("safe", 0.79) });
  expect(decision.action).toBe("ask");
});

test("unsafe and uncertain always ask", async () => {
  expect((await classifyCall(call, { classify: verdict("unsafe", 0.99) })).action).toBe("ask");
  expect((await classifyCall(call, { classify: verdict("uncertain", 0.99) })).action).toBe("ask");
});

test("a classifier failure asks instead of allowing", async () => {
  const decision = await classifyCall(call, {
    classify: async () => {
      throw new Error("model down");
    },
  });
  expect(decision.action).toBe("ask");
  expect(decision.reason).toContain("classifier error");
});

test("no classifier configured asks", async () => {
  expect((await classifyCall(call, {})).action).toBe("ask");
});

test("the classifier receives metadata only", async () => {
  let seen: unknown;
  await classifyCall(call, {
    classify: async (input) => {
      seen = input;
      return { label: "safe", confidence: 1 };
    },
  });
  expect(seen).toEqual({ tool: "bash", command: "npm test" });
});

test("an invalid confidence is treated as a failure to ask", async () => {
  const decision = await classifyCall(call, { classify: verdict("safe", Number.NaN) });
  expect(decision.action).toBe("ask");
});
