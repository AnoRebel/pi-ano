import { expect, test } from "bun:test";
import { createActivity, permissionBadge, renderActivity } from "../src/status";
import { visibleWidth } from "@earendil-works/pi-tui";

test("activity follows the stream and overlapping tools", () => {
  const activity = createActivity();
  expect(activity.snapshot()).toEqual({ state: "ready", tools: 0 });

  activity.onAgentStart();
  expect(activity.snapshot().state).toBe("working");

  activity.onThinking();
  expect(activity.snapshot().state).toBe("thinking");

  activity.onReply();
  activity.onToolStart("read");
  activity.onToolStart("bash");
  expect(activity.snapshot()).toEqual({ state: "running-tools", tools: 2 });
  activity.onToolEnd("read");
  expect(activity.snapshot().tools).toBe(1);
  activity.onToolEnd("bash");
  expect(activity.snapshot()).toEqual({ state: "replying", tools: 0 });
});

test("cancel and settle stop the indicator", () => {
  const activity = createActivity();
  activity.onAgentStart();
  activity.onThinking();
  activity.onCancel();
  expect(activity.snapshot().state).toBe("ready");
  activity.onToolStart("bash");
  activity.onAgentStart();
  activity.onSettled();
  expect(activity.snapshot()).toEqual({ state: "ready", tools: 0 });
});

test("the activity line fits the width", () => {
  const activity = createActivity();
  activity.onToolStart("bash");
  activity.onToolStart("read");
  const line = renderActivity(activity.snapshot(), 24);
  expect(visibleWidth(line)).toBeLessThanOrEqual(24);
  expect(line).toContain("2 tools");
});

test("the permission badge reads the policy without changing it", () => {
  expect(permissionBadge("Strict")).toBe("guard: Strict");
  expect(permissionBadge("Ask risky")).toBe("guard: Ask risky");
  expect(permissionBadge("Allow all (session)")).toBe("guard: Allow all");
  expect(permissionBadge(undefined)).toBe("");
  expect(permissionBadge("something else")).toBe("guard: Unknown");
});

test("a streamed tool call names the tool, then tools running win", () => {
  const activity = createActivity();
  activity.onAgentStart();
  activity.onToolCall("codemode");
  expect(renderActivity(activity.snapshot(), 80)).toBe("Calling codemode");
  activity.onToolCall();
  expect(renderActivity(activity.snapshot(), 80)).toBe("Calling codemode");
  activity.onToolStart("1");
  expect(renderActivity(activity.snapshot(), 80)).toBe("Running tools · 1 tool");
  activity.onToolEnd("1");
  activity.onThinking();
  expect(renderActivity(activity.snapshot(), 80)).toBe("Thinking");
  activity.onToolCall();
  expect(renderActivity(activity.snapshot(), 80)).toBe("Calling a tool");
});
