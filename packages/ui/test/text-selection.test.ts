import { afterEach, expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { Editor, setKittyProtocolActive } from "@earendil-works/pi-tui";
import { paintColumns } from "../src/input/composer";
import { ComposerSelectionController, mapScreenSelection, type ComposerSelectionOptions } from "../src/input/composer-selection";

const SHIFT_LEFT = "\x1b[1;2D", SHIFT_RIGHT = "\x1b[1;2C", SHIFT_UP = "\x1b[1;2A", SHIFT_DOWN = "\x1b[1;2B";
const CTRL_SHIFT_LEFT = "\x1b[1;6D", SHIFT_HOME = "\x1b[1;2H";
const LEFT = "\x1b[D", RIGHT = "\x1b[C", BACKSPACE = "\x7f", DELETE = "\x1b[3~", UNDO = "\x1f", ESC = "\x1b";

const theme = { borderColor: (s: string) => s, selectList: { selectedPrefix: (s: string) => s, selectedText: (s: string) => s, description: (s: string) => s, scrollInfo: (s: string) => s, noMatch: (s: string) => s } };
const setup = (text: string, options: ComposerSelectionOptions = {}, tui: Record<string, unknown> = {}) => {
  const editor = new Editor(Object.assign(tui, { requestRender() {}, terminal: { rows: 40, columns: 80 } }) as never, theme as never);
  editor.focused = true;
  editor.setText(text);
  editor.render(40);
  // Stands in for Pi's CustomEditor, whose handleInput runs extension shortcuts (misc's Shift+Down).
  const reached: string[] = [];
  editor.handleInput = function (this: Editor, data: string) { reached.push(data); Editor.prototype.handleInput.call(this, data); };
  const selection = new ComposerSelectionController();
  selection.attach(editor as never, options);
  const selected = () => {
    const range = selection.selection;
    if (!range) return undefined;
    const lines = editor.getText().split("\n");
    return range.start.line === range.end.line
      ? lines[range.start.line]!.slice(range.start.col, range.end.col)
      : [lines[range.start.line]!.slice(range.start.col), ...lines.slice(range.start.line + 1, range.end.line), lines[range.end.line]!.slice(0, range.end.col)].join("\n");
  };
  return { editor, selection, selected, reached, keys: (...data: string[]) => { for (const key of data) editor.handleInput(key); } };
};

afterEach(() => setKittyProtocolActive(false));

test("Shift+arrows select by character; Backspace removes exactly the range and undo restores it", () => {
  const { editor, selected, keys } = setup("hello world");
  keys(SHIFT_LEFT, SHIFT_LEFT, SHIFT_LEFT);
  expect(selected()).toBe("rld");
  keys(SHIFT_RIGHT);
  expect(selected()).toBe("ld");
  keys(BACKSPACE);
  expect(editor.getText()).toBe("hello wor");
  expect(selected()).toBeUndefined();
  keys(UNDO);
  expect(editor.getText()).toBe("hello world");
});

test("word and line-edge selection; Delete removes the range", () => {
  const { editor, selected, keys } = setup("hello big world");
  keys(CTRL_SHIFT_LEFT);
  expect(selected()).toBe("world");
  keys("\x1b[1;4D"); // Alt+Shift+Left
  expect(selected()).toBe("big world");
  keys(DELETE);
  expect(editor.getText()).toBe("hello ");
  keys(SHIFT_HOME);
  expect(selected()).toBe("hello ");
});

test("a range spans lines; Shift+Up/Down step a line and stop at the text's edges", () => {
  const { editor, selected, keys } = setup("one\ntwo\nthree");
  keys(SHIFT_UP);
  expect(selected()).toBe("\nthree");
  keys(SHIFT_UP, SHIFT_UP);
  expect(selected()).toBe("one\ntwo\nthree");
  keys(SHIFT_DOWN, SHIFT_DOWN, SHIFT_DOWN);
  expect(selected()).toBeUndefined();
  keys(SHIFT_UP);
  keys(BACKSPACE);
  expect(editor.getText()).toBe("one\ntwo");
});

test("typing, a newline and a paste replace the range", () => {
  const { editor, keys } = setup("hello world");
  keys(SHIFT_LEFT, SHIFT_LEFT, SHIFT_LEFT, SHIFT_LEFT, SHIFT_LEFT, "W");
  expect(editor.getText()).toBe("hello W");
  keys(SHIFT_LEFT, "\x1b[200~there\x1b[201~");
  expect(editor.getText()).toBe("hello there");
  keys(CTRL_SHIFT_LEFT, "\x1b[13;2~");
  expect(editor.getText()).toBe("hello \n");
});

test("a stale range is dropped: when the text changes underneath, nothing is deleted from old offsets", () => {
  const { editor, selected, keys } = setup("hello world");
  keys(SHIFT_HOME);
  expect(selected()).toBe("hello world");
  // Another extension rewrites the buffer without going through setText.
  (editor as any).state = { lines: ["other text"], cursorLine: 0, cursorCol: 10 };
  keys(BACKSPACE);
  expect(editor.getText()).toBe("other tex");
  keys(SHIFT_LEFT);
  editor.setText("replaced");
  expect(selected()).toBeUndefined();
});

test("plain arrows collapse to the matching edge; Esc collapses in place", () => {
  const { editor, selected, keys } = setup("hello world");
  keys(SHIFT_LEFT, SHIFT_LEFT, SHIFT_LEFT, LEFT);
  expect(selected()).toBeUndefined();
  expect(editor.getCursor()).toEqual({ line: 0, col: 8 });
  keys(SHIFT_LEFT, SHIFT_LEFT, RIGHT);
  expect(editor.getCursor()).toEqual({ line: 0, col: 8 });
  keys(SHIFT_RIGHT, ESC);
  expect(selected()).toBeUndefined();
  expect(editor.getText()).toBe("hello world");
  expect(editor.getCursor()).toEqual({ line: 0, col: 9 });
});

test("kitty-encoded keys select, delete and replace", () => {
  setKittyProtocolActive(true);
  const { editor, selected, keys } = setup("hello world");
  keys("\x1b[1;2:1D", "\x1b[1;2:1D");
  expect(selected()).toBe("ld");
  keys("\x1b[1;2:3D"); // release: ignored
  expect(selected()).toBe("ld");
  keys("\x1b[127u");
  expect(editor.getText()).toBe("hello wor");
  keys("\x1b[1;2D", "\x1b[120u");
  expect(editor.getText()).toBe("hello wox");
});

test("Ctrl+C copies the range; the whole prompt via Ctrl+A copies as the prompt", () => {
  const copied: string[][] = [];
  const { editor, keys } = setup("hello world", { copy: (text, what) => void copied.push([text, what]) });
  keys(SHIFT_LEFT, SHIFT_LEFT, "\x03");
  expect(copied).toEqual([["ld", "selection"]]);
  expect(editor.getText()).toBe("hello world");
  keys("\x01", "\x03");
  expect(copied.at(-1)).toEqual(["hello world", "prompt"]);
  keys(BACKSPACE);
  expect(editor.getText()).toBe("");
  keys(UNDO);
  expect(editor.getText()).toBe("hello world");
});

test("without prompt keys Ctrl+A stays line start; without ranges Shift+arrows stay native", () => {
  const a = setup("hello", { prompt: false });
  a.keys("\x01");
  expect(a.selected()).toBeUndefined();
  expect(a.editor.getCursor()).toEqual({ line: 0, col: 0 });
  const b = setup("hello", { ranges: false });
  b.keys(SHIFT_LEFT, BACKSPACE);
  expect(b.editor.getText()).toBe("hell");
});

test("Shift+Down from an empty input reaches Pi's shortcut table; with text it selects", () => {
  const { selected, reached, keys } = setup("");
  keys(SHIFT_DOWN);
  expect(reached).toEqual([SHIFT_DOWN]);
  keys("a", "b", LEFT, LEFT);
  reached.length = 0;
  keys(SHIFT_DOWN);
  expect(reached).toEqual([]);
  expect(selected()).toBe("ab");
});

test("the range is painted on its cells only", () => {
  expect(paintColumns("abcdef", 1, 3)).toBe("a\x1b[7mbc\x1b[27mdef");
  expect(paintColumns("a\x1b[0mbcd", 0, 3)).toBe("\x1b[7ma\x1b[0m\x1b[7mbc\x1b[27md");
  const { editor, keys } = setup("hello world");
  keys(SHIFT_LEFT, SHIFT_LEFT, SHIFT_LEFT);
  const row = editor.render(40)[1]!;
  const start = row.indexOf("\x1b[7m");
  const plain = (text: string) => stripVTControlCharacters(text.replace(/\x1b_[^\x07]*\x07/g, ""));
  expect(plain(row.slice(0, start))).toBe("hello wo");
  expect(plain(row.slice(start, row.indexOf("\x1b[27m", start)))).toBe("rld");
});

// The editor drawn at screen rows 10.., below ten transcript rows.
const screenOf = (editor: Editor, top = 10): string[] => [...Array.from({ length: top }, (_, i) => `transcript line ${i}`), ...editor.render(40)];
const origin = { x: 0, y: 10, width: 40 };

test("a drag inside the input maps to the editor's text; outside, scrolled or misaligned, it does not", () => {
  const editor = new Editor({ requestRender() {}, terminal: { rows: 40, columns: 80 } } as never, theme as never);
  editor.setText("hello world\nsecond line");
  const screen = screenOf(editor);
  expect(mapScreenSelection(editor, { row: 11, col: 2 }, { row: 11, col: 6 }, origin, screen)).toEqual({ start: { line: 0, col: 2 }, end: { line: 0, col: 7 } });
  // Backwards drag across lines, past the end of the first line.
  expect(mapScreenSelection(editor, { row: 12, col: 2 }, { row: 11, col: 30 }, origin, screen)).toEqual({ start: { line: 0, col: 11 }, end: { line: 1, col: 3 } });
  // Starts in the transcript.
  expect(mapScreenSelection(editor, { row: 5, col: 0 }, { row: 11, col: 3 }, origin, screen)).toBeUndefined();
  // Onto the bottom border.
  expect(mapScreenSelection(editor, { row: 11, col: 0 }, { row: 13, col: 3 }, origin, screen)).toBeUndefined();
  // Inside a scroll view's content, not screen cells.
  expect(mapScreenSelection(editor, { row: 11, col: 0, scrollView: {} }, { row: 11, col: 3, scrollView: {} }, origin, screen)).toBeUndefined();
  // A stale origin: the screen no longer shows the editor there.
  expect(mapScreenSelection(editor, { row: 11, col: 0 }, { row: 11, col: 3 }, { ...origin, y: 9 }, screen)).toBeUndefined();
  // The text changed since that screen was drawn.
  editor.setText("hello there\nsecond line");
  expect(mapScreenSelection(editor, { row: 11, col: 0 }, { row: 11, col: 3 }, origin, screen)).toBeUndefined();
});

test("Backspace or typing acts on Pi's drag selection in the input, then clears it", () => {
  let reset = 0;
  const tui: Record<string, unknown> = {
    selectionAnchor: { row: 11, col: 6 }, selectionFocus: { row: 11, col: 10 },
    hasActiveSelection: () => tui.selectionAnchor !== undefined,
    resetTextSelection: () => { reset++; tui.selectionAnchor = tui.selectionFocus = undefined; },
    getScreenLines: () => screen,
  };
  const { editor, keys } = setup("hello world", {}, tui);
  let screen = screenOf(editor);
  // The press that began the drag told the editor where it is on screen.
  editor.handleMouse({ type: "press", button: "left", x: 6, y: 1, screenX: 6, screenY: 11, width: 40, height: 3, shift: false, alt: false, ctrl: false } as never);
  keys(BACKSPACE);
  expect(editor.getText()).toBe("hello ");
  expect(reset).toBe(1);
  keys(BACKSPACE);
  expect(editor.getText()).toBe("hello");

  screen = screenOf(editor);
  tui.selectionAnchor = { row: 11, col: 0 };
  tui.selectionFocus = { row: 11, col: 1 };
  keys("J");
  expect(editor.getText()).toBe("Jllo");
  // A selection reaching into the transcript is not an input range: a plain Backspace.
  screen = screenOf(editor);
  tui.selectionAnchor = { row: 3, col: 0 };
  tui.selectionFocus = { row: 11, col: 2 };
  keys(BACKSPACE);
  expect(editor.getText()).toBe("llo");
  expect(reset).toBe(2);
});

test("Shift+arrows continue a drag selection from where the drag ended", () => {
  for (const [from, to, expected] of [[6, 10, "worl"], [10, 6, " world"]] as const) {
    let reset = 0;
    const tui: Record<string, unknown> = {
      selectionAnchor: { row: 11, col: from }, selectionFocus: { row: 11, col: to },
      hasActiveSelection: () => tui.selectionAnchor !== undefined,
      resetTextSelection: () => { reset++; tui.selectionAnchor = tui.selectionFocus = undefined; },
      getScreenLines: () => screen,
    };
    const { editor, keys, selected } = setup("hello world", {}, tui);
    const screen = screenOf(editor);
    editor.handleMouse({ type: "press", button: "left", x: from, y: 1, screenX: from, screenY: 11, width: 40, height: 3, shift: false, alt: false, ctrl: false } as never);
    keys(SHIFT_LEFT);
    expect(selected()).toBe(expected);
    expect(reset).toBe(1);
    keys(BACKSPACE);
    expect(editor.getText()).toBe(from < to ? "hello d" : "hello");
  }
});
