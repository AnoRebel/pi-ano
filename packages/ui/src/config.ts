import { loadConfig, saveConfig } from "@anorebel/pi-ano-shared";

export type SidebarSide = "left" | "right";
export type PaneStrategy = "widget" | "column";
import type { ConfiguredMode as LayoutMode } from "./modes.js";
import { isPaletteId, listPalettes } from "./theme/palettes.js";
import { APPEARANCE_MODES, type AppearanceMode } from "./theme/catalog.js";
import { LAYOUT_PRESETS, type LayoutPreset } from "./layout/presets.js";
import { SIDEBAR_STYLES, type SidebarStyle } from "./panels/stack.js";

export const COMPOSER_STYLES = ["off", "comfortable", "compact"] as const;
export type ComposerStyle = (typeof COMPOSER_STYLES)[number];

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
  /** Folded thinking runs read "Thought"; the working row times a streaming run. */
  thinkingFold: boolean;
  /** GitHub alert blockquotes in replies drawn as colored callouts. */
  callouts: boolean;
  /** A receipt under each agent run: time, actions, and the tool log when expanded. */
  turnLog: boolean;
  /** The files an agent run changed through edit/write, under the run. */
  filesModified: boolean;
  /** Shell layout preset applied on top of the mode and width (see layout/presets.ts). */
  layout: LayoutPreset;
  /** Framed composer around the mounted editor; off leaves the editor untouched. */
  composer: ComposerStyle;
  /** Sidebar panels: slate (plain headers beside one thin rail) or boxed (a frame per panel). */
  sidebarStyle: SidebarStyle;
  /** Ctrl+A selects the prompt, Ctrl+C copies it, click toggles `[paste #N]`. */
  composerSelection: boolean;
  /** Shift+arrow and mouse-drag ranges in the input: Backspace removes, typing replaces, Ctrl+C copies. */
  textSelection: boolean;
  /** FILES sidebar panel: the working tree's git status, read off the render path. */
  filesPanel: boolean;
  /** Image shelf above the composer for the `[image-N]` under the caret: open, copy, picture. */
  imageShelf: boolean;
  /** Pointing at an `[image-N]` token peeks it too (fullscreen terminals report pointer moves). */
  imageHover: boolean;
  /** Pi's footer folder line joins its stats line when both fit on one row. */
  compactFooter: boolean;
  /** pi-ano-panels: remind the model of open rpiv-todo tasks after `todoReminderTurns` turns without a list update. */
  todoReminder: boolean;
  todoReminderTurns: number;
}

export const FEATURE_KEYS = ["toolCards", "imageTokens", "tokenRate", "mcpActivity", "thinkingFold", "callouts", "turnLog", "filesModified", "composerSelection", "textSelection", "imageShelf", "imageHover", "filesPanel", "todoReminder", "compactFooter"] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export const MIN_REMINDER_TURNS = 1;
export const MAX_REMINDER_TURNS = 20;

export const MIN_SIDEBAR_WIDTH = 15;
export const MAX_SIDEBAR_WIDTH = 40;

export const DEFAULT_UI_CONFIG: UiConfig = { version: 1, side: "right", width: 24, mode: "full", palette: "catppuccin-mocha", appearance: "auto", pane: "column",
  toolCards: true, imageTokens: true, tokenRate: true, mcpActivity: true,
  thinkingFold: true, callouts: true, turnLog: true, filesModified: true,
  layout: "workbench", composer: "off", sidebarStyle: "slate", composerSelection: false, textSelection: true, imageShelf: true, imageHover: false, filesPanel: true, compactFooter: true,
  todoReminder: true, todoReminderTurns: 3,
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

  const layout = value.layout ?? DEFAULT_UI_CONFIG.layout;
  if (typeof layout !== "string" || !(LAYOUT_PRESETS as readonly string[]).includes(layout)) fail(`layout must be one of ${LAYOUT_PRESETS.join(", ")}`);

  const composer = value.composer ?? DEFAULT_UI_CONFIG.composer;
  if (typeof composer !== "string" || !(COMPOSER_STYLES as readonly string[]).includes(composer)) fail(`composer must be one of ${COMPOSER_STYLES.join(", ")}`);

  const sidebarStyle = value.sidebarStyle ?? DEFAULT_UI_CONFIG.sidebarStyle;
  if (typeof sidebarStyle !== "string" || !(SIDEBAR_STYLES as readonly string[]).includes(sidebarStyle)) fail(`sidebarStyle must be one of ${SIDEBAR_STYLES.join(", ")}`);

  const todoReminderTurns = value.todoReminderTurns ?? DEFAULT_UI_CONFIG.todoReminderTurns;
  if (!Number.isInteger(todoReminderTurns) || (todoReminderTurns as number) < MIN_REMINDER_TURNS || (todoReminderTurns as number) > MAX_REMINDER_TURNS) {
    fail(`todoReminderTurns must be a whole number from ${MIN_REMINDER_TURNS} to ${MAX_REMINDER_TURNS}`);
  }

  const features = {} as Record<FeatureKey, boolean>;
  for (const key of FEATURE_KEYS) {
    const flag = value[key] ?? DEFAULT_UI_CONFIG[key];
    if (typeof flag !== "boolean") fail(`${key} must be true or false`);
    features[key] = flag as boolean;
  }

  return { version: 1, side: side as SidebarSide, width: width as number, mode: mode as LayoutMode, palette: palette as string, appearance: appearance as AppearanceMode, pane: pane as PaneStrategy,
    layout: layout as LayoutPreset, composer: composer as ComposerStyle, sidebarStyle: sidebarStyle as SidebarStyle, todoReminderTurns: todoReminderTurns as number, ...features };
}

export function loadUiConfig(): UiConfig {
  return loadConfig("ui", parseUiConfig);
}

export function saveUiConfig(config: UiConfig): void {
  saveConfig("ui", config);
}
