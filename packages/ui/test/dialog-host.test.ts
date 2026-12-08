import { publishLease } from "../src/pane/adapter";
import { describe, expect, test } from "bun:test";
import { centeredOptions, mountDialog, resolvePlacement } from "../src/dialogs/host";

interface Recorded {
  overlay: boolean | undefined;
  overlayOptions: Record<string, unknown> | undefined;
  blocked: unknown;
  rows: number;
  columns: number;
}

function fakeUi(rows = 24, columns = 80) {
  const recorded: Recorded = { overlay: undefined, overlayOptions: undefined, blocked: undefined, rows: 0, columns: 0 };
  const ui = {
    custom<T>(factory: (tui: any, theme: any, keys: any, done: (value: T) => void) => any, options?: any): Promise<T> {
      recorded.overlay = options?.overlay;
      recorded.overlayOptions = options?.overlayOptions;
      recorded.blocked = options?.blocked;
      const tui = { terminal: { rows, columns }, requestRender() {} };
      return new Promise<T>((resolve) => {
        const component = factory(tui, { fg: (_c: string, t: string) => t, bold: (t: string) => t }, { matches: () => false }, resolve);
        const result = { rows: tui.terminal.rows, columns: tui.terminal.columns };
        recorded.rows = result.rows;
        recorded.columns = result.columns;
        queueMicrotask(() => resolve("ok" as T));
        void component;
      });
    },
  };
  return { ui, recorded };
}

const factory = () => ({
  render: () => ["dialog"],
  invalidate() {},
});

describe("resolvePlacement", () => {
  test("keeps explicit placements", () => {
    expect(resolvePlacement("inline", { rows: 10, columns: 80 }, 20)).toBe("inline");
    expect(resolvePlacement("centered", { rows: 50, columns: 200 }, 5)).toBe("centered");
  });

  test("auto prefers inline when the dialog fits above the composer", () => {
    expect(resolvePlacement("auto", { rows: 40, columns: 120 }, 12)).toBe("inline");
  });

  test("auto falls back to centered when the viewport is too short", () => {
    expect(resolvePlacement("auto", { rows: 14, columns: 80 }, 12)).toBe("centered");
  });
});

describe("mountDialog", () => {
  test("inline is default and forwards blocked status", async () => {
    const { ui, recorded } = fakeUi();
    const result = await mountDialog(ui, factory, {
      blocked: { kind: "question", message: "Waiting for your answer" },
    });
    expect(result).toBe("ok");
    expect(recorded.overlay).toBeUndefined();
    expect(recorded.blocked).toEqual({ kind: "question", message: "Waiting for your answer" });
  });

  test("centered uses the hub overlay geometry", async () => {
    publishLease(undefined);
    const { ui, recorded } = fakeUi();
    await mountDialog(ui, factory, { placement: "centered" });
    expect(recorded.overlay).toBe(true);
    expect(recorded.overlayOptions()).toEqual({ width: "98%", maxHeight: "95%", margin: 1, anchor: "center" });
  });

  test("with a sidebar mounted, centered dialogs center in the main column instead of covering it", () => {
    publishLease({ side: "right", columns: () => 40 });
    try {
      expect(centeredOptions(160)).toMatchObject({ width: 118, offsetX: -20, anchor: "center" });
      publishLease({ side: "left", columns: () => 40 });
      expect(centeredOptions(160)).toMatchObject({ width: 118, offsetX: 20 });
    } finally {
      publishLease(undefined);
    }
    expect(centeredOptions(160)).toEqual({ width: "98%", maxHeight: "95%", margin: 1, anchor: "center" });
  });

  test("auto resolves from the supplied viewport", async () => {
    const inline = fakeUi(40, 120);
    await mountDialog(inline.ui, factory, { placement: "auto", viewport: { rows: 40, columns: 120 }, minHeight: 10 });
    expect(inline.recorded.overlay).toBeUndefined();

    const centered = fakeUi(14, 80);
    await mountDialog(centered.ui, factory, { placement: "auto", viewport: { rows: 14, columns: 80 }, minHeight: 10 });
    expect(centered.recorded.overlay).toBe(true);
  });

  test("auto without a viewport reads the terminal size", async () => {
    const { ui, recorded } = fakeUi(30, 100);
    await mountDialog(ui, factory, { placement: "auto", minHeight: 8 });
    expect(recorded.overlay).toBeUndefined();
  });

  test("does not pass overlay options for inline dialogs", async () => {
    const { ui, recorded } = fakeUi();
    await mountDialog(ui, factory, { placement: "inline" });
    expect(recorded.overlayOptions).toBeUndefined();
  });
});

describe("mountDialog abort", () => {
  test("aborting an open dialog closes it with undefined and ignores a later reply", async () => {
    const controller = new AbortController();
    let done: ((value: string) => void) | undefined;
    const closes: unknown[] = [];
    const ui = {
      custom<T>(f: (tui: any, theme: any, keys: any, d: (value: T) => void) => any): Promise<T> {
        return new Promise<T>((resolve) => {
          f({ terminal: { rows: 24, columns: 80 } }, {}, {}, (value: T) => {
            closes.push(value);
            resolve(value);
          });
        });
      },
    };
    const pending = mountDialog<string>(ui, (_t, _th, _k, d) => {
      done = d;
      return factory();
    }, { signal: controller.signal });
    controller.abort();
    expect(await pending).toBeUndefined();
    done?.("late");
    expect(closes).toEqual([undefined]);
  });

  test("an already aborted signal never mounts the dialog", async () => {
    const controller = new AbortController();
    controller.abort();
    let mounted = false;
    const ui = {
      custom<T>(): Promise<T> {
        mounted = true;
        return new Promise<T>(() => {});
      },
    };
    expect(await mountDialog<string>(ui, factory as any, { signal: controller.signal })).toBeUndefined();
    expect(mounted).toBe(false);
  });

  test("a reply before abort still resolves normally", async () => {
    const controller = new AbortController();
    const { ui } = fakeUi();
    expect(await mountDialog<string>(ui, factory as any, { signal: controller.signal })).toBe("ok");
    controller.abort();
  });
});
