import { expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createThemePicker, listPalettes, resolveTheme } from "../src/theme/palettes";
import { findImageTokens, imageActions, previewLabel, renderImageToken } from "../src/media";

const system = { fg: (role: string, text: string) => `sys:${role}:${text}` };

test("the picker lists system plus the ported palettes", () => {
  const ids = listPalettes().map((palette) => palette.id);
  expect(ids).toEqual(["system", "catppuccin-mocha", "catppuccin-latte", "tokyo-night", "black-metal"]);
});

test("system keeps the host theme, palettes map semantic roles", () => {
  expect(resolveTheme(system, "system").fg("accent", "x")).toBe("sys:accent:x");
  const mocha = resolveTheme(system, "catppuccin-mocha");
  const colored = mocha.fg("accent", "x");
  expect(colored).toContain("\u001b[38;2;");
  expect(colored).toContain("x");
  expect(mocha.fg("unknown-role", "y")).toBe("sys:unknown-role:y");
  expect(resolveTheme(system, "missing").fg("accent", "z")).toBe("sys:accent:z");
});

test("the picker cycles and selects known ids only", () => {
  const picker = createThemePicker("catppuccin-mocha");
  expect(picker.current().id).toBe("catppuccin-mocha");
  picker.next();
  picker.previous();
  expect(picker.current().id).toBe("catppuccin-mocha");
  picker.select("nope");
  expect(picker.current().id).toBe("catppuccin-mocha");
  picker.select("tokyo-night");
  expect(picker.current().id).toBe("tokyo-night");
});

test("image tokens are detected without false positives", () => {
  expect(findImageTokens("see [image-1] and [image-22], not images or [image-x]")).toEqual(["[image-1]", "[image-22]"]);
});

test("without graphics the token stays readable and clickable", () => {
  const line = renderImageToken("[image-1]", 80, { graphics: false });
  expect(visibleWidth(line)).toBeLessThanOrEqual(80);
  expect(line).toContain("[image-1]");
  expect(imageActions("[image-1]")).toEqual(["open", "copy"]);
});

test("with graphics the preview is marked as an image", () => {
  expect(renderImageToken("[image-1]", 40, { graphics: true })).toContain("▣");
  expect(previewLabel("layout.png", { width: 1440, height: 900 })).toBe("layout.png · 1440×900");
});
