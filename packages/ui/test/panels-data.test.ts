import { expect, test } from "bun:test";
import { contextBar, diagnosticsPanel, subagentsPanel, todosPanel } from "../src/panels/data";

test("contextBar clamps and fills to the requested width", () => {
  expect(contextBar(42, 10)).toBe("████░░░░░░ 42%");
  expect(contextBar(120, 4)).toBe("████ 100%");
  expect(contextBar(-5, 4)).toBe("░░░░ 0%");
});

test("the todos header shows progress as done/total", () => {
  const panel = todosPanel([
    { text: "port ask", status: "completed" },
    { text: "port search", status: "in_progress" },
    { text: "port ui", status: "pending" },
  ]);
  expect(panel.summary).toBe("1/3");
  expect(panel.lines?.[0]).toBe("✓ port ask");
  expect(todosPanel([])).toEqual({ summary: "no todos", lines: [] });
});

test("an overlong todo list hides completed rows first and says what it hid", () => {
  const item = (text: string, status: "pending" | "in_progress" | "completed") => ({ text, status });
  const panel = todosPanel(
    [item("a", "completed"), item("b", "completed"), item("c", "in_progress"), item("d", "pending"), item("e", "pending"), item("f", "pending"), item("g", "pending")],
    4,
  );
  expect(panel.summary).toBe("2/7");
  // order is kept; the active row and the first pending rows stay
  expect(panel.lines).toEqual(["● c", "○ d", "○ e", "+4 more (2 completed, 2 pending)"]);
  expect(todosPanel([item("a", "completed"), item("b", "pending")], 4).lines).toEqual(["✓ a", "○ b"]);
  // the default limit is the sidebar's row budget
  expect(todosPanel(Array.from({ length: 7 }, (_, i) => item(`t${i}`, "completed"))).lines?.at(-1)).toBe("+2 more (2 completed)");
});

test("subagents report active runs with elapsed and cost", () => {
  const panel = subagentsPanel([
    { name: "reviewer", state: "running", elapsed: "1m12s", cost: "$0.04" },
    { name: "done", state: "done" },
  ]);
  expect(panel.summary).toBe("1 active");
  expect(panel.lines?.[0]).toContain("reviewer");
  expect(panel.lines?.[0]).toContain("$0.04");
});

test("unavailable diagnostics keep their reason", () => {
  expect(diagnosticsPanel([], false, "lens not installed")).toMatchObject({
    available: false,
    unavailableReason: "lens not installed",
  });
});

import { tildify } from "../src/panels/data";
test("workspace paths under home are shown with ~", () => {
  expect(tildify("/home/u/demo", "/home/u")).toBe("~/demo");
  expect(tildify("/home/u", "/home/u")).toBe("~");
  expect(tildify("/home/user2/x", "/home/u")).toBe("/home/user2/x");
  expect(tildify("/opt/x", "/")).toBe("/opt/x");
});

test("expanded panels never repeat their summary in the body", () => {
  const { contextPanel, usagePanel, workspacePanel } = require("../src/panels/data");
  const panels = [contextPanel(12, "119k", "1000k"), contextPanel(12, "119k", "1000k", "90k"), workspacePanel("/srv/app", "main"), usagePanel("12k", "$0.01", "40 tok/s")];
  for (const panel of panels) {
    for (const line of panel.lines ?? []) expect(panel.summary.includes(line)).toBe(false);
  }
  expect(contextPanel(12, "119k", "1000k", "90k").lines).toEqual(["cache 90k"]);
});
