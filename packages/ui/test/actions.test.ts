import { expect, test } from "bun:test";
import { createActionRegistry, createFocusLease } from "../src/input/actions";

test("actions are registered with defaults and resolved by key", () => {
  const registry = createActionRegistry();
  registry.register({ id: "sidebar.toggle", defaultKey: "alt+s", run() {} });
  registry.register({ id: "panels.open", defaultKey: "alt+p", run() {} });
  expect(registry.keys()["alt+s"]).toBe("sidebar.toggle");
  expect(registry.resolve("alt+s")?.id).toBe("sidebar.toggle");
  expect(registry.resolve("nope")).toBeUndefined();
});

test("a conflicting binding is reported and not applied", () => {
  const registry = createActionRegistry();
  registry.register({ id: "a", defaultKey: "alt+s", run() {} });
  registry.register({ id: "b", defaultKey: "alt+p", run() {} });
  expect(registry.bind("b", "alt+s")).toEqual({ ok: false, conflict: "a" });
  expect(registry.keys()["alt+s"]).toBe("a");
  expect(registry.conflicts()).toEqual([{ key: "alt+s", owners: ["a", "b"] }]);
});

test("rebinding the same action to its own key is allowed", () => {
  const registry = createActionRegistry();
  registry.register({ id: "a", defaultKey: "alt+s", run() {} });
  expect(registry.bind("a", "alt+s")).toEqual({ ok: true });
  expect(registry.bind("a", "alt+x")).toEqual({ ok: true });
  expect(registry.keys()["alt+x"]).toBe("a");
  expect(registry.keys()["alt+s"]).toBeUndefined();
});

test("every action has a keyboard path and mouse actions reuse the same id", () => {
  const registry = createActionRegistry();
  registry.register({ id: "row.open", defaultKey: "enter", mouse: { row: 1 }, run() {} });
  const actions = registry.actions();
  expect(actions[0]?.defaultKey).toBe("enter");
  expect(registry.byId("row.open")?.mouse).toEqual({ row: 1 });
});

test("the focus lease has one owner and honors priority", () => {
  const lease = createFocusLease();
  expect(lease.acquire("sidebar", 1)).toBe(true);
  expect(lease.owner()).toBe("sidebar");
  expect(lease.acquire("sidebar", 1)).toBe(true);
  expect(lease.acquire("composer", 1)).toBe(false);
  expect(lease.acquire("dialog", 10)).toBe(true);
  expect(lease.owner()).toBe("dialog");
  lease.release("sidebar");
  expect(lease.owner()).toBe("dialog");
  lease.release("dialog");
  expect(lease.owner()).toBeUndefined();
  expect(lease.acquire("composer", 1)).toBe(true);
});

test("releasing a foreign owner does nothing", () => {
  const lease = createFocusLease();
  lease.acquire("sidebar", 1);
  lease.release("other");
  expect(lease.owner()).toBe("sidebar");
});
