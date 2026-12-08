import { sliceByColumn, truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";
import { COLUMN_LEASE_KEY, columnLease, type ColumnLease } from "@anorebel/pi-ano-shared";

export interface PaneTerminal {
  rows: number;
  columns: number;
}

export interface PaneTui {
  terminal: PaneTerminal;
  render(width: number): readonly string[];
  requestRender?(): void;
}

export interface PaneOptions {
  width: number;
  side?: "left" | "right";
  minMainWidth?: number;
}

export interface PaneHandle {
  setWidth(width: number): void;
  setHidden(hidden: boolean): void;
  readonly mounted: boolean;
  dispose(): void;
}

export type SidebarRenderer = (width: number) => string[];

/** Structural probe: a host we can compose, and that nobody has patched yet. */
export function canMount(tui: unknown): tui is PaneTui {
  if (tui === null || typeof tui !== "object") return false;
  const value = tui as Record<string, unknown>;
  if (typeof value.render !== "function") return false;
  const terminal = value.terminal as Record<string, unknown> | undefined;
  return Boolean(terminal && typeof terminal.rows === "number" && typeof terminal.columns === "number");
}

const PATCHED = Symbol.for("pi-ano.pane.patched");
const MIN_SIDEBAR = 12;
const DEFAULT_MIN_MAIN = 20;

function pad(line: string, width: number): string {
  const clipped = truncateToWidth(line, width, "", true);
  const missing = width - visibleWidth(clipped);
  return missing > 0 ? clipped + " ".repeat(missing) : clipped;
}

/**
 * Composes the host render with a right column by wrapping `tui.render`.
 * This is the only version-sensitive UI code; when the probe fails the caller
 * uses the widget fallback instead.
 */
export function mountPane(tui: PaneTui, sidebar: SidebarRenderer, options: PaneOptions): PaneHandle {
  if (!canMount(tui)) throw new Error("this host cannot mount the pane adapter");

  const raw = tui.render;
  const original = raw.bind(tui) as (width: number) => string[];
  const minMain = options.minMainWidth ?? DEFAULT_MIN_MAIN;
  const side = options.side ?? "right";
  let width = options.width;
  let hidden = false;
  let mounted = true;

  const patched = function render(available: number): string[] {
    const sidebarWidth = hidden ? 0 : Math.min(Math.max(MIN_SIDEBAR, width), Math.max(0, available - minMain));
    if (sidebarWidth < MIN_SIDEBAR) return original(available);

    const mainWidth = Math.max(0, available - sidebarWidth);
    const main = original(mainWidth);
    const sideLines = sidebar(sidebarWidth);
    const rows = Math.max(main.length, sideLines.length);
    const lines: string[] = [];
    for (let index = 0; index < rows; index += 1) {
      const mainLine = pad(sliceByColumn(main[index] ?? "", 0, mainWidth, true), mainWidth);
      const sideLine = pad(sideLines[index] ?? "", sidebarWidth);
      lines.push(side === "left" ? sideLine + mainLine : mainLine + sideLine);
    }
    return lines;
  };
  (patched as unknown as Record<symbol, boolean>)[PATCHED] = true;

  tui.render = patched;

  return {
    get mounted() {
      return mounted;
    },
    setWidth(next) {
      width = Math.max(MIN_SIDEBAR, Math.floor(next));
      tui.requestRender?.();
    },
    setHidden(next) {
      hidden = next;
      tui.requestRender?.();
    },
    dispose() {
      if (!mounted) return;
      mounted = false;
      if (tui.render === patched) tui.render = raw;
    },
  };
}

export function isPatched(render: unknown): boolean {
  return typeof render === "function" && Boolean((render as unknown as Record<symbol, boolean>)[PATCHED]);
}

export interface ReserveOptions {
  side: "left" | "right";
  /** A fixed width, or one read on every render so the column follows terminal resizes. */
  columns: number | (() => number);
}

const reservedWidth = (columns: ReserveOptions["columns"]): number =>
  Math.max(0, Math.floor(typeof columns === "function" ? columns() : columns));

export interface ReservedColumn {
  dispose(): void;
  readonly columns: number;
}

/**
 * Narrows the host render to leave a blank column for a separate sidebar surface
 * (an overlay). Used only by the experimental column mount.
 */
export function reserveColumn(tui: PaneTui, options: ReserveOptions): ReservedColumn {
  if (!canMount(tui)) throw new Error("this host cannot reserve a pane column");
  const raw = tui.render;
  const original = raw.bind(tui) as (width: number) => string[];
  let columns = reservedWidth(options.columns);
  let mounted = true;

  const patched = function render(available: number): string[] {
    columns = reservedWidth(options.columns);
    const reserved = Math.min(columns, Math.max(0, available - 1));
    const mainWidth = Math.max(0, available - reserved);
    const main = original(mainWidth);
    const blank = " ".repeat(reserved);
    return main.map((line) => {
      const fitted = pad(sliceByColumn(line, 0, mainWidth, true), mainWidth);
      return options.side === "right" ? fitted + blank : blank + fitted;
    });
  };

  tui.render = patched;
  return {
    get columns() {
      return columns;
    },
    dispose() {
      if (!mounted) return;
      mounted = false;
      if (tui.render === patched) tui.render = raw;
    },
  };
}

interface RenderNode {
  render(width: number): readonly string[];
  children?: readonly unknown[];
}

const isEditor = (node: unknown): boolean => {
  const value = node as Record<string, unknown> | undefined;
  return typeof value?.getText === "function" && typeof value.handleInput === "function";
};

/** True while the slot shows the editor; false while a dialog (ask, confirm, select) replaces it. */
export function holdsEditor(node: unknown): boolean {
  return isEditor(node) || (((node as RenderNode | undefined)?.children ?? []) as unknown[]).some(isEditor);
}

/** Index of the top-level child holding the editor, or -1 when the host's tree isn't recognised. */
export function editorIndex(children: readonly unknown[]): number {
  return children.findIndex(holdsEditor);
}

export interface UpperReserveOptions extends ReserveOptions {
  /** Updated on every render: the screen rows above the editor (all rows when no editor is found). */
  onUpperRows(rows: number): void;
}

/**
 * Like reserveColumn, but only above the editor: the transcript is rendered narrower
 * beside the sidebar, while the editor and everything below it keep the full width.
 * Falls back to a full-height column when the host's children don't include an editor.
 */
export function reserveUpperColumn(tui: PaneTui, options: UpperReserveOptions): ReservedColumn {
  if (!canMount(tui)) throw new Error("this host cannot reserve a pane column");
  const raw = tui.render;
  const original = raw.bind(tui) as (width: number) => string[];
  let columns = reservedWidth(options.columns);
  let mounted = true;
  let slot: RenderNode | undefined;

  const patched = function render(available: number): string[] {
    columns = reservedWidth(options.columns);
    const reserved = Math.min(columns, Math.max(0, available - 1));
    const mainWidth = Math.max(0, available - reserved);
    const blank = " ".repeat(reserved);
    const beside = (line: string) => {
      const fitted = pad(sliceByColumn(line, 0, mainWidth, true), mainWidth);
      return options.side === "right" ? fitted + blank : blank + fitted;
    };
    const children = ((tui as unknown as RenderNode).children ?? []) as RenderNode[];
    // Pi swaps dialogs into the editor's container, so remember the container, not the editor
    let split = slot ? children.indexOf(slot) : -1;
    if (split < 0) {
      split = editorIndex(children);
      slot = split < 0 ? undefined : children[split];
    }
    if (split < 0) {
      options.onUpperRows(tui.terminal.rows);
      return original(mainWidth).map(beside);
    }
    // a dialog in the slot sits beside the sidebar, which then reaches down to it
    const cut = holdsEditor(children[split]) ? split : split + 1;
    const upper = children.slice(0, cut).flatMap((child) => [...child.render(mainWidth)]);
    const lower = children.slice(cut).flatMap((child) => [...child.render(available)]);
    // overlays are placed on the screen: the last `rows` lines are what's visible
    options.onUpperRows(Math.max(0, Math.min(tui.terminal.rows, upper.length + lower.length) - lower.length));
    return [...upper.map(beside), ...lower];
  };

  tui.render = patched;
  return {
    get columns() {
      return columns;
    },
    dispose() {
      if (!mounted) return;
      mounted = false;
      if (tui.render === patched) tui.render = raw;
    },
  };
}

/** Renders `target` only while `show()` holds; mouse events follow the rendering. */
export function conditionalSlot(target: Component, show: () => boolean): Component {
  return {
    render: (width) => (show() ? [...target.render(width)] : []),
    invalidate: () => target.invalidate?.(),
    handleMouse: (event) => (show() ? target.handleMouse?.(event) : undefined),
    // lets tree walkers (the image-token editor lookup) see through the slot
    target,
  } as Component;
}

/** Where a column lease sits, for dialogs that should center beside it instead of covering it. */
export type LeaseGeometry = ColumnLease;
const LEASE_KEY = COLUMN_LEASE_KEY;
type LeaseRoot = { [LEASE_KEY]?: LeaseGeometry };

export function publishLease(geometry: LeaseGeometry | undefined): void {
  const root = globalThis as LeaseRoot;
  if (geometry) root[LEASE_KEY] = geometry;
  else delete root[LEASE_KEY];
}

export const currentLease = columnLease;
