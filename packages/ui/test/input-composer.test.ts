import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { Editor } from "@earendil-works/pi-tui";
import { DEFAULT_UI_CONFIG, parseUiConfig, saveUiConfig } from "../src/config";
import ui from "../src/extension";
import { decorateComposer, paintImageTokenAtCaret, type ComposerSource } from "../src/input/composer";
import { ComposerSelectionController } from "../src/input/composer-selection";
import { createEditorFeatures } from "../src/input/editor-features";
import { createImageShelf, textPositionAt } from "../src/input/image-shelf";
import { createImageTokens, patchEditor, type ImagePeek } from "../src/input/image-tokens";
import { applyLayoutPreset, shelfImageRows, slateRailColumns } from "../src/layout/presets";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-ui-input-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const fakeTui = () => ({ requestRender() {}, terminal: { rows: 40, columns: 80 } });
const newEditor = (text = "") => {
  const theme = { borderColor: (s: string) => s, selectList: { selectedPrefix: (s: string) => s, selectedText: (s: string) => s, description: (s: string) => s, scrollInfo: (s: string) => s, noMatch: (s: string) => s } };
  const editor = new Editor(fakeTui() as never, theme as never);
  editor.focused = true;
  if (text) editor.setText(text);
  return editor;
};
const plain = (lines: string[]) => lines.map((line) => stripVTControlCharacters(line).replace(/\x1b_[^\x07]*\x07/g, ""));
const source = (over: Partial<ComposerSource> = {}): (() => ComposerSource) => () => ({ project: "pi-ano", model: "opus", thinking: "high", density: "comfortable", ...over });

test("defaults: composer and selection off, shelf on, hover off, workbench layout", () => {
  expect(DEFAULT_UI_CONFIG).toMatchObject({ composer: "off", composerSelection: false, imageShelf: true, imageHover: false, layout: "workbench" });
  expect(parseUiConfig({ composer: "compact", layout: "slate", imageHover: true })).toMatchObject({ composer: "compact", layout: "slate", imageHover: true });
  expect(() => parseUiConfig({ composer: "fancy" })).toThrow(/composer/);
  expect(() => parseUiConfig({ layout: "grid" })).toThrow(/layout/);
  expect(() => parseUiConfig({ imageShelf: "yes" })).toThrow(/imageShelf/);
});

test("layout presets adjust only the mode and width", () => {
  const base = { mode: "full" as const, percent: 24, columns: 120, rows: 24 };
  expect(applyLayoutPreset({ ...base, preset: "workbench" })).toEqual({ mode: "full", percent: 24 });
  // quiet: under 30 rows or 100 columns the rail goes
  expect(applyLayoutPreset({ ...base, preset: "quiet" }).mode).toBe("focused");
  expect(applyLayoutPreset({ ...base, preset: "quiet", columns: 90, rows: 50 }).mode).toBe("focused");
  expect(applyLayoutPreset({ ...base, preset: "quiet", rows: 50 })).toEqual({ mode: "full", percent: 24 });
  // slate: 20% of the terminal, 28 to 40 columns
  expect(slateRailColumns(120)).toBe(28);
  expect(slateRailColumns(300)).toBe(40);
  expect(applyLayoutPreset({ ...base, preset: "slate", columns: 200, rows: 50 })).toEqual({ mode: "full", percent: 20 });
  expect(applyLayoutPreset({ ...base, preset: "slate", columns: 120, rows: 50 }).percent).toBe(23);
  expect(applyLayoutPreset({ ...base, preset: "slate", mode: "wide", percent: 40, columns: 300, rows: 50 })).toEqual({ mode: "wide", percent: 40 });
  expect(shelfImageRows(10)).toBe(4);
  expect(shelfImageRows(100)).toBe(10);
});

test("the composer frames the mounted editor and restores it", () => {
  const editor = newEditor("hello");
  const before = plain(editor.render(60));
  const restore = decorateComposer(editor as never, source());
  const framed = plain(editor.render(60));
  expect(framed[0]?.startsWith("┌")).toBe(true);
  expect(framed[0]?.endsWith("┐")).toBe(true);
  expect(framed[1]?.startsWith("│ › hello")).toBe(true);
  expect(framed[1]?.endsWith("│")).toBe(true);
  expect(framed.at(-1)).toContain("pi-ano");
  expect(framed.at(-1)?.startsWith("└")).toBe(true);
  expect(framed.length).toBeGreaterThanOrEqual(4);
  expect(framed.every((line) => line.length === 60)).toBe(true);
  // Text and editing stay the editor's own (prompt-stash and clipboard read them through Pi).
  expect(editor.getText()).toBe("hello");
  editor.handleInput("!");
  expect(editor.getText()).toBe("hello!");
  restore();
  expect(Object.hasOwn(editor, "render")).toBe(false);
  expect(editor.getPaddingX()).toBe(0);
  expect(plain(editor.render(60))[0]).toBe(before[0]!);
});

test("compact density drops the prompt mark; wide labels show the model and thinking", () => {
  const editor = newEditor("x");
  decorateComposer(editor as never, source({ density: "compact" }));
  const lines = plain(editor.render(100));
  expect(lines[1]?.startsWith("│ x")).toBe(true);
  expect(lines.at(-1)).toContain("opus · high");
  expect(plain(editor.render(50)).at(-1)).not.toContain("opus");
});

test("an editor without border hooks is left alone", () => {
  const thing = { render: () => ["a"] };
  const restore = decorateComposer(thing as never, source());
  expect(thing.render()).toEqual(["a"]);
  restore();
});

test("the caret's image token is painted as one object", () => {
  const line = "see \x1b_pi:fc\x07[\x1b_pi:/fc\x07image-2] now";
  expect(paintImageTokenAtCaret(line)).toContain("\x1b[7m[image-2]\x1b[27m");
  expect(paintImageTokenAtCaret("plain")).toBe("plain");
});

test("selection: Ctrl+A selects, Ctrl+C copies, Backspace clears, and dispose restores", () => {
  const editor = newEditor("hello world");
  const copied: string[] = [];
  const selection = new ComposerSelectionController();
  selection.attach(editor as never, { copy: (text) => void copied.push(text) });
  editor.handleInput("\x03");
  expect(copied).toEqual(["hello world"]);
  expect(editor.getText()).toBe("hello world");
  editor.handleInput("\x01");
  expect(editor.render(40).some((line) => line.includes("\x1b[7m"))).toBe(true);
  editor.handleInput("\x7f");
  expect(editor.getText()).toBe("");
  selection.dispose();
  expect(editor.handleInput).toBe(Editor.prototype.handleInput);
});

test("select-all then Backspace clears a prompt with an image token (selection is outermost)", () => {
  const editor = newEditor("look [image-1]");
  const restore = patchEditor(editor as never, new Map([["1", "/tmp/x.png"]]), () => {});
  const features = createEditorFeatures({ composer: source(), selection: {} });
  features.sync({ children: [editor] });
  editor.handleInput("\x01");
  editor.handleInput("\x7f");
  expect(editor.getText()).toBe("");
  features.dispose();
  restore();
});

test("the pointer maps to a text position and hover reports the token under it", () => {
  const editor = newEditor("see [image-1] here");
  editor.render(60);
  expect(textPositionAt(editor as never, 5, 1, 60)).toEqual({ line: 0, col: 5 });
  expect(textPositionAt(editor as never, 5, 0, 60)).toBeUndefined();
  const hovered: (string | undefined)[] = [];
  const restore = patchEditor(editor as never, new Map(), () => {}, (number) => hovered.push(number));
  editor.handleMouse({ type: "move", x: 6, y: 1, width: 60 } as never);
  editor.handleMouse({ type: "move", x: 16, y: 1, width: 60 } as never);
  expect(hovered).toEqual(["1", undefined]);
  restore();
});

test("hover peeks a token without moving the caret, and typing returns the peek to the caret", () => {
  const png = join(dir, "shot.png");
  // 1x1 PNG
  writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
  const editor = newEditor();
  let changes = 0;
  const tokens = createImageTokens(() => changes++, { hover: true });
  tokens.sync({ children: [editor] });
  editor.insertTextAtCursor(`${png} `);
  expect(editor.getText()).toBe("[image-1]");
  editor.insertTextAtCursor(" and more");
  editor.render(60);
  expect(tokens.peek()).toBeUndefined();
  editor.handleMouse({ type: "move", x: 2, y: 1, width: 60 } as never);
  expect(tokens.peek()?.number).toBe("1");
  expect(tokens.peek()?.image?.mimeType).toBe("image/png");
  editor.handleInput("a");
  expect(tokens.peek()).toBeUndefined();
  expect(changes).toBeGreaterThan(0);
  tokens.dispose();
});

test("the shelf shows the peek with [open] [copy] and routes clicks", () => {
  let peek: ImagePeek | undefined;
  const calls: string[] = [];
  const shelf = createImageShelf(() => peek, { open: (path) => calls.push(`open ${path}`), copy: (path) => calls.push(`copy ${path}`) }, {}, () => 40);
  expect(shelf.render(80)).toEqual([]);
  peek = { number: "1", path: "/tmp/a.png", lines: () => ["[image-1] · File", "[PNG 1x1 a.png]", "/tmp"] };
  const [header] = shelf.render(80);
  expect(header).toContain("[image-1] · File · [PNG 1x1 a.png]");
  expect(header?.endsWith("[open] [copy]")).toBe(true);
  const open = header!.indexOf("[open]");
  expect(shelf.handleMouse({ type: "press", button: "left", x: open + 1, y: 0 })).toEqual({ handled: true, render: false });
  shelf.handleMouse({ type: "press", button: "left", x: open + 8, y: 0 });
  expect(shelf.handleMouse({ type: "press", button: "left", x: 0, y: 0 })).toBeUndefined();
  expect(calls).toEqual(["open /tmp/a.png", "copy /tmp/a.png"]);
});

test("with the composer on, the extension frames the editor it finds after start", async () => {
  saveUiConfig({ ...DEFAULT_UI_CONFIG, composer: "comfortable", pane: "widget", mode: "focused" });
  const handlers = new Map<string, Function>();
  const widgets = new Map<string, unknown>();
  const pi: any = {
    events: { on: () => () => {}, emit() {} },
    on: (name: string, handler: Function) => handlers.set(name, handler),
    registerCommand() {},
    getActiveTools: () => [],
    getAllTools: () => [],
    getThinkingLevel: () => "medium",
  };
  const ctx: any = {
    hasUI: true, mode: "tui", cwd: "/work/demo", model: { id: "m1" },
    ui: { notify() {}, setStatus() {}, setWidget: (key: string, value: unknown) => widgets.set(key, value), onTerminalInput: () => () => {} },
    sessionManager: { getSessionId: () => "s" },
  };
  ui(pi);
  handlers.get("session_start")!({}, ctx);
  const editor = newEditor("hi");
  const status = widgets.get("pi-ano-status") as (tui: unknown) => unknown;
  status({ ...fakeTui(), children: [editor] });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const lines = plain(editor.render(80));
  expect(lines[0]?.startsWith("┌")).toBe(true);
  expect(lines.at(-1)).toContain("demo");
  expect(lines.at(-1)).toContain("m1 · medium");
  expect(typeof widgets.get("pi-ano-image-shelf")).toBe("function");
  handlers.get("session_shutdown")!({}, ctx);
  expect(Object.hasOwn(editor, "render")).toBe(false);
});
