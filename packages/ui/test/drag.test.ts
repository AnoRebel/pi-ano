import { expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createSidebarDrag, dragPercent } from "../src/pane/drag";
import { mountColumnLease } from "../src/pane/lease";

const mouse = (type: string, x: number, screenX: number, width = 30, button = "left") =>
  ({ type, button, x, y: 2, screenX, screenY: 2, width, height: 20, shift: false, alt: false, ctrl: false }) as any;

test("dragPercent keeps 15–40% and leaves the main column at least 32 columns", () => {
  expect(dragPercent(100, 30)).toBe(30);
  expect(dragPercent(100, 5)).toBe(15);
  expect(dragPercent(200, 120)).toBe(40);
  // 50 columns: a main column of 32 caps the sidebar at 36%
  expect(dragPercent(50, 30)).toBe(36);
});

test("a press on the inner border drags; right side grows leftwards and commits once on release", () => {
  let percent = 25;
  const commits: number[] = [];
  const drag = createSidebarDrag({ side: "right", total: () => 100, percent: () => percent, set: (p) => (percent = p), commit: (p) => commits.push(p) });
  // anywhere but the border, or another button: clicks and the wheel go through
  expect(drag.handle(mouse("press", 3, 78))).toBeUndefined();
  expect(drag.handle(mouse("press", 0, 75, 30, "right"))).toBeUndefined();
  expect(drag.handle(mouse("wheel", 0, 75))).toBeUndefined();
  expect(drag.handle(mouse("press", 0, 75))).toEqual({ handled: true, capture: true, render: true });
  expect(drag.dragging()).toBe(true);
  expect(drag.handle(mouse("drag", -5, 70))).toEqual({ handled: true, render: true });
  expect(percent).toBe(30);
  expect(drag.handle(mouse("drag", -5, 70))).toEqual({ handled: true, render: false });
  drag.handle(mouse("drag", -60, 10));
  expect(percent).toBe(40);
  expect(commits).toEqual([]);
  drag.handle(mouse("release", 0, 10));
  expect(commits).toEqual([40]);
  expect(drag.dragging()).toBe(false);
});

test("left side: the border is the last column and dragging right grows it; no change, no commit", () => {
  let percent = 20;
  const commits: number[] = [];
  const drag = createSidebarDrag({ side: "left", total: () => 100, percent: () => percent, set: (p) => (percent = p), commit: (p) => commits.push(p) });
  expect(drag.handle(mouse("press", 0, 0, 20))).toBeUndefined();
  expect(drag.handle(mouse("press", 19, 19, 20))).toMatchObject({ capture: true });
  drag.handle(mouse("drag", 29, 29, 20));
  expect(percent).toBe(30);
  drag.handle(mouse("drag", 19, 19, 20));
  drag.handle(mouse("release", 19, 19, 20));
  expect(commits).toEqual([]);
});

test("the lease resizes live while dragging, highlights the border and reports the width on release", () => {
  let layoutRoot: any = { render: (width: number) => [`root-${width}`] };
  let panel: any;
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 3 },
    requestRender() {},
    render: (width: number) => [`tui-${width}`],
    get layoutRoot() {
      return layoutRoot;
    },
    setLayoutRoot(next: any) {
      layoutRoot = next;
    },
  };
  const ui = {
    custom(f: any, o: any) {
      return new Promise((resolve) => {
        panel = f(tui, { fg: (_: string, text: string) => `\x1b[1m${text}\x1b[22m` }, {}, resolve);
        o.onHandle?.({ isFocused: () => false, unfocus() {} });
      });
    },
  };
  const saved: number[] = [];
  const clicks: string[] = [];
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: (width) => ["│".padEnd(width, ".")], mouse: (event) => {
    clicks.push(event.type);
    return true;
  }, resize: (p) => saved.push(p) });
  expect(layoutRoot.render(100)[0]).toContain("root-75");
  expect(panel.handleMouse(mouse("press", 4, 79))).toEqual({ handled: true, render: true });
  expect(panel.handleMouse(mouse("press", 0, 75))).toMatchObject({ capture: true });
  panel.handleMouse(mouse("drag", -10, 65));
  expect(lease.columns()).toBe(35);
  const line = layoutRoot.render(100)[0] as string;
  expect(line).toContain("root-65");
  expect(line).toContain("\x1b[1m┃");
  expect(visibleWidth(line)).toBe(100);
  panel.handleMouse(mouse("release", -10, 65));
  expect(saved).toEqual([35]);
  expect(layoutRoot.render(100)[0]).not.toContain("\x1b[1m┃");
  expect(clicks).toEqual(["press"]);
  lease.dispose();
});
