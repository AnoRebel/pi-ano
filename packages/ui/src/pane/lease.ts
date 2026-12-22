import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { HStack, sliceByColumn, VStack, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { createSidebarDrag } from "./drag.js";
import { conditionalSlot, currentLease, editorIndex, holdsEditor, publishLease, reserveUpperColumn, type ReservedColumn } from "./adapter.js";

export interface ColumnLeaseOptions {
  ui: Pick<ExtensionUIContext, "custom">;
  side: "left" | "right";
  /** Sidebar width as a percentage of terminal columns (15–40). */
  percent: number;
  sidebar(width: number): string[];
  /** Pads the column below the sidebar's rows (default: spaces). */
  blank?(width: number): string;
  /** Mouse events over the sidebar (fullscreen hosts only); true when handled. */
  mouse?(event: TuiMouseEvent): boolean;
  /** Dragging the inner border resizes the sidebar live; called once on release with the new percent. */
  resize?(percent: number): void;
}

export interface ColumnLease {
  refresh(): void;
  dispose(): void;
  columns(): number;
}

interface FullscreenTui {
  mode?: string;
  layoutRoot?: Component;
  setLayoutRoot?(component: Component | undefined): void;
  showOverlay?(component: Component, options?: Record<string, unknown>): unknown;
}

/**
 * Keeps a persistent sidebar beside the main UI.
 *
 * Fullscreen hosts get a real split through the viewport layout root (the main
 * content is re-rendered narrower, so nothing is covered). Other hosts fall back
 * to a non-capturing overlay plus a reserved column.
 */
export function mountColumnLease(options: ColumnLeaseOptions): ColumnLease {
  let tui: TUI | undefined;
  let reserve: ReservedColumn | undefined;
  let restoreLayout: (() => void) | undefined;
  let finish: (() => void) | undefined;
  let upperRows: number | undefined;
  // True while the fullscreen split draws the sidebar; the overlay then stays hidden. Read by the
  // overlay's own `visible` option, which every host honours (Pi-Bolt shows the overlay without going
  // through the TUI object the factory gets, so patching its showOverlay is not enough).
  let split = false;
  let percent = options.percent;
  // read live: tui.terminal.columns follows resizes, and Pi re-renders on resize
  const reservedColumns = (): number => (tui ? Math.round((tui.terminal.columns * percent) / 100) : 0);
  const geometry = { side: options.side, columns: reservedColumns };
  let disposed = false;

  const resize = options.resize;
  const drag = resize
    ? createSidebarDrag({
        side: options.side,
        total: () => tui?.terminal.columns ?? 0,
        percent: () => percent,
        set: (next) => {
          percent = next;
        },
        commit: resize,
      })
    : undefined;

  const promise = options.ui.custom<undefined>(
    (nextTui, theme, _keys, done) => {
      tui = nextTui;
      publishLease(geometry);
      (nextTui as unknown as Record<string, unknown>).__piAnoColumnLease = true;
      finish = () => done(undefined);

      // while dragging, the border being dragged is drawn bold in the accent color
      const fg = (theme as { fg?(color: string, text: string): string } | undefined)?.fg;
      const handle = typeof fg === "function" ? fg.call(theme, "accent", "┃") : "┃";
      const edge = (line: string, width: number): string =>
        options.side === "right" ? handle + sliceByColumn(line, 1, width - 1, true) : sliceByColumn(line, 0, width - 1, true) + handle;
      const panel: Component = {
        render: (width: number) => {
          // only the rows above the editor; the editor and footer below keep the full width
          const rows = Math.min(nextTui.terminal.rows, upperRows ?? nextTui.terminal.rows);
          const lines = options.sidebar(width).slice(0, rows);
          const filler = options.blank?.(width) ?? " ".repeat(Math.max(0, width));
          while (lines.length < rows) lines.push(filler);
          return drag?.dragging() && width > 1 ? lines.map((line) => edge(line, width)) : lines;
        },
        // event.y is the sidebar row: the panel is drawn from the top of its box
        handleMouse: (event) => drag?.handle(event) ?? (options.mouse?.(event) ? { handled: true, render: true } : undefined),
        invalidate() {},
      };

      const adapted = nextTui as unknown as FullscreenTui;
      if (adapted.mode === "fullscreen" && adapted.layoutRoot && typeof adapted.setLayoutRoot === "function") {
        const originalRoot = adapted.layoutRoot;

        // Pi's fullscreen hit test skips layout containers whose handleMouse is its own Container's and
        // asks the boxes under the pointer instead. Our stacks come from this package's pi-tui copy, whose
        // Container handler is a different function in a local or bundled install, so Pi would call it:
        // it routes by row only, sending transcript clicks, presses and the wheel to the sidebar row
        // (no text selection, a full transcript layout per wheel step). Use the host's handler.
        const hostMouse = (originalRoot as { handleMouse?: unknown }).handleMouse;
        const adopt = <T extends Component>(stack: T): T => {
          (stack as { handleMouse?: unknown }).handleMouse = typeof hostMouse === "function" && (originalRoot as { layoutType?: string }).layoutType
            ? hostMouse
            : undefined;
          return stack;
        };
        const beside = (component: Component) => {
          const main = { component, basis: 0, grow: 1, shrink: 1, minSize: 20 };
          // no maxSize: the percent (15–40) bounds the column, so a drag or `wide` can pass 40 columns
          const side = { component: panel, basis: reservedColumns(), grow: 0, shrink: 1, minSize: 15 };
          const stack = adopt(new HStack(options.side === "right" ? [main, side] : [side, main]));
          // Stack copies `basis` once; make the sidebar's entry read it live so the split follows resizes.
          const entry = (stack as unknown as { entries: { component: Component }[] }).entries.find((item) => item.component === panel);
          if (entry) Object.defineProperty(entry, "basis", { get: reservedColumns, enumerable: true });
          return stack;
        };
        // Pi's fullscreen root is VStack[transcript, dock(pending, status, widgets, editor, widgets, footer)].
        // Split only the transcript so the dock keeps the full width; the editor's container appears
        // twice: beside the sidebar while it holds a dialog, in the dock while it holds the editor.
        // Any other shape: split the whole root.
        type Node = Component & { layoutType?: string; children?: Component[] };
        const vstack = (node: Node | undefined): node is Node => node?.layoutType === "vstack";
        const parts = (originalRoot as Node).children;
        const [transcript, dock] = parts?.length === 2 ? (parts as [Node, Node]) : [];
        const dockParts = dock?.children ?? [];
        const editorAt = editorIndex(dockParts);
        let root: Component;
        if (vstack(originalRoot as Node) && transcript && vstack(dock) && editorAt >= 0) {
          const slot = dockParts[editorAt]!;
          const dialog = () => !holdsEditor(slot);
          const upper = adopt(new VStack([
            { component: transcript, basis: 0, grow: 1, shrink: 1, minSize: 1 },
            { component: conditionalSlot(slot, dialog), basis: "auto", grow: 0, shrink: 0, minSize: 0 },
          ]));
          const lowerDock = adopt(new VStack(
            dockParts.map((component) =>
              component === slot
                ? { component: conditionalSlot(slot, () => !dialog()), shrink: 0, minSize: 0 }
                : { component, shrink: 1, minSize: 0 },
            ),
          ));
          root = adopt(new VStack([
            { component: beside(upper), basis: 0, grow: 1, shrink: 1, minSize: 1 },
            { component: lowerDock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
          ]));
        } else if (vstack(originalRoot as Node) && transcript && dock) {
          root = adopt(new VStack([
            { component: beside(transcript), basis: 0, grow: 1, shrink: 1, minSize: 1 },
            { component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
          ]));
        } else {
          root = beside(originalRoot);
        }
        adapted.setLayoutRoot(root);
        split = true;
        restoreLayout = () => {
          split = false;
          if (adapted.layoutRoot === root) adapted.setLayoutRoot?.(originalRoot);
        };
        return panel;
      }

      reserve = reserveUpperColumn(nextTui, {
        side: options.side,
        columns: reservedColumns,
        onUpperRows: (rows) => {
          upperRows = rows;
        },
      });
      return panel;
    },
    {
      overlay: true,
      overlayOptions: {
        anchor: options.side === "right" ? "top-right" : "top-left",
        width: `${options.percent}%`,
        maxHeight: "100%",
        margin: 0,
        nonCapturing: true,
        visible: () => !split,
      },
      onHandle: (handle) => {
        if (handle.isFocused()) handle.unfocus();
      },
    },
  );
  void promise.catch(() => {});

  return {
    refresh: () => tui?.requestRender(),
    columns: reservedColumns,
    dispose() {
      if (disposed) return;
      disposed = true;
      restoreLayout?.();
      restoreLayout = undefined;
      if (currentLease() === geometry) publishLease(undefined);
      reserve?.dispose();
      if (tui) delete (tui as unknown as Record<string, unknown>).__piAnoColumnLease;
      try {
        finish?.();
      } catch {
        // The overlay may already be closed by the host.
      }
    },
  };
}
