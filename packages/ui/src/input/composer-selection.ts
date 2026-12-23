// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Text selection on the mounted editor. Instance patches only, restored on dispose.
 *
 * Ranges (`ranges`): Shift+arrows (Ctrl/Alt+Shift by word, Shift+Home/End to the line edge) select
 * a range; a mouse drag inside the input (fullscreen) selects one too. Backspace or Delete removes
 * exactly the range, typing, a newline or a paste replaces it, Ctrl+C copies it. Edits go through
 * the editor's undo stack. A range remembers the text it was made on: when the text changed
 * underneath, it is dropped and never acted on.
 *
 * Prompt keys (`prompt`): Ctrl+A selects the whole prompt, Ctrl+C copies a non-empty prompt instead
 * of clearing it, and a click on `[paste #N]` expands or collapses that paste.
 */
import {
  decodeKittyPrintable,
  getKeybindings,
  isKeyRelease,
  matchesKey,
  sliceByColumn,
  stripTerminalSequences,
  visibleWidth,
  type KeyId,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { paintColumns, paintSelectedContent } from "./composer.js";
import { hasVisualLayout, visualLayout, type LayoutEditor } from "./visual-layout.js";

export type ComposerSelectionEditor = {
  getText(): string;
  setText(text: string): void;
  getExpandedText?(): string;
  getCursor(): { line: number; col: number };
  handleInput(data: string): void;
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined;
  render(width: number): string[];
  isShowingAutocomplete(): boolean;
  focused?: boolean;
  selectionActive?: boolean;
};

export type ComposerSelectionKeys = {
  clear: readonly string[];
  copy: readonly string[];
  selectAll: readonly string[];
};

export type ComposerSelectionOptions = {
  keys?: ComposerSelectionKeys;
  /** Shift+arrow and mouse-drag ranges (the `textSelection` setting). Default on. */
  ranges?: boolean;
  /** Ctrl+A select-all, Ctrl+C copies the prompt, click toggles `[paste #N]` (the `composerSelection` setting). Default on. */
  prompt?: boolean;
  copy?(text: string, what: "prompt" | "selection"): void | Promise<void>;
  requestRender?(): void;
  onCopyError?(error: unknown): void;
  onPasteUnavailable?(): void;
};

type PasteableEditor = ComposerSelectionEditor & {
  handlePaste?: (text: string) => void;
  insertTextAtCursor?: (text: string) => void;
};

type InstalledEditor = {
  editor: PasteableEditor;
  handleInput: ComposerSelectionEditor["handleInput"];
  handleMouse: ComposerSelectionEditor["handleMouse"];
  handlePaste?: PasteableEditor["handlePaste"];
  insertTextAtCursor?: PasteableEditor["insertTextAtCursor"];
  setText: ComposerSelectionEditor["setText"];
  render: ComposerSelectionEditor["render"];
  /** The editor's own method properties before attach; absent means the prototype's. */
  own: Partial<Record<PatchedKey, PropertyDescriptor>>;
  originalFocus?: PropertyDescriptor;
  focusGetter?: () => boolean;
  deactivate(): void;
};
type PatchedKey = "handleInput" | "handleMouse" | "render" | "setText" | "handlePaste" | "insertTextAtCursor";

export const COMPOSER_DEFAULT_KEYS = {
  clear: [],
  copy: ["ctrl+c", "super+c", "ctrl+shift+c"],
  selectAll: ["ctrl+a", "super+a", "ctrl+shift+a"],
} as const;
const DELETE_SELECTION = ["backspace", "delete", "shift+backspace", "shift+delete"] as const;
const NEWLINE_REPLACES_SELECTION = ["shift+enter", "ctrl+j"] as const;
export const COMPOSER_SELECTION_KEYS = [...DELETE_SELECTION, ...NEWLINE_REPLACES_SELECTION];

function isPrintable(data: string): boolean {
  return data.length > 0 && !/[\x00-\x1f\x7f]/.test(data);
}

function isReplace(data: string): boolean {
  // Normalize xterm modifyOtherKeys to CSI-u so only the public Pi TUI API is needed.
  const printableInput = data.replace(/^\x1b\[27;(\d+);(\d+)~$/, "\x1b[$2;$1u");
  return decodeKittyPrintable(printableInput) !== undefined
    || isPrintable(data)
    || data.includes("\x1b[200~")
    || NEWLINE_REPLACES_SELECTION.some(key => matchesKey(data, key))
    // The other newline forms Pi's editor accepts (legacy Shift+Enter, Alt+Enter).
    || data === "\x1b[13;2~" || data === "\x1b\r"
    || getKeybindings().matches(data, "tui.input.newLine");
}

const PASTE_TOKEN = /\[paste #(\d+)(?: \+\d+ lines| \d+ chars)?\]/g;

/** Same threshold Pi uses before collapsing a paste to `[paste #N]`. */
export function isCollapsedPaste(text: string): boolean {
  return text.split("\n").length > 10 || text.length > 1000;
}

export function pasteTokenAtCursor(
  text: string,
  cursor: { line: number; col: number },
): { start: number; end: number; number: string; token: string } | undefined {
  const line = text.split("\n")[cursor.line];
  if (line === undefined) return undefined;
  for (const match of line.matchAll(PASTE_TOKEN)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (cursor.col >= start && cursor.col <= end) {
      return { start, end, number: match[1]!, token: match[0] };
    }
  }
  return undefined;
}

function isPasteClick(event: TuiMouseEvent): boolean {
  return event.button === "left" && event.type === "click";
}

/** A logical position in the editor: line index and string offset in that line. */
export type TextPos = { line: number; col: number };
type VisualLine = { logicalLine: number; startCol: number; length: number };

type EditorInternals = {
  state: { lines: string[]; cursorLine: number; cursorCol: number };
  pastes: Map<number, string>;
  cancelAutocomplete?: () => void;
  exitHistoryBrowsing?: () => void;
  onChange?: (text: string) => void;
  invalidate?: () => void;
  pushUndoSnapshot?: () => void;
  lastAction?: unknown;
  isInPaste?: boolean;
  setCursorCol?: (col: number) => void;
  moveCursor?: (deltaLine: number, deltaCol: number) => void;
  moveWordBackwards?: () => void;
  moveWordForwards?: () => void;
  moveToLineStart?: () => void;
  moveToLineEnd?: () => void;
  expandPasteMarkers?: (text: string) => string;
  buildVisualLineMap?: (width: number) => VisualLine[];
  getVisualLayout?: LayoutEditor["getVisualLayout"];
  segment?: (text: string, mode: "grapheme" | "word") => Iterable<{ segment: string; index: number }>;
  lastWidth?: number;
  scrollOffset?: number;
  renderedVisibleLineCount?: number;
  paddingX?: number;
  tui?: unknown;
};

type RevealedPaste = {
  id: number;
  token: string;
  body: string;
  startLine: number;
  startCol: number;
};

const isBefore = (a: TextPos, b: TextPos): boolean => a.line < b.line || (a.line === b.line && a.col < b.col);
const samePos = (a: TextPos, b: TextPos): boolean => a.line === b.line && a.col === b.col;
const ordered = (a: TextPos, b: TextPos): [TextPos, TextPos] => (isBefore(b, a) ? [b, a] : [a, b]);

function validPos(lines: readonly string[], pos: TextPos): boolean {
  const line = lines[pos.line];
  return Number.isInteger(pos.line) && Number.isInteger(pos.col) && typeof line === "string" && pos.col >= 0 && pos.col <= line.length;
}

/** The text between two ordered positions of `lines`. */
export function textBetween(lines: readonly string[], start: TextPos, end: TextPos): string {
  if (start.line === end.line) return (lines[start.line] ?? "").slice(start.col, end.col);
  return [(lines[start.line] ?? "").slice(start.col), ...lines.slice(start.line + 1, end.line), (lines[end.line] ?? "").slice(0, end.col)].join("\n");
}

function replaceRange(
  editor: ComposerSelectionEditor,
  startLine: number,
  startCol: number,
  endLine: number,
  endCol: number,
  replacement: string,
): boolean {
  const internals = editor as unknown as Partial<EditorInternals>;
  const state = internals.state;
  if (!state || !Array.isArray(state.lines) || startLine < 0 || endLine >= state.lines.length
    || typeof internals.pushUndoSnapshot !== "function") return false;
  const startLineText = state.lines[startLine];
  const endLineText = state.lines[endLine];
  if (typeof startLineText !== "string" || typeof endLineText !== "string" || startCol < 0 || startCol > startLineText.length || endCol > endLineText.length) return false;

  // The private range adapter is optional: do not rewrite without native undo support.
  internals.pushUndoSnapshot.call(editor);
  internals.lastAction = null;
  internals.cancelAutocomplete?.call(editor);
  internals.exitHistoryBrowsing?.call(editor);

  const inserted = replacement.split("\n");
  const before = startLineText.slice(0, startCol);
  const after = endLineText.slice(endCol);
  const nextLines = [...state.lines];
  if (inserted.length === 1) nextLines.splice(startLine, endLine - startLine + 1, `${before}${inserted[0] ?? ""}${after}`);
  else nextLines.splice(startLine, endLine - startLine + 1, `${before}${inserted[0] ?? ""}`, ...inserted.slice(1, -1), `${inserted.at(-1) ?? ""}${after}`);

  internals.state = {
    lines: nextLines,
    cursorLine: startLine + inserted.length - 1,
    cursorCol: inserted.length === 1 ? before.length + (inserted[0] ?? "").length : (inserted.at(-1) ?? "").length,
  };
  internals.onChange?.(nextLines.join("\n"));
  internals.invalidate?.call(editor);
  return true;
}

/** The private editor members ranges need. Without any of them, ranges stay off on that editor. */
function supportsRanges(editor: unknown): editor is EditorInternals {
  const value = editor as Partial<EditorInternals>;
  return Array.isArray(value.state?.lines) && typeof value.pushUndoSnapshot === "function"
    && typeof value.moveCursor === "function" && typeof value.moveWordBackwards === "function" && typeof value.moveWordForwards === "function"
    && typeof value.moveToLineStart === "function" && typeof value.moveToLineEnd === "function";
}

function hasLayout(editor: unknown): editor is EditorInternals & Required<Pick<EditorInternals, "segment" | "lastWidth" | "scrollOffset" | "renderedVisibleLineCount" | "paddingX">> {
  const value = editor as Partial<EditorInternals>;
  return Array.isArray(value.state?.lines) && hasVisualLayout(value) && typeof value.segment === "function"
    && Number.isInteger(value.lastWidth) && Number.isInteger(value.scrollOffset) && Number.isInteger(value.renderedVisibleLineCount)
    && Number.isInteger(value.paddingX);
}

/** Pi clamps padding the same way in render and click mapping. */
const effectivePadding = (paddingX: number, width: number): number => Math.min(paddingX, Math.max(0, Math.floor((width - 1) / 2)));

/** String offset in `chunk` of the grapheme that holds visible column `column` (chunk.length past the end). */
function offsetAt(editor: { segment: NonNullable<EditorInternals["segment"]> }, chunk: string, column: number, inclusiveEnd: boolean): number {
  let visible = 0;
  for (const grapheme of editor.segment(chunk, "grapheme")) {
    const next = visible + visibleWidth(grapheme.segment);
    if (column < next) return inclusiveEnd ? grapheme.index + grapheme.segment.length : grapheme.index;
    visible = next;
  }
  return chunk.length;
}

/** Where the editor's rows sit on screen: from the last mouse event it was given. */
export type EditorOrigin = { x: number; y: number; width: number };
/** A renderer selection point: a screen cell, or a row inside a scroll view's content. */
export type ScreenPoint = { row: number; col: number; boundary?: boolean; scrollView?: unknown };

/**
 * Map Pi's fullscreen text selection to a logical range of the editor, or undefined when it does
 * not lie wholly within the editor's text rows or anything fails to line up exactly. Every visible
 * text row is checked against the screen, so a stale origin or layout never maps.
 */
export function mapScreenSelection(
  editor: unknown,
  anchor: ScreenPoint | undefined,
  focus: ScreenPoint | undefined,
  origin: EditorOrigin | undefined,
  screen: readonly string[],
): { start: TextPos; end: TextPos } | undefined {
  if (!anchor || !focus || !origin || !hasLayout(editor)) return undefined;
  if (anchor.scrollView !== undefined || focus.scrollView !== undefined) return undefined;
  const [first, last] = anchor.row < focus.row || (anchor.row === focus.row && anchor.col <= focus.col) ? [anchor, focus] : [focus, anchor];
  if (first.row === last.row && first.col === last.col) return undefined;
  const rows = editor.renderedVisibleLineCount;
  const visual = visualLayout(editor, editor.lastWidth)?.rows ?? [];
  const pad = effectivePadding(editor.paddingX, origin.width);
  const lines = editor.state.lines;
  const chunkOf = (y: number): { vl: VisualLine; chunk: string } | undefined => {
    const vl = visual[editor.scrollOffset + y - 1];
    if (!vl) return undefined;
    return { vl, chunk: (lines[vl.logicalLine] ?? "").slice(vl.startCol, vl.startCol + vl.length) };
  };
  // Every text row on screen must show exactly the editor's text, at least one of them non-empty.
  let anchored = false;
  for (let y = 1; y <= rows; y++) {
    const row = chunkOf(y);
    const shown = screen[origin.y + y];
    if (!row || shown === undefined) return undefined;
    const cells = stripTerminalSequences(sliceByColumn(shown, origin.x + pad, visibleWidth(row.chunk), true));
    if (cells.trimEnd() !== row.chunk.trimEnd()) return undefined;
    if (row.chunk.trim()) anchored = true;
  }
  if (!anchored) return undefined;
  const toPos = (point: ScreenPoint, end: boolean): TextPos | undefined => {
    const y = point.row - origin.y;
    const x = point.col - origin.x;
    if (y < 1 || y > rows || x < 0 || x >= origin.width) return undefined;
    const row = chunkOf(y);
    if (!row) return undefined;
    const column = Math.max(0, x - pad);
    // Pi's selection end is the last selected cell, unless it is a word/line boundary.
    const offset = end && point.boundary ? offsetAt(editor, row.chunk, column, false) : offsetAt(editor, row.chunk, column, end);
    return { line: row.vl.logicalLine, col: row.vl.startCol + offset };
  };
  const start = toPos(first, false);
  const end = toPos(last, true);
  if (!start || !end || !validPos(lines, start) || !validPos(lines, end) || !isBefore(start, end)) return undefined;
  return { start, end };
}

type ScreenTui = {
  hasActiveSelection(): boolean;
  resetTextSelection(): void;
  getScreenLines(): string[];
  selectionAnchor?: ScreenPoint;
  selectionFocus?: ScreenPoint;
  selectionPressActive?: boolean;
};

function screenTui(value: unknown): ScreenTui | undefined {
  const tui = value as Partial<ScreenTui> | undefined;
  return tui && typeof tui.hasActiveSelection === "function" && typeof tui.resetTextSelection === "function"
    && typeof tui.getScreenLines === "function" && "selectionAnchor" in tui && "selectionFocus" in tui ? tui as ScreenTui : undefined;
}

function revealedRange(item: RevealedPaste): { endLine: number; endCol: number } {
  const lines = item.body.split("\n");
  if (lines.length === 1) return { endLine: item.startLine, endCol: item.startCol + (lines[0] ?? "").length };
  return { endLine: item.startLine + lines.length - 1, endCol: (lines.at(-1) ?? "").length };
}

function cursorInRevealed(item: RevealedPaste, cursor: { line: number; col: number }): boolean {
  const { endLine, endCol } = revealedRange(item);
  if (cursor.line < item.startLine || cursor.line > endLine) return false;
  if (cursor.line === item.startLine && cursor.col < item.startCol) return false;
  if (cursor.line === endLine && cursor.col > endCol) return false;
  return true;
}

type Range = { anchor: TextPos; focus: TextPos; text: string };

const SHIFT_MOVES: ReadonlyArray<readonly [readonly KeyId[], "left" | "right" | "wordLeft" | "wordRight" | "home" | "end" | "up" | "down"]> = [
  [["shift+left"], "left"],
  [["shift+right"], "right"],
  [["ctrl+shift+left", "alt+shift+left"], "wordLeft"],
  [["ctrl+shift+right", "alt+shift+right"], "wordRight"],
  [["shift+home"], "home"],
  [["shift+end"], "end"],
  [["shift+up"], "up"],
  [["shift+down"], "down"],
];

/** Adds text selection and click-to-toggle paste expansion to one composer editor. */
export class ComposerSelectionController {
  private installed?: InstalledEditor;
  private range?: Range;
  private revealed: RevealedPaste[] = [];
  private revealedText?: string;

  /** The live keyboard range, if any (for tests and callers that paint their own). */
  get selection(): { start: TextPos; end: TextPos } | undefined {
    if (!this.range) return undefined;
    const [start, end] = ordered(this.range.anchor, this.range.focus);
    return { start, end };
  }

  attach(editor: ComposerSelectionEditor, options: ComposerSelectionOptions = {}): void {
    this.dispose();

    const keys = {
      clear: options.keys?.clear ?? COMPOSER_DEFAULT_KEYS.clear,
      copy: options.keys?.copy ?? COMPOSER_DEFAULT_KEYS.copy,
      selectAll: options.keys?.selectAll ?? COMPOSER_DEFAULT_KEYS.selectAll,
    };
    const promptKeys = options.prompt ?? true;
    const ranges = (options.ranges ?? true) && supportsRanges(editor);
    const internals = editor as unknown as Partial<EditorInternals>;
    const pasteable = editor as unknown as PasteableEditor;
    const own: InstalledEditor["own"] = {};
    for (const key of ["handleInput", "handleMouse", "render", "setText", "handlePaste", "insertTextAtCursor"] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(editor, key);
      if (descriptor) own[key] = descriptor;
    }
    const originalHandleInput = editor.handleInput;
    const originalHandleMouse = editor.handleMouse;
    const originalHandlePaste = pasteable.handlePaste;
    const originalInsertTextAtCursor = pasteable.insertTextAtCursor;
    const originalSetText = editor.setText;
    const originalRender = editor.render;
    let pasteUnavailable = false, disposed = false;
    let origin: EditorOrigin | undefined;

    const isWhole = (range: Range): boolean => {
      const [start, end] = ordered(range.anchor, range.focus);
      const lines = range.text.split("\n");
      return start.line === 0 && start.col === 0 && end.line === lines.length - 1 && end.col === (lines.at(-1) ?? "").length;
    };
    const setRange = (range: Range | undefined): void => {
      this.range = range;
      if (editor.selectionActive !== undefined) editor.selectionActive = range !== undefined && isWhole(range);
    };
    const collapse = (): void => setRange(undefined);
    const clearRevealed = (): void => {
      this.revealed = [];
      this.revealedText = undefined;
    };
    /** The range, only while the text is exactly the text it was made on. */
    const liveRange = (): Range | undefined => {
      const range = this.range;
      if (!range) return undefined;
      const text = editor.getText();
      const lines = text.split("\n");
      if (range.text !== text || !validPos(lines, range.anchor) || !validPos(lines, range.focus) || samePos(range.anchor, range.focus)) {
        collapse();
        return undefined;
      }
      return range;
    };
    const setCursor = (pos: TextPos): void => {
      const state = internals.state;
      if (!state) return;
      state.cursorLine = pos.line;
      if (typeof internals.setCursorCol === "function") internals.setCursorCol.call(editor, pos.col);
      else state.cursorCol = pos.col;
      internals.lastAction = null;
    };
    const copyText = (text: string, what: "prompt" | "selection"): void => {
      if (!options.copy) return;
      try {
        void Promise.resolve(options.copy(text, what)).then(undefined, (error: unknown) => options.onCopyError?.(error));
      } catch (error) {
        options.onCopyError?.(error);
      }
    };
    const expand = (text: string): string => (typeof internals.expandPasteMarkers === "function" ? internals.expandPasteMarkers.call(editor, text) : text);
    /** Remove the range's text. A whole-prompt range on an editor without the range adapter falls back to setText. */
    const deleteRange = (start: TextPos, end: TextPos, whole: boolean): boolean => {
      collapse();
      if (replaceRange(editor, start.line, start.col, end.line, end.col, "")) return true;
      if (!whole) return false;
      editor.setText("");
      return true;
    };
    /** Pi's drag selection, mapped to the editor, when it lies wholly in the editor's text rows. */
    const screenRange = (): { tui: ScreenTui; start: TextPos; end: TextPos } | undefined => {
      if (!ranges) return undefined;
      const tui = screenTui(internals.tui);
      if (!tui || tui.selectionPressActive === true || !tui.hasActiveSelection()) return undefined;
      const mapped = mapScreenSelection(editor, tui.selectionAnchor, tui.selectionFocus, origin, tui.getScreenLines());
      return mapped ? { tui, ...mapped } : undefined;
    };
    const extend = (move: (typeof SHIFT_MOVES)[number][1]): void => {
      let range = liveRange();
      if (!range) {
        // Continue a mouse drag: its start stays fixed, its end moves, as in other editors.
        const screen = screenRange();
        const from = screen?.tui.selectionAnchor, to = screen?.tui.selectionFocus;
        if (screen && from && to) {
          const forward = from.row < to.row || (from.row === to.row && from.col <= to.col);
          range = forward ? { anchor: screen.start, focus: screen.end, text: editor.getText() } : { anchor: screen.end, focus: screen.start, text: editor.getText() };
          screen.tui.resetTextSelection();
          setRange(range);
        }
      }
      if (range && !samePos(editor.getCursor(), range.focus)) setCursor(range.focus);
      const anchor = range?.anchor ?? editor.getCursor();
      const value = internals as EditorInternals;
      const before = editor.getCursor();
      if (move === "left") value.moveCursor!.call(editor, 0, -1);
      else if (move === "right") value.moveCursor!.call(editor, 0, 1);
      else if (move === "wordLeft") value.moveWordBackwards!.call(editor);
      else if (move === "wordRight") value.moveWordForwards!.call(editor);
      else if (move === "home") value.moveToLineStart!.call(editor);
      else if (move === "end") value.moveToLineEnd!.call(editor);
      else {
        value.moveCursor!.call(editor, move === "up" ? -1 : 1, 0);
        // On the first or last row, a line step goes to the edge of the text.
        if (samePos(before, editor.getCursor())) {
          if (move === "up") setCursor({ line: 0, col: 0 });
          else {
            const lines = editor.getText().split("\n");
            setCursor({ line: lines.length - 1, col: (lines.at(-1) ?? "").length });
          }
        }
      }
      const focus = editor.getCursor();
      setRange(samePos(anchor, focus) ? undefined : { anchor, focus, text: editor.getText() });
    };
    const togglePasteAtCursor = (): boolean => {
      // Ranges are only valid for the exact buffer that produced them. Never collapse edited text.
      if (this.revealedText !== editor.getText()) clearRevealed();
      const cursor = editor.getCursor();
      const open = [...this.revealed].reverse().find((item) => cursorInRevealed(item, cursor));
      if (open) {
        const { endLine, endCol } = revealedRange(open);
        if (!replaceRange(editor, open.startLine, open.startCol, endLine, endCol, open.token)) throw new Error("Paste range adapter unavailable");
        clearRevealed();
        return true;
      }

      const token = pasteTokenAtCursor(editor.getText(), cursor);
      if (!token) return false;
      const id = Number(token.number);
      const body = internals.pastes instanceof Map ? internals.pastes.get(id) : undefined;
      if (typeof body !== "string") return false;
      if (!replaceRange(editor, cursor.line, token.start, cursor.line, token.end, body)) throw new Error("Paste range adapter unavailable");
      // A second reveal leaves the previous body expanded rather than retaining stale offsets.
      this.revealed = [{ id, token: token.token, body, startLine: cursor.line, startCol: token.start }];
      this.revealedText = editor.getText();
      return true;
    };

    const setText = (text: string): void => {
      if (disposed) { originalSetText.call(editor, text); return; }
      collapse();
      clearRevealed();
      originalSetText.call(editor, text);
    };

    const handleInput = (data: string): void => {
      if (disposed || isKeyRelease(data) || internals.isInPaste === true) { originalHandleInput.call(editor, data); return; }
      if (keys.clear.some(key => matchesKey(data, key as KeyId))) {
        if (editor.getText().length > 0) {
          editor.setText("");
          collapse();
          return;
        }
      }

      if (promptKeys && keys.selectAll.some(key => matchesKey(data, key as KeyId))) {
        const text = editor.getText();
        if (!text) { collapse(); return; }
        const lines = text.split("\n");
        const end = { line: lines.length - 1, col: (lines.at(-1) ?? "").length };
        setRange({ anchor: { line: 0, col: 0 }, focus: end, text });
        if (internals.state) setCursor(end);
        return;
      }

      const range = liveRange();
      const isCopy = keys.copy.some(key => matchesKey(data, key as KeyId));
      if (range) {
        const [start, end] = ordered(range.anchor, range.focus);
        const whole = isWhole(range);
        if (isCopy) {
          // The whole prompt copies as the prompt (pastes expanded); a part copies as the selection.
          copyText(expand(textBetween(range.text.split("\n"), start, end)), whole ? "prompt" : "selection");
          return;
        }
        if (DELETE_SELECTION.some(key => matchesKey(data, key))) {
          deleteRange(start, end, whole);
          return;
        }
        if (isReplace(data)) {
          if (deleteRange(start, end, whole)) originalHandleInput.call(editor, data);
          return;
        }
        if (ranges && !editor.isShowingAutocomplete()) {
          const move = SHIFT_MOVES.find(([ids]) => ids.some(id => matchesKey(data, id)))?.[1];
          if (move) { extend(move); return; }
          if (matchesKey(data, "escape")) { collapse(); return; }
          const kb = getKeybindings();
          if (kb.matches(data, "tui.editor.cursorLeft")) { collapse(); setCursor(start); return; }
          if (kb.matches(data, "tui.editor.cursorRight")) { collapse(); setCursor(end); return; }
        }
        // Any other key ends the selection, then does what it does. Keep selectionActive through
        // native handling so a configured Down cannot also leave the editor on the same keystroke.
        originalHandleInput.call(editor, data);
        collapse();
        return;
      }

      // Ctrl+C is Pi's app.clear. Never let it wipe a non-empty prompt.
      if (promptKeys && isCopy && editor.getText().length > 0) {
        copyText(editor.getExpandedText?.() ?? editor.getText(), "prompt");
        return;
      }

      if (ranges && editor.getText().length > 0 && !editor.isShowingAutocomplete()) {
        const move = SHIFT_MOVES.find(([ids]) => ids.some(id => matchesKey(data, id)))?.[1];
        if (move) { extend(move); return; }
        const deleting = DELETE_SELECTION.some(key => matchesKey(data, key));
        if (deleting || isReplace(data)) {
          const screen = screenRange();
          if (screen && replaceRange(editor, screen.start.line, screen.start.col, screen.end.line, screen.end.col, "")) {
            // The screen selection is spent: it no longer matches the text.
            screen.tui.resetTextSelection();
            if (!deleting) originalHandleInput.call(editor, data);
            options.requestRender?.();
            return;
          }
        }
      }

      originalHandleInput.call(editor, data);
    };

    const handleMouse = (event: TuiMouseEvent): TuiMouseEventResult | undefined => {
      if (disposed) return originalHandleMouse.call(editor, event);
      if (Number.isFinite(event.screenX) && Number.isFinite(event.screenY)) {
        origin = { x: event.screenX - event.x, y: event.screenY - event.y, width: event.width };
      }
      // Leave press/drag/release unhandled so Pi's screen-level selection can run.
      if (event.type !== "wheel" && event.type !== "move" && event.type !== "release") collapse();
      const result = originalHandleMouse.call(editor, event);
      if (promptKeys && !pasteUnavailable && isPasteClick(event)) {
        try { if (togglePasteAtCursor()) options.requestRender?.(); }
        catch {
          pasteUnavailable = true;
          clearRevealed();
          options.onPasteUnavailable?.();
        }
      }
      return result;
    };

    const paint = (lines: string[], width: number, range: Range): string[] => {
      const [start, end] = ordered(range.anchor, range.focus);
      if (!hasLayout(editor)) {
        // Without the layout, only the whole prompt can be shown selected.
        if (!isWhole(range) || lines.length < 3) return lines;
        return lines.map((line, index) => (index === 0 || index === lines.length - 1 ? line : paintSelectedContent(line)));
      }
      const visual = visualLayout(editor, editor.lastWidth)?.rows ?? [];
      const pad = effectivePadding(editor.paddingX, width);
      const text = editor.state.lines;
      const out = lines.slice();
      for (let y = 1; y <= editor.renderedVisibleLineCount && y < out.length; y++) {
        const vl = visual[editor.scrollOffset + y - 1];
        if (!vl || vl.logicalLine < start.line || vl.logicalLine > end.line) continue;
        const line = text[vl.logicalLine] ?? "";
        const a = vl.startCol, b = vl.startCol + vl.length;
        const lo = vl.logicalLine === start.line ? Math.max(start.col, a) : a;
        const hi = vl.logicalLine === end.line ? Math.min(end.col, b) : b;
        const lastSegment = visual[editor.scrollOffset + y]?.logicalLine !== vl.logicalLine;
        // The line break is part of the range: show it as one cell after the line.
        const newline = vl.logicalLine < end.line && lastSegment ? 1 : 0;
        if (hi < lo || (hi === lo && !newline)) continue;
        const from = pad + visibleWidth(line.slice(a, lo));
        const to = pad + visibleWidth(line.slice(a, hi)) + newline;
        out[y] = paintColumns(out[y]!, from, to);
      }
      return out;
    };

    const render = (width: number): string[] => {
      if (disposed) return originalRender.call(editor, width);
      if (this.range && (editor.focused === false || editor.isShowingAutocomplete())) collapse();
      const lines = originalRender.call(editor, width);
      const range = liveRange();
      if (!range || (editor.selectionActive !== undefined && isWhole(range))) return lines;
      return paint(lines, width, range);
    };

    const handlePaste = originalHandlePaste
      ? (text: string): void => {
        if (disposed) { originalHandlePaste.call(editor, text); return; }
        clearRevealed();
        const range = liveRange();
        if (range) {
          const [start, end] = ordered(range.anchor, range.focus);
          if (!deleteRange(start, end, isWhole(range))) return;
        }
        originalHandlePaste.call(editor, text);
      }
      : undefined;

    const insertTextAtCursor = originalInsertTextAtCursor
      ? (text: string): void => {
        if (disposed) { originalInsertTextAtCursor.call(editor, text); return; }
        const range = liveRange();
        if (range) {
          const [start, end] = ordered(range.anchor, range.focus);
          if (!deleteRange(start, end, isWhole(range))) return;
        }
        if (isCollapsedPaste(text) && pasteable.handlePaste) {
          clearRevealed();
          pasteable.handlePaste(text);
          return;
        }
        originalInsertTextAtCursor.call(editor, text);
      }
      : undefined;

    editor.handleInput = handleInput;
    editor.handleMouse = handleMouse;
    editor.render = render;
    editor.setText = setText;
    if (handlePaste) pasteable.handlePaste = handlePaste;
    if (insertTextAtCursor) pasteable.insertTextAtCursor = insertTextAtCursor;
    if (editor.selectionActive !== undefined) editor.selectionActive = false;

    let focusGetter: (() => boolean) | undefined;
    const originalFocus = Object.getOwnPropertyDescriptor(editor, "focused");
    if (originalFocus?.configurable && "value" in originalFocus && typeof originalFocus.value === "boolean") {
      let focused = originalFocus.value;
      focusGetter = () => focused;
      Object.defineProperty(editor, "focused", {
        configurable: true,
        enumerable: originalFocus.enumerable,
        get: focusGetter,
        set: (value: boolean) => {
          if (focused === value) return;
          focused = value;
          if (!disposed && !value) collapse();
        },
      });
    }

    this.installed = {
      editor: pasteable,
      handleInput,
      handleMouse,
      handlePaste,
      insertTextAtCursor,
      setText,
      render,
      own,
      originalFocus,
      focusGetter,
      deactivate: () => { disposed = true; },
    };
  }

  dispose(): void {
    const installed = this.installed;
    if (installed) {
      installed.deactivate();
      const target = installed.editor as unknown as Record<PatchedKey, unknown>;
      // Put back only what is still ours; an own property that was not there before is deleted.
      const restore = (key: PatchedKey, ours: unknown): void => {
        if (ours === undefined || target[key] !== ours) return;
        const descriptor = installed.own[key];
        if (descriptor) Object.defineProperty(target, key, descriptor);
        else delete target[key];
      };
      restore("handleInput", installed.handleInput);
      restore("handleMouse", installed.handleMouse);
      restore("render", installed.render);
      restore("setText", installed.setText);
      restore("handlePaste", installed.handlePaste);
      restore("insertTextAtCursor", installed.insertTextAtCursor);
      if (installed.editor.selectionActive !== undefined) installed.editor.selectionActive = false;
      if (installed.originalFocus && installed.focusGetter) {
        const descriptor = Object.getOwnPropertyDescriptor(installed.editor, "focused");
        if (descriptor?.get === installed.focusGetter) {
          Object.defineProperty(installed.editor, "focused", {
            ...installed.originalFocus,
            value: installed.focusGetter(),
          });
        }
      }
    }
    this.installed = undefined;
    this.range = undefined;
    this.revealed = [];
    this.revealedText = undefined;
  }
}
