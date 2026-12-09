// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Drag the sidebar's inner border to resize it (fullscreen hosts, which report mouse events).
 * A left press on the border column starts the drag and captures the pointer; drag events move
 * the border live (a repaint only when the column count changes); the release commits once.
 */
import type { TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH } from "../config.js";

/** The transcript never gets narrower than this while dragging (pi-slate's main-column floor). */
export const DRAG_MAIN_MIN = 32;

/** Sidebar percent for `columns` on a `total`-column terminal: 15–40%, keeping the main column ≥ 32. */
export function dragPercent(total: number, columns: number): number {
  if (total < 1) return MIN_SIDEBAR_WIDTH;
  const most = Math.floor((Math.max(0, total - DRAG_MAIN_MIN) * 100) / total);
  const percent = Math.min(Math.round((columns * 100) / total), most);
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, percent));
}

const columnsOf = (total: number, percent: number): number => Math.round((total * percent) / 100);

export interface SidebarDragOptions {
  side: "left" | "right";
  /** Terminal columns, read live. */
  total(): number;
  percent(): number;
  /** Live width while dragging. */
  set(percent: number): void;
  /** Called once on release when the width changed. */
  commit(percent: number): void;
}

export interface SidebarDrag {
  /** Handles the event when it belongs to a drag; undefined lets clicks and the wheel through. */
  handle(event: TuiMouseEvent): TuiMouseEventResult | undefined;
  dragging(): boolean;
}

export function createSidebarDrag(options: SidebarDragOptions): SidebarDrag {
  let drag: { screenX: number; columns: number; percent: number } | undefined;
  // the border is the sidebar's inner column: its first on the right, its last on the left
  const onEdge = (event: TuiMouseEvent): boolean => (options.side === "right" ? event.x === 0 : event.x === event.width - 1);

  const finish = (): TuiMouseEventResult => {
    const start = drag?.percent;
    drag = undefined;
    const end = options.percent();
    if (end !== start) options.commit(end);
    return { handled: true, render: true };
  };

  return {
    dragging: () => drag !== undefined,
    handle(event) {
      if (drag) {
        if (event.type === "drag" || event.type === "move") {
          const delta = options.side === "right" ? drag.screenX - event.screenX : event.screenX - drag.screenX;
          const total = options.total();
          const before = options.percent();
          const next = dragPercent(total, drag.columns + delta);
          if (next === before) return { handled: true, render: false };
          options.set(next);
          return { handled: true, render: columnsOf(total, next) !== columnsOf(total, before) };
        }
        // a lost release (button let go outside the terminal) ends on the next press
        if (event.type === "release" || event.type === "press") return finish();
        return { handled: true, render: false };
      }
      if (event.type !== "press" || event.button !== "left" || !onEdge(event)) return undefined;
      const percent = options.percent();
      drag = { screenX: event.screenX, columns: columnsOf(options.total(), percent), percent };
      return { handled: true, capture: true, render: true };
    },
  };
}
