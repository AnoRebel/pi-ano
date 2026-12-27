import { expect, test } from "bun:test";
import { visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { createSidebarControls, FOCUSED_HINT, SIDEBAR_FOCUS_KEY } from "../src/panels/interact";
import { inspectorView } from "../src/panels/inspector";
import { createPanelStack, type PanelId } from "../src/panels/stack";

const UP = "\x1b[A";
const DOWN = "\x1b[B";

const data = {
  context: { summary: "ctx", lines: ["ctx detail"] },
  todos: { summary: "4 open", lines: ["○ first", "○ second", "○ third with a long tail that the sidebar cuts", "○ fourth"] },
};

function setup(offset = 0) {
  const stack = createPanelStack({ panels: ["context", "todos"], expanded: ["todos"], maxBodyRows: 3 });
  let listener: ((data: string) => { consume?: boolean } | undefined) | undefined;
  const opened: { title: string; text: string }[] = [];
  let changes = 0;
  const ui = {
    onTerminalInput(handler: typeof listener) {
      listener = handler;
      return () => {
        if (listener === handler) listener = undefined;
      };
    },
    // a dialog stays open until the test closes it
    custom(factory: any) {
      return new Promise((resolve) => {
        const view = factory({ terminal: { rows: 30, columns: 100 }, requestRender() {} }, {}, {}, resolve);
        const lines = view.render(60) as string[];
        opened.push({ title: lines[0]!.trim(), text: lines.slice(2, -2).map((line) => line.trim()).join("\n") });
        view.handleInput("\x1b");
      });
    },
  };
  const controls = createSidebarControls({
    stack,
    ui,
    details: (id: PanelId) => data[id as keyof typeof data],
    toggle: (id) => stack.toggle(id),
    changed: () => {
      changes++;
    },
    offset: () => offset,
    shortcut: true,
  });
  const render = () => stack.render(data, 30, controls.footer());
  render();
  const mouse = (type: TuiMouseEvent["type"], y: number, wheelDelta?: number) =>
    controls.mouse({ type, button: type === "wheel" ? "none" : "left", x: 2, y, screenX: 2, screenY: y, width: 30, height: 30, shift: false, alt: false, ctrl: false, ...(wheelDelta === undefined ? {} : { wheelDelta }) });
  return { stack, controls, render, mouse, opened, get listener() { return listener; }, get changes() { return changes; } };
}

test("clicking a header toggles its panel; clicks on frames fall through", () => {
  const s = setup();
  // rows: 0 CONTEXT header (summary on the right), 1 gap, 2 TODOS header, ...
  expect(s.mouse("press", 0)).toBe(true);
  expect(s.stack.states().find((state) => state.id === "context")?.collapsed).toBe(false);
  // now: 0 CONTEXT header, 1 "ctx detail", 2 gap, 3 TODOS header
  expect(s.render().join("\n")).toContain("ctx detail");
  expect(s.mouse("press", 2)).toBe(false);
  expect(s.mouse("press", 3)).toBe(true);
  expect(s.stack.states().find((state) => state.id === "todos")?.collapsed).toBe(true);
  expect(s.mouse("press", 99)).toBe(false);
  expect(s.changes).toBe(2);
});

test("clicks map to the right panel below the image peek rows", () => {
  const s = setup(3);
  expect(s.mouse("press", 3)).toBe(true);
  expect(s.stack.states().find((state) => state.id === "context")?.collapsed).toBe(false);
});

test("the wheel scrolls an overflowing panel and leaves the rest to the transcript", () => {
  const s = setup();
  expect(s.render().join("\n")).toContain("○ first");
  // TODOS body line sits on row 3
  expect(s.mouse("wheel", 3, 2)).toBe(true);
  const text = s.render().join("\n");
  expect(text).toContain("○ third");
  expect(text).toContain("… 4/4");
  expect(s.mouse("wheel", 0, 1)).toBe(false);
});

test("clicking a body line opens the inspector with its full text", async () => {
  const s = setup();
  expect(s.mouse("press", 3)).toBe(true);
  await Bun.sleep(0);
  expect(s.opened).toEqual([{ title: "TODOS · 1/4", text: "○ first" }]);
});

test("keyboard focus moves, toggles, inspects and gives the keys back on Esc", async () => {
  const s = setup();
  expect(s.controls.footer()).toBe(SIDEBAR_FOCUS_KEY);
  expect(s.controls.toggleFocus()).toBe(true);
  expect(s.controls.footer()).toBe(FOCUSED_HINT);
  expect(s.stack.cursor()).toEqual({ id: "context", item: -1 });
  expect(s.listener?.(DOWN)).toEqual({ consume: true });
  expect(s.stack.cursor()).toEqual({ id: "todos", item: -1 });
  s.listener?.(DOWN);
  s.listener?.(DOWN);
  s.listener?.(DOWN);
  s.render();
  expect(s.stack.cursor()).toEqual({ id: "todos", item: 2 });
  expect(s.render().join("\n")).toContain("│›  ○ third");
  // the inspector takes the keys while open and hands them back after
  expect(s.listener?.("i")).toEqual({ consume: true });
  await Bun.sleep(0);
  expect(s.opened[0]).toEqual({ title: "TODOS · 3/4", text: "○ third with a long tail that the sidebar cuts" });
  expect(s.listener).toBeDefined();
  s.listener?.(UP);
  s.listener?.(UP);
  s.listener?.(UP);
  expect(s.listener?.("\r")).toEqual({ consume: true });
  expect(s.stack.states().find((state) => state.id === "todos")?.collapsed).toBe(true);
  expect(s.listener?.("\x1b")).toEqual({ consume: true });
  expect(s.listener).toBeUndefined();
  expect(s.stack.cursor()).toBeUndefined();
  expect(s.controls.focused()).toBe(false);
});

test("the clear row is clickable and reachable, and x clears the focused panel", () => {
  const stack = createPanelStack({ panels: ["todos", "jobs"], expanded: ["todos", "jobs"] }), cleared: string[] = [];
  const rows = { todos: { summary: "1 open", lines: ["○ one"] }, jobs: { summary: "2 new", lines: ["✓ build", "✗ test"], clear: "clear 2 finished" } };
  let listener: ((data: string) => unknown) | undefined;
  const controls = createSidebarControls({ stack, ui: { onTerminalInput: (handler: any) => { listener = handler; return () => {}; } } as never, details: () => undefined,
    toggle: (id) => stack.toggle(id), clear: (id) => { cleared.push(id); }, changed: () => {}, offset: () => 0, shortcut: true });
  const lines = stack.render(rows, 40, controls.footer()), y = lines.findIndex((line) => line.includes("✕ clear 2 finished"));
  expect(y).toBeGreaterThan(0);
  controls.mouse({ type: "press", button: "left", x: 2, y, screenX: 2, screenY: y, width: 40, height: 30, shift: false, alt: false, ctrl: false } as TuiMouseEvent);
  expect(cleared).toEqual(["jobs"]);
  controls.toggleFocus();
  listener!("x");
  expect(cleared).toEqual(["jobs", "todos"]);
  for (let i = 0; i < 9; i++) listener!(DOWN);
  listener!("\r");
  expect(cleared).toEqual(["jobs", "todos", "jobs"]);
});

test("any other key leaves focus and still reaches the editor", () => {
  const s = setup();
  s.controls.toggleFocus();
  expect(s.listener?.("y")).toBeUndefined();
  expect(s.controls.focused()).toBe(false);
  expect(s.listener).toBeUndefined();
});

test("without an input hook focus is unavailable and no key hint is drawn", () => {
  const stack = createPanelStack({ panels: ["todos"] });
  const controls = createSidebarControls({ stack, ui: {}, details: () => undefined, toggle: () => {}, changed: () => {}, offset: () => 0, shortcut: true });
  expect(controls.toggleFocus()).toBe(false);
  expect(controls.footer()).toBeUndefined();
});

test("the inspector wraps long text and scrolls with keys and the wheel", () => {
  let closed = false;
  const view = inspectorView("TODOS", Array.from({ length: 40 }, (_, index) => `line ${index}`).join("\n"), () => 20, undefined, () => {
    closed = true;
  });
  const render = () => view.render(30) as string[];
  const first = render();
  for (const line of first) expect(visibleWidth(line)).toBe(30);
  expect(first[0]!.trimEnd()).toBe(" TODOS");
  expect(first[2]!.trimEnd()).toBe(" line 0");
  expect(first.at(-1)).toContain("13/40");
  view.handleMouse?.({ type: "wheel", button: "none", x: 0, y: 0, screenX: 0, screenY: 0, width: 30, height: 20, shift: false, alt: false, ctrl: false, wheelDelta: 3 });
  view.handleInput?.(DOWN);
  expect(render()[2]!.trimEnd()).toBe(" line 4");
  view.handleInput?.("\x1b[6~");
  view.handleInput?.("\x1b[6~");
  view.handleInput?.("\x1b[6~");
  expect(render().at(-3)!.trimEnd()).toBe(" line 39");
  view.handleInput?.("q");
  expect(closed).toBe(true);
});
