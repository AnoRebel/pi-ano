import { expect, test } from "bun:test";
import { editRules, formatLog, rulesDialog, ruleWarnings, type RulesUi } from "../src/commands";
import { DEFAULT_GATE_CONFIG, parseGateConfig } from "../src/config";
import type { Rule } from "../src/gate";

const rule = (kind: Rule["kind"], match: Rule["match"], pattern: string): Rule => ({ kind, match, pattern });

test("rules are added and removed by text, invalid patterns are refused", () => {
  const added = editRules([], "add deny command rm -rf *");
  expect(added).toMatchObject({ rules: [rule("deny", "command", "rm -rf *")] });
  const removed = editRules([rule("allow", "path", "src/**"), rule("deny", "command", "x")], "remove 1");
  expect(removed).toMatchObject({ rules: [rule("deny", "command", "x")] });
  expect(editRules([], "remove 3")).toEqual({ error: "no rule 3" });
  expect(editRules([], "add allow path a[")).toMatchObject({ error: expect.stringContaining("bracket") });
  expect(editRules([], "add maybe command x")).toBeUndefined();
});

test("allow rules that can't match or match everything come with a warning", () => {
  expect(ruleWarnings(rule("allow", "command", "git status && x")).join()).toContain("never match");
  expect(ruleWarnings(rule("allow", "command", "*")).join()).toContain("every plain command");
  expect(ruleWarnings(rule("deny", "command", "*"))).toEqual([]);
  expect(ruleWarnings(rule("allow", "command", "git status"))).toEqual([]);
});

function scripted(answers: (string | boolean | undefined)[]): RulesUi & { notices: string[] } {
  const notices: string[] = [];
  const next = () => answers.shift();
  return {
    notices,
    select: async () => next() as string | undefined,
    input: async () => next() as string | undefined,
    confirm: async () => next() === true,
    notify: (message) => notices.push(message),
  };
}

test("the rules dialog adds, flips and deletes, and saves only on Save", async () => {
  const config = { ...DEFAULT_GATE_CONFIG, rules: [rule("allow", "command", "git status")] };
  const ui = scripted(["Add rule…", "deny", "command", "git push *", "1. allow command git status", "Make it deny", "2. deny command git push *", "Delete", "Save"]);
  expect(await rulesDialog(ui, config)).toEqual([rule("deny", "command", "git status")]);
  expect(await rulesDialog(scripted(["Add rule…", "deny", "command", "x", undefined]), config)).toBeUndefined();
  // a warned rule is only added after confirmation
  expect(await rulesDialog(scripted(["Add rule…", "allow", "command", "*", false, "Close"]), config)).toBeUndefined();
});

test("the decision log is newest first and escaped", () => {
  const lines = formatLog([
    { at: 0, tool: "bash", target: "ls", action: "allow", reason: "routine (ask-risk)" },
    { at: 1000, tool: "bash", target: "rm -rf ~ ‮#txt", action: "deny", reason: "built-in block" },
  ]);
  expect(lines[0]).toContain("deny");
  expect(lines[0]).toContain("\\u202e");
  expect(lines[0]).not.toContain("‮");
  expect(lines[1]).toContain("routine");
});

test("old configs keep loading; inert or per-session settings only warn", () => {
  const warnings: string[] = [];
  const config = parseGateConfig(
    { enabled: true, mode: "session-allow", rules: [{ kind: "allow", match: "command", pattern: "npm test && npm run lint" }] },
    (message) => warnings.push(message),
  );
  expect(config.mode).toBe("ask-risk");
  expect(config.rules).toHaveLength(1);
  expect(warnings.join("\n")).toContain("session-allow");
  expect(warnings.join("\n")).toContain("never matches");
});
