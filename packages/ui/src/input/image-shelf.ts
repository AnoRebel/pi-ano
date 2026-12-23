// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * The image shelf and hover preview. pi-slate draws its shelf inside its own sidebar; pi-ano's
 * sidebar column only takes text rows, so the shelf is a widget above the composer: one row with
 * the token, kind, size and `[open]` `[copy]`, then the picture itself on terminals that show
 * images (Kitty, iTerm2). It appears while the caret (or, with hover on, the pointer) is on an
 * `[image-N]` token. Display only: nothing here changes what is sent.
 */
import { spawn } from "node:child_process";
import { getCapabilities, Image, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { shelfImageRows } from "../layout/presets.js";
import type { ImagePeek } from "./image-tokens.js";
import { hasVisualLayout, visualLayout, type LayoutEditor } from "./visual-layout.js";

/** Editor internals needed to map a pointer to a text position; all optional, all feature-detected. */
export interface PointerEditor {
  lastWidth?: number;
  scrollOffset?: number;
  renderedVisibleLineCount?: number;
  paddingX?: number;
  state?: { lines?: string[] };
  buildVisualLineMap?(width: number): Array<{ logicalLine: number; startCol: number; length: number }>;
  getVisualLayout?: LayoutEditor["getVisualLayout"];
}

/**
 * Text position under the pointer, using the same row/column math as Pi's click-to-place caret.
 * `x` and `y` are relative to the editor (row 0 is its top border). Wide graphemes count as one
 * column here; image tokens are ASCII, which is all hover needs.
 */
export function textPositionAt(editor: PointerEditor, x: number, y: number, width: number): { line: number; col: number } | undefined {
  if (!hasVisualLayout(editor) || !editor.lastWidth || !Array.isArray(editor.state?.lines)) return undefined;
  if (y <= 0 || y > (editor.renderedVisibleLineCount ?? 0)) return undefined;
  const visual = visualLayout(editor, editor.lastWidth)?.rows[(editor.scrollOffset ?? 0) + y - 1];
  if (!visual) return undefined;
  const padding = Math.min(editor.paddingX ?? 0, Math.max(0, Math.floor((width - 1) / 2)));
  const column = x - padding;
  if (column < 0 || column >= visual.length) return undefined;
  return { line: visual.logicalLine, col: visual.startCol + column };
}

/** Open a file with the desktop's default viewer; resolves false when nothing could be started. */
export function openExternal(path: string, platform = process.platform): Promise<boolean> {
  const [command, args] = platform === "darwin" ? ["open", [path]] : platform === "win32" ? ["cmd", ["/c", "start", "", path]] : ["xdg-open", [path]];
  return new Promise((resolve) => {
    try {
      const child = spawn(command as string, args as string[], { detached: true, stdio: "ignore" });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}

export interface ShelfActions {
  open(path: string): void;
  copy(path: string): void;
}

const OPEN = "[open]";
const COPY = "[copy]";
const DOUBLE_CLICK_MS = 400;

export interface ShelfTheme {
  fg?(color: string, text: string): string;
}

/** The shelf widget; reads the peek every frame (a field read), so a hidden shelf costs nothing. */
export function createImageShelf(peek: () => ImagePeek | undefined, actions: ShelfActions, theme: ShelfTheme, rows: () => number) {
  const fg = (color: string, text: string): string => (typeof theme.fg === "function" ? theme.fg(color, text) : text);
  let buttons: { open: [number, number]; copy: [number, number] } | undefined;
  let imageRows = 0;
  let cache: { key: string; image: Image } | undefined;
  let lastClick = 0;
  return {
    render(width: number): string[] {
      const current = peek();
      buttons = undefined;
      imageRows = 0;
      if (!current || width < 1) return [];
      const controls = `${OPEN} ${COPY}`;
      const label = current.lines(Number.MAX_SAFE_INTEGER).slice(0, 2).join(" · ");
      const room = width - visibleWidth(controls) - 1;
      let header: string;
      if (room >= 8) {
        const text = truncateToWidth(label, room, "…");
        const start = width - visibleWidth(controls);
        buttons = { open: [start, start + OPEN.length], copy: [start + OPEN.length + 1, start + controls.length] };
        header = `${fg("muted", text)}${" ".repeat(Math.max(1, start - visibleWidth(text)))}${fg("accent", controls)}`;
      } else header = fg("muted", truncateToWidth(label, width, "…"));
      const lines = [header];
      const image = current.image;
      if (image && getCapabilities().images) {
        const height = shelfImageRows(rows());
        const key = `${current.path}:${height}:${width}`;
        if (cache?.key !== key) {
          cache = { key, image: new Image(image.data, image.mimeType, { fallbackColor: (text) => fg("muted", text) }, { maxWidthCells: width, maxHeightCells: height, filename: current.path }) };
        }
        const picture = cache.image.render(width);
        imageRows = picture.length;
        lines.push(...picture);
      }
      return lines;
    },
    handleMouse(event: { type: string; button?: string; x: number; y: number }) {
      const current = peek();
      if (!current || event.button !== "left" || (event.type !== "press" && event.type !== "click")) return undefined;
      if (event.y === 0 && buttons && event.type === "press") {
        if (event.x >= buttons.open[0] && event.x < buttons.open[1]) actions.open(current.path);
        else if (event.x >= buttons.copy[0] && event.x < buttons.copy[1]) actions.copy(current.path);
        else return undefined;
        return { handled: true, render: false };
      }
      if (event.type === "click" && event.y >= 1 && event.y <= imageRows) {
        const now = Date.now();
        const double = now - lastClick <= DOUBLE_CLICK_MS;
        lastClick = double ? 0 : now;
        if (double) actions.open(current.path);
        return { handled: true, render: false };
      }
      return undefined;
    },
    invalidate() {
      cache = undefined;
    },
  };
}
