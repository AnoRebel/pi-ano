import { expect, test } from "bun:test";
import { createThemePicker, listPalettes, resolveTheme } from "../src/theme/palettes";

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
