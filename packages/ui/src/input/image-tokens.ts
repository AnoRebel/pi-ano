// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * `[image-N]` paste tokens. A pasted or dropped image path becomes a token in the composer; the
 * token deletes as one unit; the caret on a token peeks the image in the sidebar; on submit
 * tokens (and any raw image paths) become real image attachments.
 *
 * pi-ano does not own the editor: it patches whichever editor instance is mounted (Pi's or
 * another extension's), on the instance only, and restores it on detach.
 */
import { homedir } from "node:os";
import { readFileSync, statSync } from "node:fs";
import { getImageDimensions, getKeybindings, imageFallback, matchesKey } from "@earendil-works/pi-tui";
import { truncateWithMarker } from "@anorebel/pi-ano-shared";
import { atomicImageTokenDelete, imageTokenCovering, snapCursorOutOfToken, type Cursor } from "./atomic-delete.js";
import { textPositionAt, type PointerEditor } from "./image-shelf.js";
import {
  formatImageLocation,
  imageTokenAtCursor,
  mimeTypeForImagePath,
  nextImageNumber,
  rewriteClipboardPaths,
  transformSubmittedText,
  type ImageAttachment,
  type ImagePathStore,
} from "./placeholders.js";

export interface TokenEditor {
  getText(): string;
  getCursor(): Cursor;
  setText(text: string): void;
  insertTextAtCursor(text: string): void;
  handleInput(data: string): void;
  handlePaste?(text: string): void;
  handleMouse?(event: { type: string; button?: string; x: number; y: number; width?: number }): unknown;
  // Editor internals, read only to avoid intercepting keys the editor routes elsewhere and to
  // keep `[paste #N]` markers alive across setText.
  jumpMode?: unknown;
  isInPaste?: boolean;
  pastes?: Map<number, string>;
  pasteCounter?: number;
}

export function loadImage(filePath: string): ImageAttachment | undefined {
  try {
    if (!statSync(filePath).isFile()) return undefined;
    return { type: "image", data: readFileSync(filePath).toString("base64"), mimeType: mimeTypeForImagePath(filePath) };
  } catch {
    return undefined;
  }
}

const isEditor = (node: unknown): node is TokenEditor => {
  const value = node as Record<string, unknown> | null;
  return !!value && typeof value.getText === "function" && typeof value.getCursor === "function"
    && typeof value.insertTextAtCursor === "function" && typeof value.handleInput === "function" && typeof value.setText === "function";
};

/** The mounted editor, found by shape in the TUI tree (containers, stacks, layout root). */
export function findEditor(root: unknown, depth = 8): TokenEditor | undefined {
  if (isEditor(root)) return root;
  if (!root || typeof root !== "object" || depth <= 0) return undefined;
  const node = root as { children?: unknown; entries?: unknown; layoutRoot?: unknown; target?: unknown };
  const next: unknown[] = [];
  if (Array.isArray(node.children)) next.push(...node.children);
  if (Array.isArray(node.entries)) next.push(...node.entries.map((entry: { component?: unknown }) => entry?.component));
  if (node.layoutRoot) next.push(node.layoutRoot);
  if (node.target) next.push(node.target);
  for (const child of next) {
    const found = findEditor(child, depth - 1);
    if (found) return found;
  }
  return undefined;
}

const LEFT = ["\x1b[D", "\x02"];
const RIGHT = ["\x1b[C", "\x06"];
const keyFor = (keys: string[], binding: string): string | undefined => keys.find((key) => getKeybindings().matches(key, binding as never));

function deleteDirection(data: string): "back" | "forward" | undefined {
  const kb = getKeybindings();
  if (kb.matches(data, "tui.editor.deleteCharBackward" as never) || matchesKey(data, "shift+backspace")) return "back";
  if (kb.matches(data, "tui.editor.deleteCharForward" as never) || matchesKey(data, "shift+delete")) return "forward";
  return undefined;
}

function stepDirection(data: string): "left" | "right" | undefined {
  const kb = getKeybindings();
  if (kb.matches(data, "tui.editor.cursorLeft" as never)) return "left";
  if (kb.matches(data, "tui.editor.cursorRight" as never)) return "right";
  return undefined;
}

/** setText leaves the caret at the end; walk it to `target` through the editor's own arrows. */
function moveCursorTo(editor: TokenEditor, target: Cursor, text: string, handleInput: TokenEditor["handleInput"]): void {
  let steps = text.length + text.split("\n").length + 1;
  while (steps-- > 0) {
    const cursor = editor.getCursor();
    if (cursor.line === target.line && cursor.col === target.col) return;
    const before = cursor.line < target.line || (cursor.line === target.line && cursor.col < target.col);
    const key = before ? keyFor(RIGHT, "tui.editor.cursorRight") : keyFor(LEFT, "tui.editor.cursorLeft");
    if (!key) return;
    handleInput.call(editor, key);
  }
}

function snapCaret(editor: TokenEditor, handleInput: TokenEditor["handleInput"]): void {
  const text = editor.getText();
  const cursor = editor.getCursor();
  const snapped = snapCursorOutOfToken(text, cursor);
  if (snapped.line !== cursor.line || snapped.col !== cursor.col) moveCursorTo(editor, snapped, text, handleInput);
}

/** Patches one editor instance; returns the restore function. `onHover` gets the token under the pointer. */
export function patchEditor(editor: TokenEditor, store: ImagePathStore, onChange: () => void, onHover?: (number: string | undefined) => void): () => void {
  const originalInsert = editor.insertTextAtCursor;
  const originalPaste = editor.handlePaste;
  const originalInput = editor.handleInput;
  const originalMouse = editor.handleMouse;
  let disposed = false;
  const rewrite = (text: string) => rewriteClipboardPaths(text, nextImageNumber(editor.getText()), store);

  function insert(this: TokenEditor, text: string) {
    if (disposed) return originalInsert.call(this, text);
    originalInsert.call(this, rewrite(text));
    onChange();
  }
  function paste(this: TokenEditor, text: string) {
    if (disposed || !originalPaste) return originalPaste?.call(this, text);
    originalPaste.call(this, rewrite(text));
    onChange();
  }
  function input(this: TokenEditor, data: string) {
    if (disposed) return originalInput.call(this, data);
    if (!editor.isInPaste) {
      // Snap first so a printable character cannot land inside a token.
      snapCaret(this, originalInput);
      const direction = deleteDirection(data);
      const edit = direction ? atomicImageTokenDelete(this.getText(), this.getCursor(), direction) : undefined;
      if (edit) {
        if (editor.jumpMode != null) editor.jumpMode = null;
        const saved = editor.pastes instanceof Map && editor.pastes.size > 0 ? new Map(editor.pastes) : undefined;
        const counter = editor.pasteCounter;
        this.setText(edit.text);
        if (saved && editor.pastes instanceof Map && editor.pastes.size === 0) {
          editor.pastes = saved;
          if (typeof counter === "number") editor.pasteCounter = counter;
        }
        moveCursorTo(this, edit.cursor, edit.text, originalInput);
        onChange();
        return;
      }
      const step = stepDirection(data);
      const covering = step ? imageTokenCovering(this.getText(), this.getCursor()) : undefined;
      if (step && covering) {
        const { line, col } = this.getCursor();
        if (step === "right" && col === covering.start) {
          moveCursorTo(this, { line, col: covering.end }, this.getText(), originalInput);
          onChange();
          return;
        }
        if (step === "left" && col === covering.end) {
          moveCursorTo(this, { line, col: covering.start }, this.getText(), originalInput);
          onChange();
          return;
        }
      }
    }
    originalInput.call(this, data);
    if (!editor.isInPaste) snapCaret(this, originalInput);
    onChange();
  }

  function mouse(this: TokenEditor, event: Parameters<NonNullable<TokenEditor["handleMouse"]>>[0]) {
    const result = originalMouse?.call(this, event);
    if (disposed) return result;
    if (event.type === "click") {
      // A click can land anywhere in the text; never inside a token.
      snapCaret(this, originalInput);
      onChange();
    } else if (event.type === "move" && onHover) {
      const at = textPositionAt(this as PointerEditor, event.x, event.y, event.width ?? (this as PointerEditor).lastWidth ?? 0);
      onHover(at ? imageTokenAtCursor(this.getText(), at) : undefined);
    }
    return result;
  }

  editor.insertTextAtCursor = insert;
  if (originalPaste) editor.handlePaste = paste;
  editor.handleInput = input;
  if (originalMouse) editor.handleMouse = mouse;
  return () => {
    disposed = true;
    if (originalMouse && editor.handleMouse === mouse) editor.handleMouse = originalMouse;
    if (editor.insertTextAtCursor === insert) editor.insertTextAtCursor = originalInsert;
    if (originalPaste && editor.handlePaste === paste) editor.handlePaste = originalPaste;
    if (editor.handleInput === input) editor.handleInput = originalInput;
  };
}

export interface ImagePeek {
  number: string;
  path: string;
  /** The loaded picture, for the shelf; never sent anywhere by the peek. */
  image?: ImageAttachment;
  lines(width: number): string[];
}

/** Text peek of the image under the caret (or of `number`): name, kind, size and folder. */
export function peekFor(editor: TokenEditor, store: ImagePathStore, load = loadImage, at?: string): ImagePeek | undefined {
  const number = at ?? imageTokenAtCursor(editor.getText(), editor.getCursor());
  const path = number ? store.get(number) : undefined;
  if (!number || !path) return undefined;
  const image = load(path);
  if (!image) return undefined;
  const location = formatImageLocation(path, homedir(), number);
  const size = getImageDimensions(image.data, image.mimeType) ?? undefined;
  const lines = [`[image-${number}] · ${location.source}`, imageFallback(image.mimeType, size, location.name), location.directory];
  return { number, path, image, lines: (width) => lines.map((line) => truncateWithMarker(line, Math.max(1, width))) };
}

export interface ImageTokens {
  /** Attach to the editor now mounted in `root` (a no-op when it is already attached). */
  sync(root: unknown): void;
  peek(): ImagePeek | undefined;
  transform(text: string, images: ImageAttachment[]): { text: string; images: ImageAttachment[] } | undefined;
  dispose(): void;
}

export function createImageTokens(onPeekChange: () => void, options: { hover?: boolean } = {}): ImageTokens {
  const store: ImagePathStore = new Map();
  let editor: TokenEditor | undefined;
  let restore: (() => void) | undefined;
  let peek: ImagePeek | undefined;
  let peekKey = "";
  let hovered: string | undefined;
  // Called after every keystroke and pointer move: only a peek moving to another token reads the file.
  const update = (): void => {
    const number = hovered ?? (editor ? imageTokenAtCursor(editor.getText(), editor.getCursor()) : undefined);
    const key = number ? `${number}:${store.get(number) ?? ""}` : "";
    if (key === peekKey) return;
    peekKey = key;
    peek = editor && key ? peekFor(editor, store, loadImage, number) : undefined;
    onPeekChange();
  };
  const hover = (number: string | undefined): void => {
    if (number === hovered) return;
    hovered = number;
    update();
  };
  const detach = (): void => {
    restore?.();
    restore = undefined;
    editor = undefined;
    hovered = undefined;
  };
  return {
    sync(root) {
      const found = findEditor(root);
      if (found === editor) return;
      detach();
      if (!found) return;
      editor = found;
      // Typing, pasting or clicking puts the peek back on the caret.
      const edited = (): void => {
        hovered = undefined;
        update();
      };
      restore = patchEditor(found, store, edited, options.hover ? hover : undefined);
    },
    peek: () => peek,
    transform(text, images) {
      const result = transformSubmittedText(text, store, loadImage, images);
      peekKey = "";
      hovered = undefined;
      if (peek) {
        peek = undefined;
        onPeekChange();
      }
      return result.text === text && result.images.length === images.length ? undefined : result;
    },
    dispose() {
      detach();
      store.clear();
      peek = undefined;
      peekKey = "";
    },
  };
}
