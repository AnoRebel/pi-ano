import { expect, test } from "bun:test";
import { createSurfaceRegistry, SURFACES } from "../src/surfaces/registry";

test("claims are first-wins and native is the default", () => {
  const registry = createSurfaceRegistry();
  expect(registry.ownerOf("sidebar")).toBeUndefined();
  registry.claim("sidebar", "pi-ano-ui");
  expect(registry.ownerOf("sidebar")).toBe("pi-ano-ui");
  registry.claim("sidebar", "other");
  expect(registry.ownerOf("sidebar")).toBe("pi-ano-ui");
  expect(registry.conflicts()).toEqual([{ surface: "sidebar", owner: "pi-ano-ui", refused: ["other"] }]);
});

test("a configured owner wins over claim order", () => {
  const registry = createSurfaceRegistry({ configured: { sidebar: "slate" } });
  registry.claim("sidebar", "pi-ano-ui");
  expect(registry.ownerOf("sidebar")).toBe("slate");
  expect(registry.conflicts().some((entry) => entry.surface === "sidebar")).toBe(true);
});

test("an owner can release only its own surface", () => {
  const registry = createSurfaceRegistry();
  registry.claim("footer", "pi-ano-ui");
  registry.claim("sidebar", "pi-ano-ui");
  registry.release("footer", "other");
  expect(registry.ownerOf("footer")).toBe("pi-ano-ui");
  registry.release("footer", "pi-ano-ui");
  expect(registry.ownerOf("footer")).toBeUndefined();
});

test("every surface name is registered and starts native", () => {
  const registry = createSurfaceRegistry();
  expect(SURFACES).toEqual(["header", "footer", "editor", "sidebar", "tool-cards", "transcript"]);
  for (const surface of SURFACES) expect(registry.ownerOf(surface)).toBeUndefined();
});

test("disabling an owner restores native surfaces", () => {
  const registry = createSurfaceRegistry();
  for (const surface of SURFACES) registry.claim(surface, "pi-ano-ui");
  registry.disable("pi-ano-ui");
  for (const surface of SURFACES) expect(registry.ownerOf(surface)).toBeUndefined();
});
