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

test("calls that look like they carry secrets never leave the machine", async () => {
  let asked = 0;
  const classify = async () => {
    asked++;
    return { label: "safe" as const, confidence: 1 };
  };
  for (const command of ["cat .env", "curl -H 'Authorization: x' y", "export GITHUB_TOKEN=ghp_abc", "ls ~/.ssh", "echo sk-abcdef", "ls‮", "x".repeat(9000)]) {
    expect((await classifyCall({ tool: "bash", command }, { classify })).reason).toContain("kept local");
  }
  expect((await classifyCall({ tool: "read", path: "config/secrets.yml" }, { classify })).action).toBe("ask");
  expect(asked).toBe(0);
});

test("malformed distributions are rejected, not clamped", async () => {
  const answer = (value: unknown) => async () => value as any;
  for (const value of [
    { label: "safe", confidence: 0.9, probabilities: { safe: 0.9, unsafe: 0.2, uncertain: 0 } },
    { label: "safe", confidence: 0.9, probabilities: { safe: 0.3, unsafe: 0.7, uncertain: 0 } },
    { label: "safe", confidence: 0.9, probabilities: { safe: 1 } },
    { label: "safe", confidence: 0.9, probabilities: { safe: 1, unsafe: 0, uncertain: 0, extra: 0 } },
    { label: "safe", confidence: 0.9, probabilities: { safe: 1.2, unsafe: -0.2, uncertain: 0 } },
    { label: "SAFE", confidence: 0.9 },
    { label: "safe", confidence: "0.9" },
    null,
    "safe",
  ]) {
    expect({ value, action: (await classifyCall(call, { classify: answer(value) })).action }).toEqual({ value, action: "ask" });
  }
  const good = { label: "safe", confidence: 0.9, probabilities: { safe: 0.9, unsafe: 0.05, uncertain: 0.05 } };
  expect((await classifyCall(call, { classify: answer(good) })).action).toBe("allow");
  // a safe label with a low safe probability is not enough
  const lukewarm = { label: "safe", confidence: 0.9, probabilities: { safe: 0.5, unsafe: 0.25, uncertain: 0.25 } };
  expect((await classifyCall(call, { classify: answer(lukewarm), threshold: 0.65 })).action).toBe("ask");
});

test("the budget caps requests and the breaker stops asking a failing model", async () => {
  const { createReviewBudget } = await import("../src/classifier");
  const budget = createReviewBudget(2, 3);
  let calls = 0;
  const classify = async () => {
    calls++;
    return { label: "safe" as const, confidence: 1 };
  };
  for (let i = 0; i < 4; i++) await classifyCall(call, { classify, budget });
  expect(calls).toBe(2);

  const breaker = createReviewBudget(100, 3);
  let failures = 0;
  const failing = async () => {
    failures++;
    throw new Error("503");
  };
  for (let i = 0; i < 5; i++) expect((await classifyCall(call, { classify: failing, budget: breaker })).action).toBe("ask");
  expect(failures).toBe(3);
});

test("the classifier gets the gate's evidence, never contents", async () => {
  const { decide } = await import("../src/host");
  const { DEFAULT_GATE_CONFIG } = await import("../src/config");
  let seen: any;
  await decide({ tool: "bash", command: "npm run build && make -j4" }, { tool: "bash", input: { command: "npm run build && make -j4" }, cwd: "/work/project" }, {
    config: { ...DEFAULT_GATE_CONFIG, enabled: true },
    cwd: "/work/project",
    agentDir: "/home/user/.pi/agent",
    interactive: false,
    classify: async (input) => {
      seen = input;
      return { label: "uncertain", confidence: 1 };
    },
  });
  expect(seen.evidence).toMatchObject({ programs: ["npm", "make"], composed: true, workspace: "/work/project" });
  expect(JSON.stringify(seen)).not.toContain("content");
});
