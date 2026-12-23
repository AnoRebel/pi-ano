import { expect, test } from "bun:test";
import { setKittyProtocolActive, visibleWidth } from "@earendil-works/pi-tui";
import { createQuestionForm, type QuestionFormOptions } from "../../src/ask/form";
import type { FormDraft } from "../../src/ask/types";
import type { AskQuestion, FormResult } from "../../src/ask/types";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text } as any;

function fixture(questions: AskQuestion[], rows = 24, extra: Partial<QuestionFormOptions> = {}) {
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
    ...extra,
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

test("Ctrl+L defers only where answering later is allowed", () => {
  const blocked = fixture([single]);
  blocked.render();
  blocked.form.handleInput("\x0c");
  expect(blocked.results).toEqual([]);

  const allowed = fixture([single], 24, { allowDefer: true });
  allowed.render();
  allowed.form.handleInput("\x0c");
  expect(allowed.results[0]?.status).toBe("deferred");
});

test("Esc hides a queued form instead of cancelling it", () => {
  const { form, results, render } = fixture([single], 24, { allowDefer: true, escapeDefers: true });
  render();
  form.handleInput("\x1b");
  expect(results[0]?.status).toBe("deferred");
});

test("t switches a question to multi-select", () => {
  const { form, results, render } = fixture([single]);
  render();
  form.handleInput("t");
  expect(render().join("\n")).toContain("[ ] App");
  form.handleInput(" ");
  form.handleInput("\x1b[B");
  form.handleInput(" ");
  form.handleInput("\x1b[B");
  form.handleInput("\x1b[B");
  form.handleInput("\r");
  expect(results[0]?.answers.scope?.values).toEqual(["App", "Core"]);
});

test("a draft is restored and every change is reported", () => {
  const changes: FormDraft[] = [];
  const { form, results, render } = fixture([single, text], 24, {
    draft: { answers: { note: { values: [], customText: "kept" } } },
    onChange: (draft) => changes.push(draft),
  });
  render();
  form.handleInput("\x1b[B");
  form.handleInput("\r");
  expect(changes.at(-1)?.answers.scope?.values).toEqual(["Core"]);
  form.handleInput("\x1b[B");
  form.handleInput("\r");
  expect(results[0]?.answers.note?.customText).toBe("kept");
});

test("the first key stops the countdown and hides it", () => {
  let interactions = 0;
  const { form, render } = fixture([single], 24, { onInteract: () => { interactions += 1; } });
  expect(render()[0]).toMatch(/\d+s/);
  form.handleInput("\x1b[B");
  form.handleInput("\x1b[A");
  expect(interactions).toBe(1);
  expect(render()[0]).not.toMatch(/\d+s/);
});

test("the paste key puts clipboard contents into the answer", async () => {
  const { form, results, render } = fixture([text], 24, {
    keys: { matches: (data, id) => data === "\x16" && id === "app.clipboard.pasteImage" },
    paste: async () => "/tmp/shot.png",
  });
  render();
  form.handleInput("\x16");
  await new Promise((resolve) => setTimeout(resolve, 0));
  form.handleInput("\r");
  form.handleInput("\r");
  expect(results[0]?.answers.note?.customText).toBe("/tmp/shot.png");
});

test("Kitty keyboard protocol keys (CSI-u) move, cancel and submit", () => {
  setKittyProtocolActive(true);
  try {
    const down = fixture([single]);
    down.render();
    down.form.handleInput("\x1b[1;1B"); // down with explicit modifiers
    down.form.handleInput("\x1b[13u"); // enter
    expect(down.results[0]?.answers.scope?.values).toEqual(["Core"]);

    const esc = fixture([single]);
    esc.render();
    esc.form.handleInput("\x1b[27u");
    expect(esc.results[0]?.status).toBe("cancelled");

    const ctrlC = fixture([single]);
    ctrlC.render();
    ctrlC.form.handleInput("\x1b[99;5u");
    expect(ctrlC.results[0]?.status).toBe("cancelled");
  } finally {
    setKittyProtocolActive(false);
  }
});
