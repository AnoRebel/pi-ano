// Adapted from pi-slate (MIT, Gagan Devagiri)
import { paletteColors } from "../theme/palettes.js";

export type DiffColors = {
  fg: string;
  contextBg: string;
  addBg: string;
  removeBg: string;
  addWordBg: string;
  removeWordBg: string;
  lineNumberFg: string;
  borderFg: string;
  headerFg: string;
};

export type DiffConfig = {
  /** A Shiki bundled theme id. */
  theme: string;
  splitMinWidth: number;
  colors: DiffColors;
};

const SHIKI: Record<string, string> = {
  "catppuccin-mocha": "catppuccin-mocha",
  "catppuccin-latte": "catppuccin-latte",
  "tokyo-night": "tokyo-night",
  "black-metal": "github-dark",
};

/** Blend `fg` over `bg` at `alpha`. */
export function mixHex(fg: string, bg: string, alpha: number): string {
  const channel = (hex: string, start: number) => parseInt(hex.slice(start, start + 2), 16);
  const out = [1, 3, 5].map((start) => Math.round(channel(bg, start) + (channel(fg, start) - channel(bg, start)) * alpha));
  return `#${out.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Diff colors come from the pi-ano palette. `system` follows the host theme's light/dark name,
 * using the Latte or Tokyo Night roles for the tints.
 */
export function diffAppearance(paletteId: string, hostTheme?: string): DiffConfig {
  const light = /light|latte|day/i.test(hostTheme ?? "");
  const id = paletteColors(paletteId) ? paletteId : light ? "catppuccin-latte" : "tokyo-night";
  const colors = paletteColors(id)!;
  const bg = colors.bg!;
  const theme = paletteColors(paletteId) ? SHIKI[id]! : light ? "github-light" : "github-dark";
  return {
    theme,
    splitMinWidth: 100,
    colors: {
      fg: colors.text!,
      contextBg: bg,
      addBg: mixHex(colors.success!, bg, 0.1),
      removeBg: mixHex(colors.error!, bg, 0.12),
      addWordBg: mixHex(colors.success!, bg, 0.25),
      removeWordBg: mixHex(colors.error!, bg, 0.3),
      lineNumberFg: colors.muted!,
      borderFg: colors.border!,
      headerFg: colors.accent!,
    },
  };
}

export function ansiColor(hex: string, background = false): string {
  const rgb = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `\x1b[${background ? 48 : 38};2;${rgb.join(";")}m`;
}

/** Never allow source text or paths to issue terminal control sequences. */
export function diffText(text: string): string {
  return text.replace(/\t/g, "    ").replace(/[\x00-\x1f\x7f-\x9f]/g,
    (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, "0")}`);
}

export const DIFF_MAX_BYTES = 256 * 1024;
export const DIFF_MAX_ROWS = 2000;
