import { isKeyRelease, matchesKey, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { openInspector } from "./inspector.js";
import { CLEAR_ITEM, PANEL_TITLES, type PanelData, type PanelId, type PanelSpot, type PanelStack } from "./stack.js";

/** Focuses the sidebar. Free in Pi's defaults and in pi-ano (shift+tab automode, alt+s stash, ctrl+alt+s fleet). */
export const SIDEBAR_FOCUS_KEY = "ctrl+alt+f";
export const FOCUSED_HINT = "↑↓ Enter i x Esc";

type InputResult = { consume?: boolean; data?: string } | undefined;

export interface SidebarUi {
  onTerminalInput?(handler: (data: string) => InputResult): () => void;
  custom?: unknown;
  notify?(message: string, level?: "info" | "warning" | "error"): void;
}

export interface SidebarControlsOptions {
  stack: PanelStack;
  ui: SidebarUi;
  /** Full-text panel data for the inspector (lines not cut to the sidebar width). */
  details(id: PanelId): PanelData | undefined;
  /** Expands or collapses a panel (the caller keeps its own expanded set in sync). */
  toggle(id: PanelId): void;
  /** Clears a panel's finished items; nothing happens when it has none. */
  clear?(id: PanelId): void;
  /** Repaints the sidebar; the caller bumps its render-cache version. */
  changed(): void;
  /** Rows drawn above the panels (the image peek), so mouse rows map to panel rows. */
  offset(): number;
  /** True when SIDEBAR_FOCUS_KEY is registered; the hint names it, else `/ui focus`. */
  shortcut: boolean;
  theme?: { fg(role: string, text: string): string };
}

export interface SidebarControls {
  mouse(event: TuiMouseEvent): boolean;
  /** Enters or leaves keyboard focus; false when this host has no input hook. */
  toggleFocus(): boolean;
  focused(): boolean;
  /** The hint for the sidebar's bottom border. */
  footer(): string | undefined;
  dispose(): void;
}

const isMouse = (data: string): boolean => data.startsWith("\x1b[<") || data.startsWith("\x1b[M");

/** Mouse and keyboard for the panel stack: click headers to toggle, wheel to scroll, keys to move and inspect. */
export function createSidebarControls(options: SidebarControlsOptions): SidebarControls {
  const { stack } = options;
  let focused = false;
  let stopInput: (() => void) | undefined;
  let inspecting = false;

  const inspect = (spot: PanelSpot): void => {
    if (inspecting || typeof options.ui.custom !== "function") return;
    const data = options.details(spot.id) ?? { summary: "-" };
    const lines = data.available === false ? [data.unavailableReason ?? "not available"] : [...(data.lines ?? [])];
    const title = PANEL_TITLES[spot.id];
    const text = spot.item >= 0 ? (data.details?.[spot.item] ?? lines[spot.item] ?? "") : [data.summary, "", ...lines].join("\n");
    // the dialog takes the keys while open; give them back after
    inspecting = true;
    stopInput?.();
    stopInput = undefined;
    void openInspector(options.ui as Parameters<typeof openInspector>[0], spot.item >= 0 ? `${title} · ${spot.item + 1}/${lines.length}` : title, text, options.theme)
      .catch(() => {})
      .finally(() => {
        inspecting = false;
        if (focused) listen();
      });
  };

  /** Enter on a header toggles it; on a line opens the inspector. */
  const activate = (spot: PanelSpot): void => {
    if (spot.item === CLEAR_ITEM) options.clear?.(spot.id);
    else if (spot.item === -1) options.toggle(spot.id);
    else if (spot.item >= 0) inspect(spot);
  };

  const leave = (): void => {
    focused = false;
    stopInput?.();
    stopInput = undefined;
    stack.setCursor(undefined);
    options.changed();
  };

  const keys = (data: string): InputResult => {
    if (isKeyRelease(data) || isMouse(data)) return undefined;
    const cursor = stack.cursor();
    if (matchesKey(data, "escape") || matchesKey(data, SIDEBAR_FOCUS_KEY)) {
      leave();
      return { consume: true };
    }
    if (matchesKey(data, "up")) stack.move(-1);
    else if (matchesKey(data, "down")) stack.move(1);
    else if (matchesKey(data, "pageUp")) stack.move(-5);
    else if (matchesKey(data, "pageDown")) stack.move(5);
    else if (matchesKey(data, "enter") || matchesKey(data, "space")) {
      if (cursor) activate(cursor);
    } else if (data === "i" || matchesKey(data, "right")) {
      if (cursor) inspect(cursor);
    } else if (data === "x") {
      if (cursor) options.clear?.(cursor.id);
    } else if (matchesKey(data, "left")) {
      if (cursor && !stack.states().find((state) => state.id === cursor.id)?.collapsed) options.toggle(cursor.id);
    } else {
      // anything else goes back to the editor, keystroke included
      leave();
      return undefined;
    }
    options.changed();
    return { consume: true };
  };

  const listen = (): void => {
    stopInput?.();
    stopInput = options.ui.onTerminalInput?.(keys);
  };

  return {
    mouse(event) {
      const spot = stack.hit(event.y - options.offset());
      if (!spot) return false;
      if (event.type === "wheel") {
        const delta = event.wheelDelta ?? 0;
        const cursor = stack.cursor();
        // with the keyboard cursor in this panel the wheel moves it, so the view follows
        if (delta && cursor?.id === spot.id && cursor.item >= 0) stack.setCursor({ id: spot.id, item: Math.max(0, cursor.item + delta) });
        else if (delta && stack.overflowing(spot.id)) stack.scroll(spot.id, delta);
        else return false;
        options.changed();
        return true;
      }
      if (event.type !== "press" || event.button !== "left" || spot.item === -2) return false;
      if (focused) stack.setCursor(spot);
      activate(spot);
      options.changed();
      return true;
    },
    toggleFocus() {
      if (focused) {
        leave();
        return true;
      }
      if (typeof options.ui.onTerminalInput !== "function") return false;
      focused = true;
      listen();
      if (!stack.cursor()) stack.move(0);
      options.changed();
      return true;
    },
    focused: () => focused,
    footer() {
      if (focused) return FOCUSED_HINT;
      if (typeof options.ui.onTerminalInput !== "function") return undefined;
      return options.shortcut ? SIDEBAR_FOCUS_KEY : "/ui focus";
    },
    dispose() {
      focused = false;
      stopInput?.();
      stopInput = undefined;
    },
  };
}
