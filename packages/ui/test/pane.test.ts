import { expect, test } from "bun:test";
import { canMount, mountPane } from "../src/pane/adapter";
import { visibleWidth } from "@earendil-works/pi-tui";

function fakeTui(rows = 24, columns = 80) {
  const calls: number[] = [];
  const tui = {
    terminal: { rows, columns },
    requestRender() {},
    render(width: number): string[] {
      calls.push(width);
      return Array.from({ length: 3 }, (_, index) => `main-${index}`);
    },
  };
  return { tui, calls };
}

const sidebar = (width: number): string[] => Array.from({ length: 3 }, (_, index) => `side-${index}`.padEnd(width, "."));

test("mount composes the main render with a right column", () => {
  const { tui, calls } = fakeTui();
  const pane = mountPane(tui, sidebar, { width: 20 });
  const lines = tui.render(80);
  expect(calls).toEqual([60]);
  expect(lines).toHaveLength(3);
  for (const line of lines) expect(visibleWidth(line)).toBe(80);
  expect(lines[0]).toContain("main-0");
  expect(lines[0]).toContain("side-0");
  pane.dispose();
});

test("width changes and hiding recompose without a restart", () => {
  const { tui } = fakeTui();
  const pane = mountPane(tui, sidebar, { width: 20 });
  pane.setWidth(30);
  const wide = tui.render(80);
  expect(wide[0]).toContain("side-0");
  expect(visibleWidth(wide[0] as string)).toBe(80);

  pane.setHidden(true);
  expect(tui.render(80)).toEqual(["main-0", "main-1", "main-2"]);
  pane.setHidden(false);
  expect(tui.render(80)[0]).toContain("side-0");
  pane.dispose();
});

test("the sidebar can sit on the left edge", () => {
  const { tui } = fakeTui();
  const pane = mountPane(tui, sidebar, { width: 20, side: "left" });
  const line = tui.render(80)[0] as string;
  expect(visibleWidth(line)).toBe(80);
  expect(line.indexOf("side-0")).toBeLessThan(line.indexOf("main-0"));
  pane.dispose();
});

test("narrow widths fall back to the main render only", () => {
  const { tui } = fakeTui(24, 40);
  const pane = mountPane(tui, sidebar, { width: 20 });
  expect(tui.render(20)).toEqual(["main-0", "main-1", "main-2"]);
  pane.dispose();
});

test("dispose restores the original render exactly once", () => {
  const { tui } = fakeTui();
  const original = tui.render;
  const pane = mountPane(tui, sidebar, { width: 20 });
  pane.dispose();
  expect(tui.render).toBe(original);
  expect(() => pane.dispose()).not.toThrow();
});

test("a foreign patch after mount is left alone by dispose", () => {
  const { tui } = fakeTui();
  const pane = mountPane(tui, sidebar, { width: 20 });
  const foreign = () => ["foreign"];
  tui.render = foreign;
  pane.dispose();
  expect(tui.render).toBe(foreign);
});

test("canMount rejects hosts without a render or terminal", () => {
  expect(canMount(fakeTui().tui)).toBe(true);
  expect(canMount({ render: () => [] })).toBe(false);
  expect(canMount({ terminal: { rows: 1, columns: 1 } })).toBe(false);
  expect(canMount({})).toBe(false);
  expect(() => mountPane({} as never, sidebar, { width: 20 })).toThrow(/pane/i);
});

test("reserveColumn leaves a blank column and restores on dispose", async () => {
  const { mountPane, reserveColumn } = await import("../src/pane/adapter");
  const { tui } = fakeTui();
  void mountPane;
  const reserve = reserveColumn(tui, { side: "right", columns: 20 });
  const right = tui.render(80)[0] as string;
  expect(visibleWidth(right)).toBe(80);
  expect(right.trimEnd()).toBe("main-0");
  reserve.dispose();
  expect(tui.render(80)[0]).toBe("main-0");

  const left = reserveColumn(tui, { side: "left", columns: 20 });
  expect((tui.render(80)[0] as string).startsWith(" ".repeat(20))).toBe(true);
  left.dispose();
});
