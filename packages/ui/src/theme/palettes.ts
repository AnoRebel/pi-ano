import { catalogEntry, counterpart, entryPalette, THEME_CATALOG, type Appearance } from "./catalog.js";

export interface Palette {
  id: string;
  name: string;
  dark: boolean;
  colors: Record<string, string>;
}

export interface ThemeLike {
  fg(role: string, text: string): string;
}

const PALETTES: Palette[] = [
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    dark: true,
    colors: {
      accent: "#7aa2f7",
      success: "#9ece6a",
      warning: "#e0af68",
      error: "#f7768e",
      muted: "#6b7690",
      border: "#3b4261",
      selectedBg: "#292e42",
      text: "#c0caf5",
      bg: "#1e1e2e",
    },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    dark: false,
    colors: {
      accent: "#1e66f5",
      success: "#40a02b",
      warning: "#df8e1d",
      error: "#d20f39",
      muted: "#8c8fa1",
      border: "#bcc0cc",
      selectedBg: "#ccd0da",
      text: "#4c4f69",
      bg: "#eff1f5",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    dark: true,
    colors: {
      accent: "#7aa2f7",
      success: "#9ece6a",
      warning: "#e0af68",
      error: "#f7768e",
      muted: "#565f89",
      border: "#2f3549",
      selectedBg: "#283457",
      text: "#c0caf5",
      bg: "#1a1b26",
    },
  },
  {
    id: "black-metal",
    name: "Black Metal",
    dark: true,
    colors: { accent: "#c7c7c7", success: "#8f8f8f", warning: "#bdbdbd", error: "#e0e0e0", muted: "#6f6f6f", border: "#2a2a2a", selectedBg: "#1c1c1c", text: "#d7d7d7", bg: "#0a0a0a" },
  },
];

export function listPalettes(): { id: string; name: string; dark: boolean }[] {
  return [{ id: "system", name: "System default", dark: false }, ...PALETTES.map(({ id, name, dark }) => ({ id, name, dark }))];
}

const catalogColors = new Map<string, Record<string, string>>();

/** A palette's role colors (hex): a built-in palette or a catalog theme; undefined for `system` and unknown ids. */
export function paletteColors(id: string): Readonly<Record<string, string>> | undefined {
  const own = PALETTES.find((palette) => palette.id === id)?.colors;
  if (own) return own;
  const item = catalogEntry(id);
  if (!item) return undefined;
  let colors = catalogColors.get(id);
  if (!colors) catalogColors.set(id, (colors = entryPalette(item)));
  return colors;
}

export function paletteColor(id: string, role: string): string | undefined {
  return paletteColors(id)?.[role];
}

/** `system`, a built-in palette, or a catalog theme name. */
export function isPaletteId(id: unknown): id is string {
  return typeof id === "string" && (id === "system" || PALETTES.some((palette) => palette.id === id) || catalogEntry(id) !== undefined);
}

/** The palette to show on a light or dark background: Mocha and Latte swap, catalog themes use their sibling. */
export function effectivePalette(id: string, appearance: Appearance): string {
  if (catalogEntry(id)) return counterpart(id, appearance);
  const own = PALETTES.find((palette) => palette.id === id);
  if (!own || own.dark === (appearance === "dark")) return id;
  return appearance === "light" ? "catppuccin-latte" : "catppuccin-mocha";
}

/** The closest built-in palette, for surfaces keyed by built-in ids (diff cards' Shiki theme). */
export function builtinPalette(id: string): string {
  const item = catalogEntry(id);
  if (!item) return id;
  if (item.name.includes("tokyo-night")) return "tokyo-night";
  if (item.name.includes("black-metal")) return "black-metal";
  return item.appearance === "light" ? "catppuccin-latte" : "catppuccin-mocha";
}

/** Choices for pickers: System, the sidebar-only palettes, then every catalog theme by family. */
export function paletteChoices(): { label: string; value: string; group: string }[] {
  return [
    { label: "System default", value: "system", group: "Follow Pi" },
    ...PALETTES.map((palette) => ({ label: palette.name, value: palette.id, group: "Sidebar only" })),
    ...THEME_CATALOG.map((item) => ({ label: `${item.family} · ${item.label}`, value: item.name, group: item.family })),
  ];
}

const hexToAnsi = (hex: string, text: string): string => {
  const value = hex.replace("#", "");
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `\u001b[38;2;${red};${green};${blue}m${text}\u001b[0m`;
};

/**
 * System keeps the host theme; a palette colors known roles and falls back per role.
 * A function id is read on every call, so a palette that follows light/dark needs no rebuild.
 */
export function resolveTheme(theme: ThemeLike, paletteId: string | (() => string)): ThemeLike {
  if (typeof paletteId === "string" && !paletteColors(paletteId)) return theme;
  const current = typeof paletteId === "string" ? () => paletteId : paletteId;
  return {
    fg(role, text) {
      const color = paletteColors(current())?.[role];
      return color ? hexToAnsi(color, text) : theme.fg(role, text);
    },
  };
}

export interface ThemePicker {
  ids(): string[];
  current(): { id: string; name: string; dark: boolean };
  next(): void;
  previous(): void;
  select(id: string): void;
}

export function createThemePicker(initial = "system"): ThemePicker {
  const options = listPalettes();
  let index = Math.max(0, options.findIndex((option) => option.id === initial));

  return {
    ids: () => options.map((option) => option.id),
    current: () => options[index] as { id: string; name: string; dark: boolean },
    next() {
      index = (index + 1) % options.length;
    },
    previous() {
      index = (index - 1 + options.length) % options.length;
    },
    select(id) {
      const found = options.findIndex((option) => option.id === id);
      if (found >= 0) index = found;
    },
  };
}
