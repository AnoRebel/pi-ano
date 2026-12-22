import { expect, test } from "bun:test";
import { compactFooter, compactLines } from "../src/footer.ts";

// A stand-in for Pi's footer: stats left, model right-aligned, extension statuses below.
const pi = (width: number): string[] => {
  const stats = "↑275k ↓51k $0.090 14.9%/1.0M (auto)", model = "kimi • high";
  const pad = width - stats.length - model.length;
  return ["~/Code/halyard (dev)", pad >= 2 ? stats + " ".repeat(pad) + model : stats.slice(0, width), "MCP 0/10"];
};

test("the folder joins the stats row when the stats and model still fit beside it", () => {
  const lines = compactLines(pi, 120);
  expect(lines).toHaveLength(2);
  expect(lines[0]!.startsWith("~/Code/halyard (dev)   ↑275k")).toBe(true);
  expect(lines[0]!.endsWith("kimi • high")).toBe(true);
  expect(lines[0]!.length).toBe(120);
  expect(lines[1]).toBe("MCP 0/10");
});

test("too narrow to keep everything: Pi's own lines, unchanged", () => {
  expect(compactLines(pi, 60)).toEqual(pi(60));
});

test("the patch finds Pi's footer by its members and undoes cleanly", () => {
  const footer = { footerData: {}, getSessionStats() {}, render: pi };
  const root = { children: [{ children: [] }, { component: { children: [footer] } }] };
  const undo = compactFooter(root)!;
  expect(footer.render(120)).toHaveLength(2);
  expect(compactFooter(root)).toBeUndefined();
  undo();
  expect(footer.render(120)).toHaveLength(3);
});
