import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";

export type SidebarSide = "left" | "right";
export type PaneStrategy = "widget" | "column";
import type { ConfiguredMode as LayoutMode } from "./modes.js";
import { isPaletteId } from "./theme/palettes.js";
import { APPEARANCE_MODES, type AppearanceMode } from "./theme/catalog.js";

export interface UiConfig {
  version: 1;
  side: SidebarSide;
  width: number;
  mode: LayoutMode;
  /** `system`, a sidebar-only palette, or a catalog theme (which also sets Pi's theme). */
  palette: string;
  /** auto follows the terminal's light/dark appearance; light and dark pin it. */
  appearance: AppearanceMode;
  pane: PaneStrategy;
  /** Diff cards for edit/write and grouped reads; applies to new tool rows. */
  toolCards: boolean;
  /** `[image-N]` paste tokens with a sidebar peek. */
  imageTokens: boolean;
  /** Tokens per second in the status line while a reply streams. */
  tokenRate: boolean;
  /** The running MCP server and tool in the status line. */
  mcpActivity: boolean;
}

export const FEATURE_KEYS = ["toolCards", "imageTokens", "tokenRate", "mcpActivity"] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export const MIN_SIDEBAR_WIDTH = 15;
export const MAX_SIDEBAR_WIDTH = 40;

export const DEFAULT_UI_CONFIG: UiConfig = { version: 1, side: "right", width: 24, mode: "full", palette: "catppuccin-mocha", appearance: "auto", pane: "column",
  toolCards: true, imageTokens: true, tokenRate: true, mcpActivity: true,
};

const MODES: readonly LayoutMode[] = ["auto", "full", "focused", "wide"];

const fail = (message: string): never => {
  throw new Error(`invalid ui config: ${message}`);
};

/** Persisted interface preferences; the pane adapter and the settings hub read this. */
export function parseUiConfig(raw: unknown): UiConfig {
  if (raw === undefined) return { ...DEFAULT_UI_CONFIG };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) fail("expected an object");
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).length === 0) return { ...DEFAULT_UI_CONFIG };

  const side = value.side ?? DEFAULT_UI_CONFIG.side;
  if (side !== "left" && side !== "right") fail(`side must be left or right`);

  const width = value.width ?? DEFAULT_UI_CONFIG.width;
  if (typeof width !== "number" || !Number.isFinite(width) || width < MIN_SIDEBAR_WIDTH || width > MAX_SIDEBAR_WIDTH) {
    fail(`width must be between ${MIN_SIDEBAR_WIDTH} and ${MAX_SIDEBAR_WIDTH}`);
  }

  const mode = value.mode ?? DEFAULT_UI_CONFIG.mode;
  if (typeof mode !== "string" || !(MODES as readonly string[]).includes(mode)) fail(`mode must be one of ${MODES.join(", ")}`);

  const palette = value.palette ?? DEFAULT_UI_CONFIG.palette;
  if (!isPaletteId(palette)) fail("palette must be system, a palette or a theme from /ui theme");

  const appearance = value.appearance ?? DEFAULT_UI_CONFIG.appearance;
  if (!(APPEARANCE_MODES as readonly unknown[]).includes(appearance)) fail(`appearance must be one of ${APPEARANCE_MODES.join(", ")}`);

  const pane = value.pane ?? DEFAULT_UI_CONFIG.pane;
  if (pane !== "widget" && pane !== "column") fail("pane must be widget or column");

  const features = {} as Record<FeatureKey, boolean>;
  for (const key of FEATURE_KEYS) {
    const flag = value[key] ?? DEFAULT_UI_CONFIG[key];
    if (typeof flag !== "boolean") fail(`${key} must be true or false`);
    features[key] = flag as boolean;
  }

  return { version: 1, side: side as SidebarSide, width: width as number, mode: mode as LayoutMode, palette: palette as string, appearance: appearance as AppearanceMode, pane: pane as PaneStrategy, ...features };
}

export function loadUiConfig(): UiConfig {
  return loadConfig("ui", parseUiConfig);
}

export function saveUiConfig(config: UiConfig): void {
  saveConfig("ui", config);
}
