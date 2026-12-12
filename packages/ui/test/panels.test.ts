import { expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createPanelStack, PANEL_TITLES } from "../src/panels/stack";

test("collapsed panels keep a complete frame and their summary", () => {
  const stack = createPanelStack({ panels: ["context", "todos"], maxBodyRows: 3 });
  const lines = stack.render({ context: { summary: "42% · 84k/200k" }, todos: { summary: "3 open" } }, 30);
  for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(30);
  expect(lines.filter((line) => line.includes("CONTEXT")).length).toBe(1);
  expect(lines.join("\n")).toContain("42% · 84k/200k");
  expect(lines.filter((line) => line.startsWith("└")).length).toBe(2);
});

test("expanded panels show bounded body rows and scroll", () => {
  const stack = createPanelStack({ panels: ["todos"], maxBodyRows: 3 });
  stack.toggle("todos");
  const data = { todos: { summary: "5", lines: ["one", "two", "three", "four", "five"] } };
  const first = stack.render(data, 40);
  expect(first.join("\n")).toContain("one");
  expect(first.join("\n")).not.toContain("five");
  expect(first.length).toBeLessThanOrEqual(5);

  stack.scroll("todos", 10);
  const scrolled = stack.render(data, 40);
  expect(scrolled.join("\n")).toContain("five");
  stack.scroll("todos", -10);
  expect(stack.render(data, 40).join("\n")).toContain("one");
});

test("expanding one panel leaves the others alone and hidden panels are omitted", () => {
  const stack = createPanelStack({ panels: ["context", "todos", "tools"] });
  stack.toggle("todos");
  stack.setVisible("tools", false);
  const lines = stack.render({ context: { summary: "ctx" }, todos: { summary: "t", lines: ["x"] }, tools: { summary: "no" } }, 40);
  const text = lines.join("\n");
  expect(text).toContain("CONTEXT");
  expect(text).toContain("TODOS");
  expect(text).not.toContain("TOOLS");
  expect(stack.states().find((state) => state.id === "tools")?.visible).toBe(false);
});

test("an unavailable panel says why instead of pretending", () => {
  const stack = createPanelStack({ panels: ["diagnostics"] });
  stack.toggle("diagnostics");
  const lines = stack.render({ diagnostics: { summary: "-", available: false, unavailableReason: "lens not installed" } }, 60);
  expect(lines.join("\n")).toContain("lens not installed");
});

test("every panel has a title and titles are distinct", () => {
  const titles = Object.values(PANEL_TITLES);
  expect(new Set(titles).size).toBe(titles.length);
});

test("themed panel frames keep ANSI colors instead of literal codes", () => {
  const theme = { fg: (_role: string, text: string) => `\u001b[38;2;1;2;3m${text}\u001b[0m` };
  const stack = createPanelStack({ panels: ["context"], theme });
  const lines = stack.render({ context: { summary: "42%" } }, 40);
  const text = lines.join("\n");
  expect(text).toContain("\u001b[38;2;1;2;3m");
  for (const line of lines) expect(visibleWidth(line)).toBe(40);
});

test("panels listed in `expanded` start open and show their summary above the body", () => {
  const stack = createPanelStack({ panels: ["context", "todos"], expanded: ["todos"], maxBodyRows: 4 });
  const text = stack.render({ context: { summary: "42%", lines: ["detail"] }, todos: { summary: "2 open", lines: ["○ a", "○ b"] } }, 30).join("\n");
  expect(text).toContain("2 open");
  expect(text).toContain("○ a");
  expect(text).toContain("42%");
  expect(text).not.toContain("detail");
});

test("hit maps every rendered row to its panel: header, summary, body line or frame", () => {
  const stack = createPanelStack({ panels: ["context", "todos"], expanded: ["todos"], maxBodyRows: 3 });
  const lines = stack.render({ context: { summary: "ctx" }, todos: { summary: "4 open", lines: ["a", "b", "c", "d"] } }, 30);
  expect(lines.map((_, row) => stack.hit(row))).toEqual([
    { id: "context", item: -1 },
    { id: "context", item: -1 },
    { id: "context", item: -2 },
    { id: "todos", item: -1 },
    { id: "todos", item: -1 },
    { id: "todos", item: 0 },
    { id: "todos", item: -2 },
    { id: "todos", item: -2 },
  ]);
  expect(stack.hit(lines.length)).toBeUndefined();
  expect(stack.overflowing("todos")).toBe(true);
  expect(stack.overflowing("context")).toBe(false);
});

test("the cursor walks headers and expanded lines, marks them and keeps its line in view", () => {
  const stack = createPanelStack({ panels: ["context", "todos"], expanded: ["todos"], maxBodyRows: 3 });
  const data = { context: { summary: "ctx" }, todos: { summary: "4 open", lines: ["a", "b", "c", "d"] } };
  stack.render(data, 30);
  stack.move(0);
  expect(stack.cursor()).toEqual({ id: "context", item: -1 });
  expect(stack.render(data, 30)[0]).toStartWith("┌▸CONTEXT");
  stack.move(1);
  stack.move(4);
  expect(stack.cursor()).toEqual({ id: "todos", item: 3 });
  const text = stack.render(data, 30).join("\n");
  expect(text).toContain("│›d");
  expect(text).not.toContain("│ a");
  stack.move(10);
  expect(stack.cursor()).toEqual({ id: "todos", item: 3 });
  stack.toggle("todos");
  expect(stack.cursor()).toEqual({ id: "todos", item: -1 });
});

test("a footer hint sits in the last bottom border when it fits", () => {
  const stack = createPanelStack({ panels: ["context"] });
  const lines = stack.render({ context: { summary: "ctx" } }, 30, "ctrl+alt+f");
  expect(lines.at(-1)).toBe(`└─ ctrl+alt+f ${"─".repeat(15)}┘`);
  expect(visibleWidth(lines.at(-1)!)).toBe(30);
  expect(stack.render({ context: { summary: "ctx" } }, 12, "ctrl+alt+f").at(-1)).toBe(`└${"─".repeat(10)}┘`);
});
