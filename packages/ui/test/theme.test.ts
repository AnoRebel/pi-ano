import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { createThemePicker, effectivePalette, isPaletteId, listPalettes, paletteColors, resolveTheme } from "../src/theme/palettes";
import { catalogEntry, counterpart, THEME_CATALOG, themePair } from "../src/theme/catalog";
import { applyPiTheme, backgroundAppearance, colorFgBgAppearance, detectTerminalAppearance, followTerminal, persistThemeSetting } from "../src/theme/pi-theme";
import { browserItems, ThemeBrowser } from "../src/theme/browser";
import { createThemeController } from "../src/theme/controller";
import { parseUiConfig } from "../src/config";
import { THEMES_DIR, themeFiles } from "../../../scripts/build-themes";
// Pi's own validator (not exported from the package root); the file path skips the exports map.
import { validateThemeJson } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme-schema.js";

const system = { fg: (role: string, text: string) => `sys:${role}:${text}` };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-theme-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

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

test("the committed theme files match the catalog (run `bun run themes` after editing it)", () => {
  const expected = themeFiles();
  expect(readdirSync(THEMES_DIR).sort()).toEqual([...expected.keys()].sort());
  for (const [name, text] of expected) expect(readFileSync(join(THEMES_DIR, name), "utf8")).toBe(text);
  expect(expected.get("CREDITS.md")).toContain("Catppuccin");
  expect(expected.get("CREDITS.md")).toContain("pi-slate");
});

test("every catalog theme passes Pi's theme schema and has a unique ano- name", () => {
  expect(THEME_CATALOG.length).toBe(63);
  expect(new Set(THEME_CATALOG.map((item) => item.name)).size).toBe(THEME_CATALOG.length);
  for (const item of THEME_CATALOG) {
    expect(item.name.startsWith("ano-")).toBe(true);
    expect(() => validateThemeJson(item.name, item.json)).not.toThrow();
    for (const value of Object.values(item.json.colors)) expect(item.json.vars[value]).toMatch(/^#[0-9a-f]{6}$/);
  }
});

test("light/dark siblings: Latte pairs with Mocha, single-appearance themes fall back to Latte", () => {
  expect(counterpart("ano-catppuccin-mocha-blue", "light")).toBe("ano-catppuccin-latte-blue");
  expect(counterpart("ano-catppuccin-latte-blue", "dark")).toBe("ano-catppuccin-mocha-blue");
  expect(counterpart("ano-catppuccin-frappe-teal", "dark")).toBe("ano-catppuccin-frappe-teal");
  expect(counterpart("ano-catppuccin-mocha-quiet", "light")).toBe("ano-catppuccin-latte-default");
  expect(themePair("ano-tokyo-night")).toBe("ano-catppuccin-latte-default/ano-tokyo-night");
  for (const item of THEME_CATALOG) {
    for (const side of ["light", "dark"] as const) expect(catalogEntry(counterpart(item.name, side))?.appearance).toBe(side);
  }
});

test("catalog themes are palettes; the sidebar takes their colors and their light/dark sibling", () => {
  expect(isPaletteId("ano-tokyo-night")).toBe(true);
  expect(isPaletteId("dracula")).toBe(false);
  expect(paletteColors("ano-catppuccin-mocha-blue")).toMatchObject({ accent: "#89b4fa", bg: "#1e1e2e", text: "#cdd6f4" });
  expect(effectivePalette("ano-catppuccin-mocha-blue", "light")).toBe("ano-catppuccin-latte-blue");
  expect(effectivePalette("catppuccin-mocha", "light")).toBe("catppuccin-latte");
  expect(effectivePalette("tokyo-night", "dark")).toBe("tokyo-night");
  expect(effectivePalette("system", "light")).toBe("system");
  let id = "ano-catppuccin-mocha-red";
  const live = resolveTheme(system, () => id);
  const before = live.fg("accent", "x");
  id = "ano-catppuccin-latte-red";
  expect(live.fg("accent", "x")).not.toBe(before);
  expect(parseUiConfig({ palette: "ano-black-metal", appearance: "light" })).toMatchObject({ palette: "ano-black-metal", appearance: "light" });
  expect(() => parseUiConfig({ appearance: "dim" })).toThrow(/appearance/);
});

test("appearance detection: background, COLORFGBG, then dark", async () => {
  expect(backgroundAppearance({ r: 30, g: 30, b: 46 })).toBe("dark");
  expect(backgroundAppearance({ r: 239, g: 241, b: 245 })).toBe("light");
  expect(backgroundAppearance({ r: 128, g: 128, b: 128 }, { r: 0, g: 0, b: 0 })).toBe("light");
  expect(colorFgBgAppearance({ COLORFGBG: "0;15" })).toBe("light");
  expect(colorFgBgAppearance({ COLORFGBG: "15;default;8" })).toBe("dark");
  expect(colorFgBgAppearance({ COLORFGBG: "15;default" })).toBeUndefined();
  expect(await detectTerminalAppearance(undefined, undefined, {})).toBe("dark");
  expect(await detectTerminalAppearance(undefined, "light", {})).toBe("light");
  const tui = { queryTerminalColors: async () => ({ background: { r: 250, g: 250, b: 250 } }) };
  expect(await detectTerminalAppearance(tui, "dark", {})).toBe("light");
  const silent = { queryTerminalColors: async () => ({}) };
  expect(await detectTerminalAppearance(silent, undefined, { COLORFGBG: "0;7" })).toBe("light");
});

test("following the terminal: reports trigger a fresh detection; hosts without reports opt out", async () => {
  expect(followTerminal({}, () => {})).toBeUndefined();
  let listener: ((scheme: "light" | "dark") => void) | undefined;
  let notifications = false;
  const seen: string[] = [];
  const tui = {
    onTerminalColorSchemeChange: (next: typeof listener) => ((listener = next), () => (listener = undefined)),
    setTerminalColorSchemeNotifications: (on: boolean) => (notifications = on),
    queryTerminalColors: async () => ({}),
  };
  const stop = followTerminal(tui, (appearance) => seen.push(appearance));
  expect(notifications).toBe(true);
  listener?.("light");
  await Bun.sleep(1);
  expect(seen).toEqual(["light"]);
  stop?.();
  expect(listener).toBeUndefined();
});

test("Pi's theme setting is written through Pi's SettingsManager in the temp agent dir, and can be reverted", async () => {
  const create = (cwd: string) => SettingsManager.create(cwd, dir);
  expect(await persistThemeSetting(dir, "ano-catppuccin-latte-blue/ano-catppuccin-mocha-blue", create)).toBe(true);
  const settings = () => JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
  expect(settings().theme).toBe("ano-catppuccin-latte-blue/ano-catppuccin-mocha-blue");
  expect(await persistThemeSetting(dir, "system", create)).toBe(true);
  expect(settings().theme).toBe("system");
  // The default factory is Pi's SettingsManager.create(cwd), which resolves PI_CODING_AGENT_DIR.
  expect(await persistThemeSetting(dir, "ano-tokyo-night")).toBe(true);
  expect(settings().theme).toBe("ano-tokyo-night");
});

function fakeUi() {
  const calls: unknown[] = [];
  const ui = {
    theme: { name: "system", appearance: "dark" as const },
    getTheme: (name: string) => (name.startsWith("ano-") || name === "system" ? { name } : undefined),
    setTheme(theme: unknown) {
      calls.push(theme);
      if (typeof theme === "object") ui.theme = { ...(theme as { name: string }), appearance: (theme as { name: string }).name.includes("latte") ? "light" : "dark" } as never;
      return { success: true };
    },
  };
  return { ui, calls };
}

test("applying a theme: pinned sides save the name through Pi; auto saves the pair and shows an unsaved instance", async () => {
  const create = (cwd: string) => SettingsManager.create(cwd, dir);
  const pinned = fakeUi();
  expect(await applyPiTheme(pinned.ui, dir, "ano-catppuccin-mocha-blue", "light", "dark", create)).toMatchObject({ ok: true, shown: "ano-catppuccin-latte-blue", saved: "ano-catppuccin-latte-blue" });
  expect(pinned.calls).toEqual(["ano-catppuccin-latte-blue"]);

  const auto = fakeUi();
  const result = await applyPiTheme(auto.ui, dir, "ano-catppuccin-mocha-blue", "auto", "light", create);
  expect(result).toMatchObject({ ok: true, shown: "ano-catppuccin-latte-blue", saved: "ano-catppuccin-latte-blue/ano-catppuccin-mocha-blue" });
  expect(auto.calls).toEqual([{ name: "ano-catppuccin-latte-blue" }]);
  expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).theme).toBe("ano-catppuccin-latte-blue/ano-catppuccin-mocha-blue");

  const restore = fakeUi();
  expect(await applyPiTheme(restore.ui, dir, "system", "auto", "dark", create)).toMatchObject({ ok: true, saved: "system" });
  expect(restore.calls).toEqual(["system"]);
  expect((await applyPiTheme({}, dir, "system", "auto", "dark", create)).ok).toBe(false);
});

const keys = { up: "\x1b[A", down: "\x1b[B", enter: "\r", escape: "\x1b" };

test("the browser previews on move, filters by typing, keeps on enter", () => {
  expect(browserItems()[0]?.value).toBe("system");
  const previews: string[] = [];
  let result: string | undefined = "unset";
  const browser = new ThemeBrowser({
    theme: system, rows: 8, initial: "ano-catppuccin-mocha-blue",
    preview: (name) => (previews.push(name), undefined), done: (name) => (result = name), requestRender: () => {},
  });
  expect(browser.selected()).toBe("ano-catppuccin-mocha-blue");
  browser.handleInput(keys.down);
  expect(previews).toEqual(["ano-catppuccin-mocha-lavender"]);
  for (const ch of "tokyo") browser.handleInput(ch);
  expect(browser.selected()).toBe("ano-tokyo-night");
  expect(previews.at(-1)).toBe("ano-tokyo-night");
  const lines = browser.render(40);
  expect(lines.join("\n")).toContain("filter: tokyo");
  browser.handleInput(keys.enter);
  expect(result).toBe("ano-tokyo-night");
});

test("the browser restores the original theme on escape and saves the pair on enter", async () => {
  const create = (cwd: string) => SettingsManager.create(cwd, dir);
  let config = { palette: "catppuccin-mocha", appearance: "auto" as const };
  const controller = createThemeController({ read: () => config, write: (patch) => (config = { ...config, ...patch } as typeof config), refresh: () => {}, settings: create });
  const notices: string[] = [];
  const run = async (input: string[]) => {
    const { ui, calls } = fakeUi();
    ui.theme = { name: "ano-tokyo-night", appearance: "dark" };
    const ctx: any = {
      mode: "tui", cwd: dir,
      ui: Object.assign(ui, {
        notify: (message: string) => notices.push(message),
        custom: (factory: Function) => new Promise((resolve) => {
          const component = factory({ terminal: { rows: 30 }, requestRender() {} }, system, {}, resolve);
          for (const data of input) component.handleInput(data);
        }),
      }),
    };
    const kept = await controller.browse(ctx);
    return { kept, calls };
  };

  const cancelled = await run([keys.down, keys.escape]);
  expect(cancelled.kept).toBeUndefined();
  expect(cancelled.calls.at(-1)).toEqual({ name: "ano-tokyo-night" });
  expect(config.palette).toBe("catppuccin-mocha");

  const kept = await run([keys.down, keys.enter]);
  expect(kept.kept).toBe("ano-catppuccin-latte-rosewater");
  expect(config.palette).toBe("ano-catppuccin-latte-rosewater");
  expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).theme).toBe("ano-catppuccin-latte-rosewater/ano-catppuccin-mocha-rosewater");
  expect(notices).toEqual([]);
});
