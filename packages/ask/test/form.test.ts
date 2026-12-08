import { expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createQuestionForm } from "../src/form";
import type { AskQuestion, FormResult } from "../src/types";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as any;

function fixture(questions: AskQuestion[], rows = 24) {
  const results: FormResult[] = [];
  const rendered: string[][] = [];
  const tui = { terminal: { rows, columns: 80 }, requestRender() {} } as any;
  const form = createQuestionForm({
    questions,
    theme,
    tui,
    done: (result) => results.push(result),
    invalidate: () => {},
    deadline: Date.now() + 30_000,
  });
  const render = (width = 80) => {
    const lines = form.render(width);
    rendered.push(lines);
    return lines;
  };
  return { form, results, render, rendered };
}

const single: AskQuestion = { id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }, { label: "Core" }] };
const multi: AskQuestion = { id: "checks", prompt: "Checks?", type: "multi", options: [{ label: "Unit" }, { label: "Render" }] };
const text: AskQuestion = { id: "note", prompt: "Anything?", type: "text" };

test("renders within the width and shows progress and the time left", () => {
  const { form, render } = fixture([{ ...single, prompt: "A very long question ".repeat(8) }]);
  const lines = render(60);
  for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(60);
  const text = lines.join("\n");
  expect(text).toContain("1/1");
  expect(text).toMatch(/\d+s/);
});

test("selecting a single option with Enter submits it", () => {
  const { form, results, render } = fixture([single]);
  render();
  form.handleInput("\x1b[B");
  form.handleInput("\r");
  expect(results).toHaveLength(1);
  expect(results[0]?.answers.scope?.values).toEqual(["Core"]);
});

test("Space toggles multi options and Next submits them", () => {
  const { form, results, render } = fixture([multi]);
  render();
  form.handleInput(" ");
  form.handleInput("\x1b[B");
  form.handleInput(" ");
  form.handleInput("\x1b[B");
  form.handleInput("\x1b[B");
  form.handleInput("\r");
  expect(results[0]?.answers.checks?.values).toEqual(["Unit", "Render"]);
});

test("a text question accepts a typed answer", () => {
  const { form, results, render } = fixture([text]);
  render();
  form.handleInput("\r");
  for (const char of "hello") form.handleInput(char);
  form.handleInput("\r");
  form.handleInput("\r");
  expect(results[0]?.answers.note?.customText).toBe("hello");
});

test("a note is attached as guidance", () => {
  const { form, results, render } = fixture([single]);
  render();
  form.handleInput("n");
  for (const char of "be careful") form.handleInput(char);
  form.handleInput("\r");
  form.handleInput("\r");
  expect(results[0]?.answers.scope?.note).toBe("be careful");
});

test("skip leaves the question unanswered", () => {
  const { form, results, render } = fixture([single]);
  render();
  form.handleInput("s");
  expect(results[0]?.unanswered).toEqual(["scope"]);
  expect(results[0]?.skipped).toEqual(["scope"]);
});

test("Escape cancels without a comment and c collects one", () => {
  const first = fixture([single]);
  first.render();
  first.form.handleInput("\x1b");
  expect(first.results[0]?.status).toBe("cancelled");
  expect(first.results[0]?.comment).toBeUndefined();

  const second = fixture([single]);
  second.render();
  second.form.handleInput("c");
  for (const char of "later") second.form.handleInput(char);
  second.form.handleInput("\r");
  expect(second.results[0]?.comment).toBe("later");
});

test("long option lists scroll inside a bounded height and keep the cursor visible", () => {
  const many: AskQuestion = {
    id: "many",
    prompt: "Pick one",
    type: "single",
    options: Array.from({ length: 30 }, (_, index) => ({ label: `Option ${index + 1}` })),
  };
  const { form, render } = fixture([many], 16);
  const first = render();
  expect(first.length).toBeLessThanOrEqual(16);
  for (let step = 0; step < 25; step += 1) form.handleInput("\x1b[B");
  const scrolled = render();
  expect(scrolled.length).toBeLessThanOrEqual(16);
  expect(scrolled.join("\n")).toContain("Option 26");
});
