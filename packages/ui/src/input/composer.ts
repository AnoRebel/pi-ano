// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * The framed composer. pi-slate replaces the editor with its own CustomEditor subclass; pi-ano
 * does not: it decorates whichever editor is mounted (Pi's, subagents' BoundaryEditor, another
 * extension's) on the instance only, and restores it on detach. Text, keys, history, paste
 * markers and submit stay the editor's own, so prompt-stash, clipboard and image tokens keep
 * working through the same editor API.
 *
 * The frame: a box around the prompt, a `›` prompt mark in comfortable density, the project,
 * model and thinking level inscribed on the bottom edge, Pi's working status kept on the top
 * edge, at least four rows tall, wheel scrolling for long prompts, and the `[image-N]` token
 * under the caret painted as one object.
 */
import { stripVTControlCharacters } from "node:util";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { visualLayout, type LayoutEditor, type VisualLine } from "./visual-layout.js";

export type ComposerDensity = "comfortable" | "compact";

export function composerPaddingX(density: ComposerDensity): number {
  return density === "compact" ? 2 : 4;
}

const ESCAPE_SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|_[^\x07]*(?:\x07|$)|\][^\x07]*(?:\x07|\x1b\\|$))/y;
const REVERSE_ON = "\x1b[7m";
const REVERSE_OFF = "\x1b[27m";
const RESET = "\x1b[0m";
const FRAME_CHROME = /[│╭╮╰╯┌┐└┘├┤─›]/u;
// Pi 1.3+ editor caret is an APC fake-cursor pair; older builds used reverse video.
const FAKE_CURSOR_START = "\x1b_pi:fc\x07";
const FAKE_CURSOR_END = "\x1b_pi:/fc\x07";
const CURSOR_MARKER = "\x1b_pi:c\x07";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const ENDS_REVERSE = new Set([RESET, "\x1b[m", REVERSE_OFF, FAKE_CURSOR_END]);

/**
 * Invert the cells from column `from` up to `to` (exclusive) of one rendered line. Escapes pass
 * through; any that would end reverse video inside the span (a reset, the fake caret's close) is
 * followed by reverse-on again so the highlight stays whole.
 */
export function paintColumns(line: string, from: number, to: number): string {
  if (to <= from) return line;
  let out = "", col = 0, on = false;
  for (let index = 0; index < line.length;) {
    ESCAPE_SEQUENCE.lastIndex = index;
    const escape = ESCAPE_SEQUENCE.exec(line);
    if (escape) {
      out += escape[0];
      if (on && ENDS_REVERSE.has(escape[0])) out += REVERSE_ON;
      index += escape[0].length;
      continue;
    }
    let next = line.indexOf("\x1b", index + 1);
    if (next === -1) next = line.length;
    for (const { segment } of graphemes.segment(line.slice(index, next))) {
      const width = visibleWidth(segment);
      if (!on && col + Math.max(width, 1) > from && col < to) { out += REVERSE_ON; on = true; }
      if (on && col >= to) { out += REVERSE_OFF; on = false; }
      out += segment;
      col += width;
    }
    index = next;
  }
  return on ? `${out}${REVERSE_OFF}` : out;
}

/** Invert prompt text only. Leading/trailing space and box chrome stay unselected. */
export function paintSelectedContent(input: string): string {
  // The fake caret's closing marker would end the highlight at the caret; paint it as plain text.
  const line = input.replaceAll(FAKE_CURSOR_START, "").replaceAll(FAKE_CURSOR_END, "");
  const cells: Array<{ start: number; end: number; char: string }> = [];
  for (let index = 0; index < line.length;) {
    ESCAPE_SEQUENCE.lastIndex = index;
    const escape = ESCAPE_SEQUENCE.exec(line);
    if (escape) {
      index += escape[0].length;
      continue;
    }
    const codePoint = line.codePointAt(index);
    if (codePoint === undefined) break;
    const character = String.fromCodePoint(codePoint);
    cells.push({ start: index, end: index + character.length, char: character });
    index += character.length;
  }
  let from = 0;
  let to = cells.length;
  while (from < to && (/\s/u.test(cells[from]!.char) || FRAME_CHROME.test(cells[from]!.char))) from += 1;
  while (to > from && (/\s/u.test(cells[to - 1]!.char) || FRAME_CHROME.test(cells[to - 1]!.char))) to -= 1;
  if (from >= to) return line;
  const firstText = cells[from]!.start;
  const lastTextEnd = cells[to - 1]!.end;
  const text = line.slice(firstText, lastTextEnd).replaceAll(RESET, `${RESET}${REVERSE_ON}`);
  return `${line.slice(0, firstText)}${REVERSE_ON}${text}${REVERSE_OFF}${line.slice(lastTextEnd)}`;
}

const CARET_CELL = /(?:\x1b_pi:c\x07)?\x1b_pi:fc\x07([\s\S]*?)\x1b_pi:\/fc\x07|\x1b\[7m([\s\S]*?)\x1b\[(?:0|27)m/;
const IMAGE_TOKEN_TAIL = /^image[ -]\d+\]/;

/** Highlight a whole `[image-N]` token when the caret sits on its `[`; any other line is untouched. */
export function paintImageTokenAtCaret(line: string): string {
  const match = CARET_CELL.exec(line);
  if (!match) return line;
  const cell = match[1] ?? match[2] ?? "";
  if (cell !== "[") return line;
  const end = match.index + match[0].length;
  const tail = IMAGE_TOKEN_TAIL.exec(line.slice(end));
  if (!tail) return line;
  const marker = match[0].startsWith(CURSOR_MARKER) ? CURSOR_MARKER : "";
  return `${line.slice(0, match.index)}${marker}${REVERSE_ON}[${tail[0]}${REVERSE_OFF}${line.slice(end + tail[0].length)}`;
}

/** Paint the caret's image token on the one rendered line that holds the caret. */
export function paintImageTokenAtCaretLines(lines: string[]): string[] {
  const index = lines.findIndex((line) => line.includes(FAKE_CURSOR_START) || line.includes(REVERSE_ON));
  if (index === -1) return lines;
  const painted = paintImageTokenAtCaret(lines[index]!);
  if (painted === lines[index]) return lines;
  const out = lines.slice();
  out[index] = painted;
  return out;
}

export const COMPOSER_MIN_LINES = 4;

const bottomIndex = (lines: string[]): number => {
  for (let i = lines.length - 1; i >= 1; i--) if (/[╰└]/u.test(stripVTControlCharacters(lines[i] ?? ""))) return i;
  return lines.length - 1;
};

export function frameRow(body: string, width: number, paint: (text: string) => string): string {
  if (width <= 0) return "";
  if (width === 1) return paint("│");
  const inner = Math.max(0, width - 2);
  const text = visibleWidth(body) > inner ? truncateToWidth(body, inner, "") : body;
  return `${paint("│")}${text}${" ".repeat(Math.max(0, inner - visibleWidth(text)))}${paint("│")}`;
}

/** Keep the composer at least `min` rows so it does not jump while typing the first line. */
export function padComposerFrame(lines: string[], width: number, paint: (text: string) => string, min = COMPOSER_MIN_LINES): string[] {
  if (lines.length >= min || lines.length < 2) return lines;
  const out = lines.slice();
  let bottom = bottomIndex(out);
  while (out.length < min) out.splice(bottom++, 0, frameRow("", width, paint));
  return out;
}

export function inscribedBorder(left: string, right: string, width: number, paint: (text: string) => string, open: string, close: string): string {
  if (width <= 0) return "";
  if (width === 1) return paint(open);
  if (width === 2) return paint(open + close);
  let leftText = left;
  let rightText = right;
  while (2 + visibleWidth(leftText) + visibleWidth(rightText) + 1 > width && visibleWidth(rightText) > 0) {
    rightText = truncateToWidth(rightText, Math.max(0, visibleWidth(rightText) - 1), "");
  }
  while (2 + visibleWidth(leftText) + visibleWidth(rightText) + 1 > width && visibleWidth(leftText) > 0) {
    leftText = truncateToWidth(leftText, Math.max(0, visibleWidth(leftText) - 1), "");
  }
  const fill = Math.max(1, width - 2 - visibleWidth(leftText) - visibleWidth(rightText));
  return `${paint(open)}${leftText}${paint("─".repeat(fill))}${rightText}${paint(close)}`;
}

function sideBorder(line: string, width: number, paint: (text: string) => string, prompt: boolean): string {
  const leftCols = prompt ? 4 : 1;
  const prefix = " ".repeat(leftCols);
  let body = line.startsWith(prefix) ? line.slice(leftCols) : line;
  if (body.endsWith(" ")) body = body.slice(0, -1);
  const left = prompt ? `${paint("│")} › ` : paint("│");
  const inner = Math.max(0, width - leftCols - 1);
  if (visibleWidth(body) > inner) body = truncateToWidth(body, inner, "");
  return `${left}${body}${" ".repeat(Math.max(0, inner - visibleWidth(body)))}${paint("│")}`;
}

/** Side borders on the prompt rows between the top and bottom edges; autocomplete rows stay as they are. */
export function frameComposerLines(lines: string[], opts: { width: number; paddingX: number; paint: (text: string) => string }): string[] {
  if (lines.length < 2) return lines;
  const bottom = bottomIndex(lines);
  const out = lines.slice();
  const prompt = opts.paddingX >= 4;
  for (let i = 1; i < bottom; i++) out[i] = sideBorder(out[i] ?? "", opts.width, opts.paint, prompt && i === 1);
  return out;
}

/** Which bottom-edge labels fit: branch-free pi-slate footer widths. */
export function footerVisibility(width: number): { showModel: boolean; showThinking: boolean } {
  return { showModel: width >= 66, showThinking: width >= 80 };
}

export interface ComposerSource {
  project: string;
  model?: string;
  thinking?: string;
  density: ComposerDensity;
  fg?(color: string, text: string): string;
}

export function composerLabels(src: ComposerSource, width: number): { left: string; right: string } {
  const fg = src.fg ?? ((_color: string, text: string) => text);
  const visible = footerVisibility(width);
  const parts: string[] = [];
  if (visible.showModel && src.model) parts.push(fg("muted", src.model));
  if (visible.showThinking && src.thinking && src.thinking !== "off") parts.push(fg("dim", src.thinking));
  return { left: src.project ? ` ${fg("accent", src.project)} ` : "", right: parts.length ? ` ${parts.join(fg("muted", " · "))} ` : "" };
}


/** Editor internals the frame and the wheel read; every one is feature-detected. */
export interface ComposerEditor {
  render(width: number): string[];
  handleMouse?(event: { type: string; wheelDelta?: number }): unknown;
  renderTopBorder?(width: number, hiddenLineCount: number): string;
  renderBottomBorder?(width: number, hiddenLineCount: number): string;
  getPaddingX?(): number;
  setPaddingX?(padding: number): void;
  borderColor?: (text: string) => string;
  lastWidth?: number;
  scrollOffset?: number;
  renderedVisibleLineCount?: number;
  buildVisualLineMap?(width: number): VisualLine[];
  getVisualLayout?: LayoutEditor["getVisualLayout"];
  findCurrentVisualLine?(layout: unknown): number;
  moveToVisualLine?(layout: unknown, from: number, to: number): void;
}

/** Wheel over an overflowing prompt scrolls it; false when there is nothing to scroll or no internals. */
export function scrollComposerByLines(editor: ComposerEditor, delta: number): boolean {
  if (!Number.isFinite(delta) || delta === 0) return false;
  const width = editor.lastWidth;
  if (!width || typeof editor.moveToVisualLine !== "function") return false;
  const layout = visualLayout(editor, width);
  const visualLines = layout?.rows;
  if (!layout || !visualLines || visualLines.length === 0) return false;
  const maxVisible = Math.max(1, editor.renderedVisibleLineCount || visualLines.length);
  const maxOffset = Math.max(0, visualLines.length - maxVisible);
  if (maxOffset === 0) return false;
  const currentOffset = Math.max(0, Math.min(editor.scrollOffset ?? 0, maxOffset));
  const steps = Math.max(1, Math.round(Math.abs(delta)));
  const desired = Math.max(0, Math.min(maxOffset, currentOffset + (delta < 0 ? -1 : 1) * steps));
  if (desired === currentOffset) return true;
  const currentLine = typeof editor.findCurrentVisualLine === "function" ? editor.findCurrentVisualLine(layout.handle) : currentOffset;
  const rel = Math.max(0, Math.min(maxVisible - 1, currentLine - currentOffset));
  editor.moveToVisualLine(layout.handle, currentLine, desired + rel);
  editor.scrollOffset = desired;
  return true;
}

/** Can this editor take the frame? It needs Pi's border hooks (Pi 1.7 and 1.8 both have them). */
export function canFrame(editor: unknown): editor is ComposerEditor {
  const value = editor as ComposerEditor | null;
  return !!value && typeof value.render === "function" && typeof value.renderTopBorder === "function" && typeof value.renderBottomBorder === "function";
}

/** Frames one editor instance; returns the restore function. A no-op restore when the editor cannot take it. */
export function decorateComposer(editor: ComposerEditor, source: () => ComposerSource): () => void {
  if (!canFrame(editor)) return () => {};
  const own = (key: keyof ComposerEditor) => Object.getOwnPropertyDescriptor(editor, key);
  const saved = { render: own("render"), top: own("renderTopBorder"), bottom: own("renderBottomBorder"), mouse: own("handleMouse") };
  const originalRender = editor.render;
  const originalTop = editor.renderTopBorder!;
  const originalBottom = editor.renderBottomBorder!;
  const originalMouse = editor.handleMouse;
  const originalPadding = typeof editor.getPaddingX === "function" ? editor.getPaddingX() : undefined;
  let disposed = false;
  const paint = (text: string): string => (typeof editor.borderColor === "function" ? editor.borderColor(text) : text);

  function top(this: ComposerEditor, width: number, hidden: number): string {
    if (disposed || width <= 2) return originalTop.call(this, width, hidden);
    // Pi's own edge, two columns narrower, keeps the working status it embeds; the frame adds the corners.
    return `${paint("┌")}${truncateToWidth(originalTop.call(this, width - 2, hidden), width - 2, "")}${paint("┐")}`;
  }
  function bottom(this: ComposerEditor, width: number, hidden: number): string {
    if (disposed) return originalBottom.call(this, width, hidden);
    const { left, right } = composerLabels(source(), width);
    const more = hidden > 0 ? paint(` ↓ ${hidden} more `) : "";
    return inscribedBorder(`${more}${left}`, right, width, paint, "└", "┘");
  }
  function render(this: ComposerEditor, width: number): string[] {
    if (disposed) return originalRender.call(this, width);
    // The host copies its own editorPaddingX onto editors; the density wins while framed.
    const padding = composerPaddingX(source().density);
    if (typeof this.getPaddingX === "function" && typeof this.setPaddingX === "function" && this.getPaddingX() !== padding) this.setPaddingX(padding);
    const raw = paintImageTokenAtCaretLines(originalRender.call(this, width));
    const paddingX = typeof this.getPaddingX === "function" ? this.getPaddingX() : padding;
    return padComposerFrame(frameComposerLines(raw, { width, paddingX, paint }), width, paint);
  }
  function mouse(this: ComposerEditor, event: { type: string; wheelDelta?: number }): unknown {
    if (!disposed && event.type === "wheel" && scrollComposerByLines(this, event.wheelDelta ?? 0)) return { handled: true, focus: true };
    return originalMouse?.call(this, event);
  }

  editor.render = render;
  editor.renderTopBorder = top;
  editor.renderBottomBorder = bottom;
  editor.handleMouse = mouse;
  const put = (key: keyof ComposerEditor, current: unknown, descriptor: PropertyDescriptor | undefined): void => {
    if (editor[key] !== current) return;
    if (descriptor) Object.defineProperty(editor, key, descriptor);
    else delete editor[key];
  };
  return () => {
    disposed = true;
    put("render", render, saved.render);
    put("renderTopBorder", top, saved.top);
    put("renderBottomBorder", bottom, saved.bottom);
    put("handleMouse", mouse, saved.mouse);
    if (originalPadding !== undefined && typeof editor.setPaddingX === "function") editor.setPaddingX(originalPadding);
  };
}
