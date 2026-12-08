export type LayoutMode = "full" | "focused" | "wide";
export type ConfiguredMode = "auto" | LayoutMode;

export interface ModeInput {
  columns: number;
  configured: ConfiguredMode;
  pinned?: LayoutMode | null;
}

export const FOCUSED_BELOW = 100;
export const WIDE_FROM = 240;

/** Mode A by default; focused on narrow terminals, wide on very wide ones, pins win. */
export function resolveMode(input: ModeInput): LayoutMode {
  if (input.pinned) return input.pinned;
  if (input.configured !== "auto") return input.configured;
  if (input.columns < FOCUSED_BELOW) return "focused";
  if (input.columns >= WIDE_FROM) return "wide";
  return "full";
}

export interface Drawer {
  visible(): boolean;
  open(): void;
  close(): void;
  toggle(): void;
  move(delta: number): void;
  jump(position: number): void;
  selected(): string | undefined;
  pin(): string | undefined;
  pinned(): LayoutMode | undefined;
}

/** Narrow-screen panel access: same panels, numbered jumps, explicit pin. */
export function createDrawer(panels: readonly string[], options: { pinned?: LayoutMode } = {}): Drawer {
  let open = false;
  let index = 0;
  let pinned = options.pinned;

  return {
    visible: () => open,
    open() {
      open = true;
    },
    close() {
      open = false;
    },
    toggle() {
      open = !open;
    },
    move(delta) {
      if (panels.length === 0) return;
      index = (index + delta + panels.length) % panels.length;
    },
    jump(position) {
      if (position >= 1 && position <= panels.length) index = position - 1;
    },
    selected: () => panels[index],
    pin() {
      const panel = panels[index];
      if (panel) pinned = "focused";
      open = false;
      return panel;
    },
    pinned: () => pinned,
  };
}
