import { expect, test } from "bun:test";
import { abortableUi } from "../src/abort";

function fakeUi() {
  const calls: string[] = [];
  const opts: any[] = [];
  const controller = new AbortController();
  const ui = {
    select: async (_title: string, _items: string[], options?: any) => (calls.push("select"), opts.push(options), "picked"),
    input: async (_title: string, _initial: string, options?: any) => (calls.push("input"), opts.push(options), "typed"),
    custom: async <T>(factory: any): Promise<T> => {
      calls.push("custom");
      return new Promise<T>((resolve) => {
        factory(
          { terminal: { rows: 24, columns: 80 } },
          { fg: (_c: string, t: string) => t, bold: (t: string) => t },
          { matches: () => false },
          resolve,
        );
      });
    },
  };
  return { ui, calls, opts, controller };
}

test("passes the abort signal to select and input", async () => {
  const { ui, calls, opts, controller } = fakeUi();
  const wrapped = abortableUi(ui as any, controller.signal);
  await wrapped.select("title", ["a"], { timeout: 5 } as any);
  await wrapped.input("title", "initial", {} as any);
  expect(calls).toEqual(["select", "input"]);
  expect(opts).toHaveLength(2);
  expect(opts[0].signal).toBe(controller.signal);
  expect(opts[0].timeout).toBe(5);
  expect(opts[1].signal).toBe(controller.signal);
});

test("an already aborted signal resolves a custom dialog immediately", async () => {
  const { ui, controller } = fakeUi();
  controller.abort();
  const wrapped = abortableUi(ui as any, controller.signal);
  const result = await wrapped.custom(() => ({ render: () => ["x"], invalidate() {} }) as any);
  expect(result).toBeUndefined();
});

test("aborting while a custom dialog is open closes it with undefined", async () => {
  const { ui, controller } = fakeUi();
  const wrapped = abortableUi(ui as any, controller.signal);
  const pending = wrapped.custom(() => ({ render: () => ["x"], invalidate() {} }) as any);
  controller.abort();
  expect(await pending).toBeUndefined();
});
