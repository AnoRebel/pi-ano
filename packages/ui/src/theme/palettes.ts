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

/** A palette's role colors (hex), or undefined for `system` and unknown ids. */
export function paletteColors(id: string): Readonly<Record<string, string>> | undefined {
  return PALETTES.find((palette) => palette.id === id)?.colors;
}

export function paletteColor(id: string, role: string): string | undefined {
  return PALETTES.find((palette) => palette.id === id)?.colors[role];
}

const hexToAnsi = (hex: string, text: string): string => {
  const value = hex.replace("#", "");
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `\u001b[38;2;${red};${green};${blue}m${text}\u001b[0m`;
};

/** System keeps the host theme; a palette colors known roles and falls back per role. */
export function resolveTheme(theme: ThemeLike, paletteId: string): ThemeLike {
  const palette = PALETTES.find((entry) => entry.id === paletteId);
  if (!palette) return theme;
  return {
    fg(role, text) {
      const color = palette.colors[role];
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
