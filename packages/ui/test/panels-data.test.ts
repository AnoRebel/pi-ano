import { expect, test } from "bun:test";
import { contextBar, diagnosticsPanel, subagentsPanel, todosPanel } from "../src/panels/data";

test("contextBar clamps and fills to the requested width", () => {
  expect(contextBar(42, 10)).toBe("████░░░░░░ 42%");
  expect(contextBar(120, 4)).toBe("████ 100%");
  expect(contextBar(-5, 4)).toBe("░░░░ 0%");
});

test("todos count only open items in the summary", () => {
  const panel = todosPanel([
    { text: "port ask", status: "completed" },
    { text: "port search", status: "in_progress" },
    { text: "port ui", status: "pending" },
  ]);
  expect(panel.summary).toBe("2 open");
  expect(panel.lines?.[0]).toContain("port ask");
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
