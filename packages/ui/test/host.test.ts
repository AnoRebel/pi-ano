import { expect, test } from "bun:test";
import { startUiHost } from "../src/host";
import { visibleWidth } from "@earendil-works/pi-tui";

function fakeUi() {
  const widgets: (string[] | undefined)[] = [];
  const statuses: (string | undefined)[] = [];
  return {
    widgets,
    statuses,
    ui: {
      setWidget(_key: string, content: string[] | undefined) {
        widgets.push(content);
      },
      setStatus(_key: string, value: string | undefined) {
        statuses.push(value);
      },
    },
  };
}

test("without a TUI the same panels mount as a widget above the editor", () => {
  const fake = fakeUi();
  const host = startUiHost(
    { ui: fake.ui, terminal: { columns: 80, rows: 24 } },
    { side: "right", width: 20, sidebar: (width) => [`panels at ${width}`], status: "Working" },
  );
  expect(host.mode).toBe("widget");
  expect((fake.widgets[0] as any)({ terminal: { columns: 80, rows: 24 } }, {}).render(80)).toEqual(["panels at 80"]);
  expect(fake.statuses[0]).toBe("Working");

  host.refresh();
  expect(fake.widgets).toHaveLength(2);
  host.dispose();
  expect(fake.widgets.at(-1)).toBeUndefined();
  expect(fake.statuses.at(-1)).toBeUndefined();
});

test("with a TUI the sidebar takes a real side column", () => {
  const fake = fakeUi();
  const calls: number[] = [];
  const tui = {
    terminal: { rows: 24, columns: 80 },
    requestRender() {
      calls.push(1);
    },
    render(width: number): string[] {
      return [`main-${width}`];
    },
  };
  const host = startUiHost(
    { ui: fake.ui, terminal: { columns: 80, rows: 24 } },
    { side: "left", width: 20, sidebar: (width) => ["side".padEnd(width, ".")], tui },
  );
  expect(host.mode).toBe("pane");
  const line = tui.render(80)[0] as string;
  expect(visibleWidth(line)).toBe(80);
  expect(line.indexOf("side")).toBeLessThan(line.indexOf("main-"));
  host.refresh();
  expect(calls.length).toBeGreaterThan(0);
  host.dispose();
  expect(tui.render(80)).toEqual(["main-80"]);
});

test("an unusable host degrades to nothing instead of throwing", () => {
  const host = startUiHost({ ui: {} as never }, { side: "right", width: 20, sidebar: () => [] });
  expect(host.mode).toBe("none");
  expect(() => host.refresh()).not.toThrow();
  expect(() => host.dispose()).not.toThrow();
});

test("widget lines are recomputed for the current width on refresh", () => {
  const fake = fakeUi();
  const terminal = { columns: 80, rows: 24 };
  const host = startUiHost({ ui: fake.ui, terminal }, { side: "right", width: 20, sidebar: (width) => [`w${width}`] });
  terminal.columns = 120;
  host.refresh();
  expect((fake.widgets.at(-1) as any)({ terminal }, {}).render(terminal.columns)).toEqual(["w120"]);
  host.dispose();
});

test("the widget fallback renders at the real width with a height from terminal rows", () => {
  const fake = fakeUi();
  const host = startUiHost({ ui: fake.ui }, { side: "right", width: 20, sidebar: (width) => Array.from({ length: 50 }, () => `w${width}`) });
  const widget = (fake.widgets[0] as any)({ terminal: { columns: 150, rows: 60 } }, {});
  const lines = widget.render(150) as string[];
  expect(lines[0]).toBe("w150");
  expect(lines.length).toBeGreaterThan(10);
  expect(lines.length).toBeLessThan(60);
  const small = (fake.widgets[0] as any)({ terminal: { columns: 80, rows: 6 } }, {}).render(80) as string[];
  expect(small.length).toBeGreaterThanOrEqual(3);
  host.dispose();
});

test("a widget taller than its third of the screen scrolls with the wheel and says what is hidden", () => {
  const fake = fakeUi();
  const lines = Array.from({ length: 20 }, (_, i) => `row ${i}`);
  const seen: number[] = [];
  startUiHost({ ui: fake.ui }, { side: "right", width: 20, sidebar: () => [...lines], mouse: (event) => (seen.push(event.y), false) });
  const widget = (fake.widgets[0] as any)({ terminal: { columns: 80, rows: 24 } }, {});
  expect(widget.render(80)).toEqual(["row 0", "row 1", "row 2", "row 3", "row 4", "row 5", "row 6", "↓ 13 more · wheel to scroll"]);
  expect(widget.handleMouse({ type: "wheel", wheelDelta: 1, x: 0, y: 0 })).toEqual({ handled: true, render: true });
  expect(widget.render(80)[0]).toBe("row 3");
  // clicks map to panel rows below the scrolled-off ones
  widget.handleMouse({ type: "press", button: "left", x: 0, y: 1 });
  expect(seen.at(-1)).toBe(4);
  for (let i = 0; i < 10; i++) widget.handleMouse({ type: "wheel", wheelDelta: 1, x: 0, y: 0 });
  expect(widget.render(80)).toEqual(["row 13", "row 14", "row 15", "row 16", "row 17", "row 18", "row 19", "↑ 13 above · wheel to scroll"]);
  widget.handleMouse({ type: "wheel", wheelDelta: -1, x: 0, y: 0 });
  expect(widget.render(80)[0]).toBe("row 10");
});
