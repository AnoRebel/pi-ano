// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Shell layout presets. They do not add a second layout system: each preset only adjusts the
 * mode and sidebar width that `modes.ts` and the pane column already use.
 *
 * - workbench: pi-ano's own rules (the configured mode and width).
 * - quiet: pi-slate's quiet workbench; a short or narrow terminal keeps the composer and drops
 *   the rail (focused mode) instead of squeezing it.
 * - slate: quiet, plus pi-slate's rail sizing: 20% of the terminal, at least 28 and at most 40
 *   columns, and never leaving the main column under 32.
 */
import type { LayoutMode } from "../modes.js";

export const LAYOUT_PRESETS = ["workbench", "quiet", "slate"] as const;
export type LayoutPreset = (typeof LAYOUT_PRESETS)[number];

export const QUIET_MIN_COLUMNS = 100;
export const QUIET_MIN_ROWS = 30;
export const SIDEBAR_MIN_TERMINAL_WIDTH = 60;
export const SIDEBAR_MIN_WIDTH = 28;
export const SIDEBAR_DEFAULT_RATIO = 0.2;
export const SIDEBAR_DEFAULT_MAX_WIDTH = 40;
export const SIDEBAR_MAIN_MIN_WIDTH = SIDEBAR_MIN_TERMINAL_WIDTH - SIDEBAR_MIN_WIDTH;

/** Rail columns for a terminal width; 0 when the terminal is too narrow for any rail. */
export function clampSidebarColumns(totalWidth: number, columns: number): number {
  if (totalWidth < SIDEBAR_MIN_TERMINAL_WIDTH) return 0;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(Math.max(0, totalWidth - SIDEBAR_MAIN_MIN_WIDTH), columns));
}

/** pi-slate's default rail: 20% of the terminal, capped at 40 columns. */
export function slateRailColumns(totalWidth: number): number {
  return clampSidebarColumns(totalWidth, Math.min(SIDEBAR_DEFAULT_MAX_WIDTH, Math.floor(totalWidth * SIDEBAR_DEFAULT_RATIO)));
}

/** Quiet workbench: short or narrow viewports keep the composer, not a cramped rail. */
export function quietHidesRail(columns: number, rows: number): boolean {
  return columns < QUIET_MIN_COLUMNS || rows < QUIET_MIN_ROWS;
}

export interface PresetInput {
  preset: LayoutPreset;
  mode: LayoutMode;
  /** Sidebar width in percent of the terminal, as the pane column takes it. */
  percent: number;
  columns: number;
  rows: number;
}

/** The mode and sidebar percent after the preset; workbench returns its input unchanged. */
export function applyLayoutPreset(input: PresetInput): { mode: LayoutMode; percent: number } {
  const { preset, mode, percent, columns, rows } = input;
  if (preset === "workbench") return { mode, percent };
  if (quietHidesRail(columns, rows)) return { mode: "focused", percent };
  if (preset === "quiet" || mode !== "full") return { mode, percent };
  const rail = slateRailColumns(columns);
  return { mode, percent: rail > 0 ? Math.max(1, Math.round((rail * 100) / columns)) : percent };
}

/** Image shelf height: pi-slate's preview budget, a fifth of the screen between 4 and 10 rows. */
export function shelfImageRows(rows: number): number {
  return Math.min(10, Math.max(4, Math.floor(Math.max(0, rows) / 5)));
}
