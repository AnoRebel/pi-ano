import type { PaneTui } from "./pane/adapter.js";
import { canMount, mountPane } from "./pane/adapter.js";
import type { SidebarSide } from "./config.js";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { truncateWithMarker } from "@anorebel/pi-ano-shared";

export type WidgetFactory = (tui: { terminal: { columns: number; rows: number } }, theme: unknown) => {
  render(width: number): string[];
  handleMouse?(event: TuiMouseEvent): { handled: boolean; render?: boolean } | undefined;
  invalidate(): void;
};

export interface HostUi {
  setWidget(key: string, content: string[] | WidgetFactory | undefined): void;
  setStatus?(key: string, value: string | undefined): void;
}

export interface HostContext {
  ui: HostUi;
  terminal?: { columns: number; rows: number };
}

export interface UiHostOptions {
  side: SidebarSide;
  width: number;
  /** Full-width panel lines used by the widget fallback and by the pane column. */
  sidebar(width: number): string[];
  status?: string | (() => string | undefined);
  /** A live TUI from a custom-component lease; without it the widget fallback is used. */
  tui?: PaneTui;
  /** Mouse events over the widget panels (fullscreen hosts only); true when handled. */
  mouse?(event: TuiMouseEvent): boolean;
}

export interface UiHost {
  mode: "pane" | "widget" | "none";
  refresh(): void;
  dispose(): void;
}

const WIDGET_KEY = "pi-ano-panels";
const STATUS_KEY = "pi-ano";
/** A third of the screen, never fewer than 3 rows: the transcript keeps the rest. */
const widgetRows = (rows: number): number => Math.max(3, Math.floor(rows / 3));

/**
 * Starts the visible UI with the best strategy the host allows: a real side
 * column when a TUI is available, otherwise the same panels as a widget above
 * the editor. Never throws into the session.
 */
export function startUiHost(ctx: HostContext, options: UiHostOptions): UiHost {
  const status = (): string | undefined => (typeof options.status === "function" ? options.status() : options.status);

  if (options.tui && canMount(options.tui)) {
    const pane = mountPane(options.tui, options.sidebar, { width: options.width, side: options.side });
    if (ctx.ui.setStatus) ctx.ui.setStatus(STATUS_KEY, status());
    return {
      mode: "pane",
      refresh() {
        options.tui?.requestRender?.();
      },
      dispose() {
        pane.dispose();
        if (ctx.ui.setStatus) ctx.ui.setStatus(STATUS_KEY, undefined);
      },
    };
  }

  if (!ctx.ui?.setWidget) return { mode: "none", refresh() {}, dispose() {} };

  let disposed = false;
  // Rows scrolled past at the top; kept across redraws, clamped to the panels' current height.
  let offset = 0;
  let overflow = 0;
  const draw = (): void => {
    if (disposed) return;
    // A component, not string[]: Pi caps string widgets at 10 lines and renders them at a fixed width.
    ctx.ui.setWidget(WIDGET_KEY, (tui) => ({
      render: (width) => {
        const lines = options.sidebar(Math.max(1, width));
        const rows = widgetRows(tui.terminal.rows);
        if (lines.length <= rows) {
          overflow = offset = 0;
          return lines;
        }
        // one row says how much is hidden, so cut-off panels are discoverable
        const visible = rows - 1;
        overflow = lines.length - visible;
        offset = Math.min(offset, overflow);
        const shown = lines.slice(offset, offset + visible);
        const below = lines.length - offset - visible;
        shown.push(truncateWithMarker(below > 0 ? `↓ ${below} more · wheel to scroll` : `↑ ${offset} above · wheel to scroll`, Math.max(1, width)));
        return shown;
      },
      handleMouse: (event) => {
        // panel rows sit `offset` rows further down than the widget row under the pointer
        if (options.mouse?.({ ...event, y: event.y + offset })) return { handled: true, render: true };
        if (event.type !== "wheel" || overflow === 0) return undefined;
        const next = Math.max(0, Math.min(overflow, offset + Math.sign(event.wheelDelta ?? 0) * 3));
        if (next === offset) return { handled: true, render: false };
        offset = next;
        return { handled: true, render: true };
      },
      invalidate() {},
    }));
    if (ctx.ui.setStatus) ctx.ui.setStatus(STATUS_KEY, status());
  };
  draw();

  return {
    mode: "widget",
    refresh: draw,
    dispose() {
      if (disposed) return;
      disposed = true;
      ctx.ui.setWidget(WIDGET_KEY, undefined);
      if (ctx.ui.setStatus) ctx.ui.setStatus(STATUS_KEY, undefined);
    },
  };
}
