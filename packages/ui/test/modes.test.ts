import { expect, test } from "bun:test";
import { createDrawer, resolveMode } from "../src/modes";

test("mode A is the default and follows the terminal width", () => {
  expect(resolveMode({ columns: 120, configured: "auto" })).toBe("full");
  expect(resolveMode({ columns: 80, configured: "auto" })).toBe("focused");
  expect(resolveMode({ columns: 200, configured: "auto" })).toBe("full");
  expect(resolveMode({ columns: 250, configured: "auto" })).toBe("wide");
});

test("an explicit mode wins over the automatic choice", () => {
  expect(resolveMode({ columns: 250, configured: "focused" })).toBe("focused");
  expect(resolveMode({ columns: 80, configured: "full" })).toBe("full");
});

test("a pin overrides both", () => {
  expect(resolveMode({ columns: 80, configured: "auto", pinned: "full" })).toBe("full");
  expect(resolveMode({ columns: 250, configured: "auto", pinned: "focused" })).toBe("focused");
  expect(resolveMode({ columns: 250, configured: "auto", pinned: null })).toBe("wide");
});

test("the drawer opens, selects by number and pins", () => {
  const drawer = createDrawer(["activity", "context", "todos", "subagents", "tools"]);
  expect(drawer.visible()).toBe(false);
  drawer.toggle();
  expect(drawer.visible()).toBe(true);
  expect(drawer.selected()).toBe("activity");

  drawer.move(1);
  expect(drawer.selected()).toBe("context");
  drawer.jump(4);
  expect(drawer.selected()).toBe("subagents");
  drawer.jump(99);

  expect(drawer.pin()).toBe("subagents");
  expect(drawer.visible()).toBe(false);
});

test("closing the drawer keeps the pinned mode independent", () => {
  const drawer = createDrawer(["activity"], { pinned: "focused" });
  drawer.open();
  drawer.close();
  expect(drawer.visible()).toBe(false);
  expect(drawer.pinned()).toBe("focused");
});

test("selection wraps at both ends", () => {
  const drawer = createDrawer(["a", "b", "c"]);
  drawer.open();
  drawer.move(-1);
  expect(drawer.selected()).toBe("c");
  drawer.move(1);
  expect(drawer.selected()).toBe("a");
});
