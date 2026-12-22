import { expect, test } from "bun:test";
import { VStack, visibleWidth } from "@earendil-works/pi-tui";
import { mountColumnLease } from "../src/pane/lease";
import { currentLease } from "../src/pane/adapter";

function fakeUi(columns = 100) {
  let factory: any;
  let options: any;
  let done: ((value: unknown) => void) | undefined;
  let renders = 0;
  let component: any;
  const tui = {
    terminal: { columns, rows: 30 },
    requestRender() {
      renders += 1;
    },
    render(width: number): readonly string[] {
      return [`main-${width}`];
    },
  };
  const ui = {
    custom(f: any, o: any) {
      factory = f;
      options = o;
      return new Promise((resolve) => {
        done = resolve;
        component = factory(tui, {}, {}, resolve);
        o.onHandle?.({ isFocused: () => false, unfocus() {} });
      });
    },
  };
  return { ui, get factory() { return factory; }, get options() { return options; }, get tui() { return tui; }, get renders() { return renders; }, get component() { return component; } };
}

test("the lease reserves a non-capturing overlay column on the chosen side", () => {
  const fake = fakeUi(100);
  const lease = mountColumnLease({ ui: fake.ui as any, side: "right", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  expect(fake.options?.overlay).toBe(true);
  expect(fake.options?.overlayOptions).toMatchObject({ anchor: "top-right", width: "25%", maxHeight: "100%", margin: 0, nonCapturing: true });
  expect(lease.columns()).toBe(25);
  const line = fake.tui.render(100)[0] as string;
  expect(visibleWidth(line)).toBe(100);
  expect(line.trimEnd()).toBe("main-75");

  const rendered = fake.component.render(25);
  expect(rendered[0]).toBe("side".padEnd(25, "."));
  expect(rendered).toHaveLength(30);
  expect(rendered[29]).toBe(" ".repeat(25));
  lease.refresh();
  expect(fake.renders).toBe(1);
  lease.dispose();
  lease.dispose();
  expect(fake.tui.render(100)[0]).toBe("main-100");
});

test("rows below the sidebar take its blank row, so the slate rail runs the full height", () => {
  const fake = fakeUi(100);
  const lease = mountColumnLease({ ui: fake.ui as any, side: "right", percent: 25, sidebar: () => ["x"], blank: (width) => "│".padEnd(width) });
  const rendered = fake.component.render(25);
  expect(rendered[0]).toBe("x");
  expect(rendered[29]).toBe("│".padEnd(25));
  lease.dispose();
});

test("left placement anchors top-left", () => {
  const fake = fakeUi(100);
  const lease = mountColumnLease({ ui: fake.ui as any, side: "left", percent: 20, sidebar: () => [] });
  expect(fake.options?.overlayOptions?.anchor).toBe("top-left");
  lease.dispose();
});

test("mouse events over the sidebar reach the handler with sidebar rows; unhandled ones fall through", () => {
  const fake = fakeUi(100);
  const seen: number[] = [];
  const lease = mountColumnLease({ ui: fake.ui as any, side: "right", percent: 25, sidebar: () => ["a", "b"], mouse: (event) => {
    seen.push(event.y);
    return event.y === 1;
  } });
  expect(fake.component.handleMouse({ type: "press", y: 1 })).toEqual({ handled: true, render: true });
  expect(fake.component.handleMouse({ type: "press", y: 7 })).toBeUndefined();
  expect(seen).toEqual([1, 7]);
  lease.dispose();
});

test("fullscreen hosts get a real split instead of an overlay", () => {
  let layoutRoot: any = { render: (width: number) => [`root-${width}`] };
  let factory: any;
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 20 },
    requestRender() {},
    render: (width: number) => [`tui-${width}`],
    get layoutRoot() {
      return layoutRoot;
    },
    setLayoutRoot(next: any) {
      layoutRoot = next;
    },
    showOverlay(component: any, options: any) {
      return { visible: options?.visible ?? (() => true), component };
    },
  };
  const ui = {
    custom(f: any, o: any) {
      factory = f;
      return new Promise((resolve) => {
        factory(tui, {}, {}, resolve);
        o.onHandle?.({ isFocused: () => false, unfocus() {} });
      });
    },
  };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  expect(typeof tui.layoutRoot.render).toBe("function");
  const line = tui.layoutRoot.render(100)[0] as string;
  expect(line).toContain("root-75");
  expect(line).toContain("side");
  lease.dispose();
  expect(tui.layoutRoot.render(100)).toEqual(["root-100"]);
});

test("fullscreen left placement puts the sidebar first", () => {
  let layoutRoot: any = { render: (width: number) => [`root-${width}`] };
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 20 },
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
        f(tui, {}, {}, resolve);
        o.onHandle?.({ isFocused: () => false, unfocus() {} });
      });
    },
  };
  const lease = mountColumnLease({ ui: ui as any, side: "left", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  const line = tui.layoutRoot.render(100)[0] as string;
  expect(line.indexOf("side")).toBeLessThan(line.indexOf("root-75"));
  lease.dispose();
});

const block = (name: string, count = 1) => ({ render: (width: number) => Array.from({ length: count }, (_, i) => `${name}${i}-${width}`), invalidate() {} });

test("the sidebar stops above the editor so the editor and footer keep the full width", () => {
  const editor = { ...block("editor"), getText: () => "", handleInput() {} };
  const children = [block("chat", 3), block("status"), { children: [editor], render: editor.render, invalidate() {} }, block("footer", 2)];
  let factory: any;
  let options: any;
  let component: any;
  const tui: any = {
    terminal: { columns: 100, rows: 30 },
    children,
    requestRender() {},
    render: (width: number) => children.flatMap((child) => child.render(width)),
  };
  const ui = {
    custom(f: any, o: any) {
      factory = f;
      options = o;
      return new Promise((resolve) => {
        component = factory(tui, {}, {}, resolve);
      });
    },
  };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  expect(options.overlayOptions.anchor).toBe("top-right");
  const lines = tui.render(100) as string[];
  expect(lines.map((line) => line.trimEnd())).toEqual(["chat0-75", "chat1-75", "chat2-75", "status0-75", "editor0-100", "footer0-100", "footer1-100"]);
  for (const line of lines.slice(0, 4)) expect(visibleWidth(line)).toBe(100);
  // short content: the sidebar covers exactly the rows above the editor
  expect(component.render(25)).toHaveLength(4);

  // long content: the visible rows above the editor are the screen minus the bottom block
  children[0] = block("chat", 60);
  tui.render(100);
  expect(component.render(25)).toHaveLength(30 - 3);
  lease.dispose();
  expect(tui.render(100)[0]).toBe("chat0-100");
});

test("fullscreen puts the sidebar beside the transcript only; the dock keeps the full width", () => {
  const transcript = block("transcript", 2);
  const dock = block("dock");
  let layoutRoot: any = new VStack([
    { component: transcript, basis: 0, grow: 1, shrink: 1, minSize: 1 },
    { component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
  ]);
  const original = layoutRoot;
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 20 },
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
    custom(f: any) {
      return new Promise((resolve) => {
        f(tui, {}, {}, resolve);
      });
    },
  };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  const lines = tui.layoutRoot.render(100) as string[];
  expect(lines[0]).toContain("transcript0-75");
  expect(lines[0]).toContain("side");
  const dockLine = lines.find((line) => line.includes("dock0"));
  expect(dockLine).toBe("dock0-100");
  lease.dispose();
  expect(tui.layoutRoot).toBe(original);
});

test("an inline dialog in the editor's place sits beside the sidebar, which reaches down to it", () => {
  const editor = { ...block("editor"), getText: () => "", handleInput() {} };
  const dialog = block("dialog", 4);
  const slot: any = { children: [editor], render: (width: number) => slot.children.flatMap((c: any) => c.render(width)), invalidate() {} };
  const children = [block("chat", 3), slot, block("footer")];
  let component: any;
  const tui: any = {
    terminal: { columns: 100, rows: 30 },
    children,
    requestRender() {},
    render: (width: number) => children.flatMap((child) => child.render(width)),
  };
  const ui = { custom: (f: any) => new Promise((resolve) => { component = f(tui, {}, {}, resolve); }) };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  tui.render(100);
  expect(component.render(25)).toHaveLength(3);

  slot.children = [dialog];
  const lines = (tui.render(100) as string[]).map((line) => line.trimEnd());
  expect(lines).toEqual(["chat0-75", "chat1-75", "chat2-75", "dialog0-75", "dialog1-75", "dialog2-75", "dialog3-75", "footer0-100"]);
  expect(component.render(25)).toHaveLength(7);

  slot.children = [editor];
  expect((tui.render(100) as string[]).at(-2)).toBe("editor0-100");
  lease.dispose();
});

test("fullscreen: a dialog replacing the editor moves beside the sidebar; the editor stays in the full-width dock", () => {
  const editor = { ...block("editor"), getText: () => "", handleInput() {} };
  const dialog = block("dialog", 2);
  const slot: any = { children: [editor], render: (width: number) => slot.children.flatMap((c: any) => c.render(width)), invalidate() {} };
  const dock = new VStack([block("status"), slot, block("footer")]);
  let layoutRoot: any = new VStack([
    { component: block("transcript", 2), basis: 0, grow: 1, shrink: 1, minSize: 1 },
    { component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
  ]);
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 20 },
    requestRender() {},
    get layoutRoot() { return layoutRoot; },
    setLayoutRoot(next: any) { layoutRoot = next; },
  };
  const ui = { custom: (f: any) => new Promise((resolve) => { f(tui, {}, {}, resolve); }) };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  // plain render() gives a basis-0 row one line; Pi's layout engine sizes it, so check each part
  const [upper, lowerDock] = tui.layoutRoot.children;
  const render = () => ({ upper: upper.render(100) as string[], dock: lowerDock.render(100) as string[] });
  let parts = render();
  expect(parts.dock).toEqual(["status0-100", "editor0-100", "footer0-100"]);
  expect(parts.upper.some((line) => line.includes("dialog"))).toBe(false);

  slot.children = [dialog];
  parts = render();
  const dialogLine = parts.upper.find((line) => line.includes("dialog0"))!;
  expect(dialogLine).toContain("dialog0-75");
  expect(visibleWidth(dialogLine)).toBe(100);
  const lines = parts.dock;
  expect(lines.some((line) => line.includes("editor") || line.includes("dialog"))).toBe(false);
  expect(lines).toContain("footer0-100");
  lease.dispose();
});

test("the reserved column follows terminal resizes, including the published geometry", () => {
  const fake = fakeUi(100);
  const lease = mountColumnLease({ ui: fake.ui as any, side: "right", percent: 25, sidebar: () => [] });
  expect(currentLease()?.columns()).toBe(25);
  fake.tui.terminal.columns = 160;
  expect((fake.tui.render(160)[0] as string).trimEnd()).toBe("main-120");
  expect(lease.columns()).toBe(40);
  expect(currentLease()?.columns()).toBe(40);
  lease.dispose();
});

test("fullscreen: the split follows terminal resizes", () => {
  let layoutRoot: any = { render: (width: number) => [`root-${width}`] };
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 20 },
    requestRender() {},
    get layoutRoot() { return layoutRoot; },
    setLayoutRoot(next: any) { layoutRoot = next; },
  };
  const ui = { custom: (f: any) => new Promise((resolve) => { f(tui, {}, {}, resolve); }) };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 20, sidebar: (width) => ["side".padEnd(width, ".")] });
  expect(tui.layoutRoot.render(100)[0]).toContain("root-80");
  tui.terminal.columns = 150;
  expect(tui.layoutRoot.render(150)[0]).toContain("root-120");
  lease.dispose();
});

test("fullscreen split stacks use the host's Container mouse handler, so Pi hit-tests by column", () => {
  // Pi skips layout containers whose handleMouse is its own Container's; our stacks come from another pi-tui copy.
  const hostMouse = function hostContainerMouse() { return { handled: true }; };
  let layoutRoot: any = { layoutType: "hstack", handleMouse: hostMouse, render: (width: number) => [`root-${width}`] };
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 20 },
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
        f(tui, {}, {}, resolve);
        o.onHandle?.({ isFocused: () => false, unfocus() {} });
      });
    },
  };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: () => [] });
  expect(tui.layoutRoot.handleMouse).toBe(hostMouse);
  lease.dispose();
});

test("fullscreen: the overlay hides itself through its own options, even when the host shows it without the factory's TUI (Pi-Bolt)", () => {
  let layoutRoot: any = { render: (width: number) => [`root-${width}`] };
  let options: any;
  const tui: any = {
    mode: "fullscreen",
    terminal: { columns: 100, rows: 20 },
    requestRender() {},
    get layoutRoot() { return layoutRoot; },
    setLayoutRoot(next: any) { layoutRoot = next; },
  };
  // The host keeps the overlay options and decides visibility from them alone.
  const ui = { custom(f: any, o: any) { options = o.overlayOptions; return new Promise((resolve) => { f(tui, {}, {}, resolve); }); } };
  const lease = mountColumnLease({ ui: ui as any, side: "right", percent: 25, sidebar: (width) => ["side".padEnd(width, ".")] });
  expect(options.visible()).toBe(false);
  lease.dispose();
  expect(options.visible()).toBe(true);
});
