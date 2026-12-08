import { expect, test } from "bun:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { boundedHeight, fitLine, truncateWithMarker, wrapCell } from "../src/overflow";
import { assertExactWidth } from "../../../tests/harness/render";

const samples = [
  "plain ascii",
  "日本語のテキスト",
  "👩‍💻 ship it",
  "e\u0301cole",
  "\u001b[31mred\u001b[0m text",
  "x".repeat(400),
];

for (const width of [40, 60, 80, 120, 200]) {
  test(`fitLine produces exactly ${width} columns`, () => {
    assertExactWidth(samples.map((sample) => fitLine(sample, width)), width);
  });
}

test("fitLine replaces control characters so a newline cannot break the frame", () => {
  const line = fitLine("a\nb", 10);
  expect(visibleWidth(line)).toBe(10);
  expect(stripTerminalSequences(line)).toContain("a b");
});

test("fitLine returns an empty string for a non-positive width", () => {
  expect(fitLine("anything", 0)).toBe("");
  expect(fitLine("anything", -3)).toBe("");
});

for (const width of [12, 24, 40]) {
  test(`truncateWithMarker stays within ${width} columns and shows a marker`, () => {
    for (const sample of samples) {
      const result = truncateWithMarker(sample, width);
      expect(visibleWidth(result)).toBeLessThanOrEqual(width);
      if (visibleWidth(sample) > width) {
        expect(stripTerminalSequences(result).trimEnd().endsWith("…")).toBe(true);
      }
    }
  });
}

test("truncateWithMarker handles a one-column width", () => {
  expect(visibleWidth(truncateWithMarker("日本語", 1))).toBeLessThanOrEqual(1);
  expect(truncateWithMarker("abc", 0)).toBe("");
});

test("truncateWithMarker accepts a custom marker", () => {
  expect(stripTerminalSequences(truncateWithMarker("abcdefgh", 5, "~~")).trimEnd().endsWith("~~")).toBe(true);
});

test("boundedHeight clamps to the viewport and never goes negative", () => {
  expect(boundedHeight(5, 3)).toBe(3);
  expect(boundedHeight(2, 3)).toBe(2);
  expect(boundedHeight(0, 0)).toBe(0);
  expect(boundedHeight(-1, 3)).toBe(0);
  expect(boundedHeight(3.7, 3.2)).toBe(3);
});

test("wrapCell breaks an unbroken token without losing characters", () => {
  const token = "x".repeat(400);
  const lines = wrapCell(token, 40);
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(40);
  expect(stripTerminalSequences(lines.join(""))).toBe(token);
});

test("wrapCell keeps wide characters whole", () => {
  const lines = wrapCell("日本語日本語日本語", 5);
  for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(5);
  expect(stripTerminalSequences(lines.join(""))).toBe("日本語日本語日本語");
});

test("wrapCell returns nothing for a non-positive width", () => {
  expect(wrapCell("text", 0)).toEqual([]);
});

test("fitLine and truncateWithMarker preserve ANSI styling", () => {
  const red = "\u001b[31mred\u001b[0m";
  expect(fitLine(red, 10)).toContain("\u001b[31m");
  expect(truncateWithMarker(red, 10)).toContain("\u001b[31m");
  const themed = fitLine("\u001b[38;2;193;119;180m│ x\u001b[0m", 20);
  expect(visibleWidth(themed)).toBe(20);
});
