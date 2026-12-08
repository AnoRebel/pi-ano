import { expect, test } from "bun:test";
import { createForm } from "../src/core";
import type { AskQuestion } from "../src/types";

const single: AskQuestion = { id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }, { label: "Core" }] };
const multi: AskQuestion = { id: "checks", prompt: "Checks?", type: "multi", options: [{ label: "Unit" }, { label: "Render" }] };
const text: AskQuestion = { id: "note", prompt: "Anything else?", type: "text" };

test("answers a single question with an option label", () => {
  const form = createForm([single]);
  form.choose("scope", ["App"]);
  expect(form.submit()).toEqual({
    status: "submitted",
    answers: { scope: { values: ["App"], labels: ["App"] } },
    unanswered: [],
    skipped: [],
  });
});

test("multi answers keep selected order and optional custom text", () => {
  const form = createForm([multi]);
  form.choose("checks", ["Render", "Unit"], "also fuzz");
  const result = form.submit();
  expect(result.answers.checks).toEqual({ values: ["Render", "Unit"], labels: ["Render", "Unit"], customText: "also fuzz" });
});

test("text answers and notes are returned separately", () => {
  const form = createForm([text]);
  form.setCustom("note", "  keep it small  ");
  form.setNote("note", "guidance only");
  const result = form.submit();
  expect(result.answers.note).toEqual({ values: ["keep it small"], labels: ["keep it small"], customText: "keep it small", note: "guidance only" });
});

test("skips are listed and never counted as answers", () => {
  const form = createForm([single, text]);
  form.choose("scope", ["Core"]);
  form.skip("note");
  const result = form.submit();
  expect(result.answers).toEqual({ scope: { values: ["Core"], labels: ["Core"] } });
  expect(result.unanswered).toEqual(["note"]);
  expect(result.skipped).toEqual(["note"]);
});

test("partial submit keeps unanswered ids in question order", () => {
  const form = createForm([single, multi, text]);
  form.choose("checks", ["Unit"]);
  const result = form.submit();
  expect(result.unanswered).toEqual(["scope", "note"]);
});

test("cancel carries a comment and no answers", () => {
  const form = createForm([single]);
  form.choose("scope", ["App"]);
  expect(form.cancel("decide later")).toEqual({ status: "cancelled", answers: {}, unanswered: ["scope"], skipped: [], comment: "decide later" });
});

test("rejects duplicate question ids and option-less choice questions", () => {
  expect(() => createForm([single, { ...single, prompt: "Again?" }])).toThrow(/duplicate/i);
  expect(() => createForm([{ id: "x", prompt: "Pick", type: "single", options: [] }])).toThrow(/option/i);
});

test("rejects an option that is not on the question", () => {
  const form = createForm([single]);
  expect(() => form.choose("scope", ["Missing"])).toThrow(/option/i);
});

test("submitting twice is refused", () => {
  const form = createForm([single]);
  form.choose("scope", ["App"]);
  form.submit();
  expect(() => form.submit()).toThrow(/submitted/i);
});
