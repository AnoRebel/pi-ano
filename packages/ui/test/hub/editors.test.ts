import { expect, test } from "bun:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { createInputEditor, createPicker, modelChoices } from "../../src/hub/editors";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
const DOWN = "\x1b[B", UP = "\x1b[A", SHIFT_UP = "\x1b[1;2A", ENTER = "\r", ESC = "\x1b";
const show = (editor: { render(w: number, h: number, t: typeof theme): { lines: string[] } }, height = 12) =>
  editor.render(60, height, theme).lines.map((line) => stripTerminalSequences(line));

const choices = [
  { label: "Alpha", value: "a", description: "first" },
  { label: "Beta", value: "b" },
  { label: "Gamma", value: "g" },
];

test("a single picker marks the current value, filters as you type and selects with Enter", () => {
  const picked: unknown[] = [];
  let cancelled = 0;
  const picker = createPicker({ title: "Pick", choices, value: "b", onSubmit: (value) => picked.push(value), onCancel: () => cancelled++ });
  const lines = show(picker);
  expect(lines.some((line) => line.includes("› ● Beta (current)"))).toBe(true);
  expect(lines.some((line) => line.includes("○ Alpha") && line.includes("first"))).toBe(true);
  picker.handleInput(DOWN);
  picker.handleInput(ENTER);
  expect(picked).toEqual(["g"]);
  picker.handleInput("a");
  picker.handleInput("l");
  expect(show(picker).filter((line) => line.includes("○") || line.includes("●"))).toHaveLength(1);
  picker.handleInput(ENTER);
  expect(picked.at(-1)).toBe("a");
  picker.handleInput(ESC); // clears the filter first
  expect(cancelled).toBe(0);
  picker.handleInput(ESC);
  expect(cancelled).toBe(1);
});

test("a picker click selects the clicked option", () => {
  const picked: unknown[] = [];
  const picker = createPicker({ title: "Pick", choices, value: "a", onSubmit: (value) => picked.push(value), onCancel() {} });
  const frame = picker.render(60, 12, theme);
  const gamma = frame.hits.find((hit) => stripTerminalSequences(frame.lines[hit.y]!).includes("Gamma"))!;
  picker.click(gamma.index, gamma.part);
  expect(picked).toEqual(["g"]);
});

test("an ordered list toggles with Space, reorders with Shift+↑ or the arrows, and saves the enabled order", () => {
  const saved: unknown[] = [];
  const list = createPicker({ title: "Order", choices, value: ["b", "a"], multiple: true, ordered: true, onSubmit: (value) => saved.push(value), onCancel() {} });
  expect(show(list).some((line) => line.includes("[x] 1. Beta"))).toBe(true);
  list.handleInput(DOWN); // Alpha
  list.handleInput(SHIFT_UP);
  list.handleInput(DOWN); // Beta
  list.handleInput(DOWN); // Gamma
  list.handleInput(" ");
  list.handleInput(ENTER);
  expect(saved).toEqual([["a", "b", "g"]]);
  const frame = list.render(60, 12, theme);
  const up = frame.hits.find((hit) => hit.part === "up" && stripTerminalSequences(frame.lines[hit.y]!).includes("Gamma"))!;
  list.click(up.index, "up");
  list.handleInput(ENTER);
  expect(saved.at(-1)).toEqual(["a", "g", "b"]);
  const item = frame.hits.find((hit) => hit.part === "item" && stripTerminalSequences(frame.lines[hit.y]!).includes("Alpha"))!;
  list.click(item.index, "item");
  list.handleInput(ENTER);
  expect(saved.at(-1)).toEqual(["g", "b"]);
});

test("a list keeps values the catalogue no longer has instead of dropping them", () => {
  const saved: unknown[] = [];
  const list = createPicker({ title: "Order", choices, value: ["gone/model", "a"], multiple: true, ordered: true, onSubmit: (value) => saved.push(value), onCancel() {} });
  expect(show(list).some((line) => line.includes("gone/model") && line.includes("not in the current list"))).toBe(true);
  list.handleInput(ENTER);
  expect(saved).toEqual([["gone/model", "a"]]);
});

test("number input validates range before saving; Esc cancels", () => {
  const saved: unknown[] = [];
  let cancelled = 0;
  const row = { id: "n", label: "Threshold", group: "g", scope: "Owner", kind: "number", value: 0.5, min: 0, max: 1, help: "" } as const;
  const input = createInputEditor(row, (value) => saved.push(value), () => cancelled++);
  expect(show(input)[0]).toContain("0.5");
  for (let i = 0; i < 3; i++) input.handleInput("\x7f");
  input.handleInput("2");
  input.handleInput(ENTER);
  expect(saved).toEqual([]);
  expect(input.error).toContain("at most 1");
  expect(show(input)[1]).toContain("✗");
  input.handleInput("\x7f");
  input.handleInput("0.25");
  input.handleInput(ENTER);
  expect(saved).toEqual([0.25]);
  input.handleInput(ESC);
  expect(cancelled).toBe(1);
});

test("a secret starts empty, is masked while typed and never shows its value", () => {
  const saved: unknown[] = [];
  const row = { id: "k", label: "brave key", group: "Keys", scope: "Private", kind: "secret", value: "set (search.json)", help: "" } as const;
  const input = createInputEditor(row, (value) => saved.push(value), () => {});
  input.handleInput("hunter2");
  const text = show(input).join("\n");
  expect(text).not.toContain("hunter2");
  expect(text).toContain("•••••••");
  expect(text).toContain("Current: set (search.json)");
  input.handleInput(ENTER);
  expect(saved).toEqual(["hunter2"]);
});

test("model choices are grouped by provider and valued provider/id", () => {
  const list = modelChoices([
    { provider: "zeta", id: "z1" },
    { provider: "acme", id: "big", name: "Acme Big" },
    { provider: "acme", id: "\x1b[31msmall" },
  ]);
  expect(list.map((choice) => choice.value)).toEqual(["acme/\x1b[31msmall", "acme/big", "zeta/z1"]);
  expect(list[0]!.label).not.toContain("\x1b");
  expect(list[1]).toMatchObject({ group: "acme", description: "Acme Big" });
  const picker = createPicker({ title: "Model", choices: list, value: "acme/big", onSubmit() {}, onCancel() {} });
  const lines = show(picker);
  expect(lines.some((line) => line.trim() === "acme")).toBe(true);
  expect(lines.some((line) => line.trim() === "zeta")).toBe(true);
});
