import { expect, test } from "bun:test";
import { diffAppearance } from "../src/transcript/diff-config.ts";

test("system palette takes Pi's own theme colors and appearance when Pi reports them", () => {
  const rgb = (r: number, g: number, b: number) => ({ kind: "rgb", r, g, b });
  const colors = { text: rgb(20, 20, 20), toolPendingBg: rgb(240, 240, 240), toolDiffAdded: rgb(0, 128, 0), toolDiffRemoved: rgb(200, 0, 0), muted: rgb(120, 120, 120), border: rgb(180, 180, 180), accent: rgb(0, 0, 200) };
  const config = diffAppearance("system", { name: "system", appearance: "light", colors });
  expect(config.theme).toBe("github-light");
  expect(config.colors.contextBg).toBe("#f0f0f0");
  expect(config.colors.fg).toBe("#141414");
  // Without concrete colors (older Pi) the appearance still picks the light fallback.
  expect(diffAppearance("system", { name: "system", appearance: "light" }).colors.contextBg).not.toBe(config.colors.contextBg);
  expect(diffAppearance("system", { name: "system", appearance: "light" }).theme).toBe("github-light");
});
