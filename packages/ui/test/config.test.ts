import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_UI_CONFIG, loadUiConfig, parseUiConfig, saveUiConfig } from "../src/config";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-ui-config-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

test("the sidebar is on the right by default", () => {
  expect(DEFAULT_UI_CONFIG.side).toBe("right");
  expect(DEFAULT_UI_CONFIG.pane).toBe("column");
  expect(DEFAULT_UI_CONFIG.mode).toBe("full");
  expect(parseUiConfig(undefined)).toEqual(DEFAULT_UI_CONFIG);
});

test("side, width and mode are validated", () => {
  const config = parseUiConfig({ side: "left", width: 30, mode: "wide" });
  expect(config).toMatchObject({ side: "left", width: 30, mode: "wide" });
  expect(() => parseUiConfig({ side: "top" })).toThrow(/ui config/);
  expect(() => parseUiConfig({ width: 5 })).toThrow(/width/);
  expect(() => parseUiConfig({ width: 80 })).toThrow(/width/);
  expect(() => parseUiConfig({ mode: "zoom" })).toThrow(/mode/);
  expect(parseUiConfig({ pane: "column" }).pane).toBe("column");
  expect(() => parseUiConfig({ pane: "floating" })).toThrow(/pane/);
  expect(() => parseUiConfig({ sidebarStyle: "rounded" })).toThrow(/sidebarStyle/);
  expect(parseUiConfig({ sidebarStyle: "boxed" }).sidebarStyle).toBe("boxed");
});

test("the side choice survives save and load", () => {
  saveUiConfig({ ...DEFAULT_UI_CONFIG, side: "left" });
  expect(loadUiConfig().side).toBe("left");
});
