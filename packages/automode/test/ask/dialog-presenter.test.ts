import { expect, test } from "bun:test";
import { createDialogPresenter } from "../../src/ask/dialog-presenter";

const signal = new AbortController().signal;

test("plain dialogs answer single, multi and text questions; a cancelled input leaves its question unanswered", async () => {
  const picks = ["B", "X", "Z", "✓ Done"];
  const ui = { select: async () => picks.shift(), input: async () => undefined };
  const result = await createDialogPresenter(ui as never)([
    { id: "1", prompt: "One?", type: "single", options: [{ label: "A" }, { label: "B" }] },
    { id: "2", prompt: "Many?", type: "multi", options: [{ label: "X" }, { label: "Y" }, { label: "Z" }] },
    { id: "3", prompt: "Why?", type: "text" },
  ], { signal });
  expect(result.status).toBe("submitted");
  expect(result.answers["1"]?.values).toEqual(["B"]);
  expect(result.answers["2"]?.values).toEqual(["X", "Z"]);
  expect(result.unanswered).toEqual(["3"]);
});

test("dismissing a choice cancels the form", async () => {
  const ui = { select: async () => undefined, input: async () => "x" };
  const result = await createDialogPresenter(ui as never)([{ id: "1", prompt: "One?", type: "single", options: [{ label: "A" }] }], { signal });
  expect(result.status).toBe("cancelled");
  expect(result.unanswered).toEqual(["1"]);
});
