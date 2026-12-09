// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Applying catalog themes to Pi, and following the terminal's light/dark appearance.
 *
 * Like pi-slate, detection is Pi's own: Pi queries the terminal's colors (OSC 10/11), listens for
 * light/dark reports (DEC mode 2031), then reads COLORFGBG, then assumes dark. Pi also follows the
 * terminal natively for a `light/dark` theme setting, so "auto" persists that pair and Pi does the
 * rest on the next start. Within the session the pair is shown as an unsaved theme instance and
 * swapped here on each report. Every host API is feature-detected: Pi 1.8 and Pi 1.7 (Pi-Bolt 1.4)
 * both have them, older hosts keep the theme they have.
 */
import * as sdk from "@earendil-works/pi-coding-agent";
import { catalogEntry, counterpart, themePair, type Appearance, type AppearanceMode } from "./catalog.js";

export type { AppearanceMode } from "./catalog.js";

type Rgb = { r: number; g: number; b: number };
type Result = { success: boolean; error?: string };

/** The parts of the host's TUI this uses; all optional. */
export interface AppearanceTui {
  queryTerminalColors?(options: { timeoutMs: number }): Promise<{ background?: Rgb; foreground?: Rgb }>;
  onTerminalColorSchemeChange?(listener: (scheme: Appearance) => void): () => void;
  setTerminalColorSchemeNotifications?(enabled: boolean): void;
}

/** The parts of `ctx.ui` this uses; all optional so older hosts degrade to "unsupported". */
export interface ThemeUi {
  readonly theme?: unknown;
  setTheme?(theme: never): Result;
  getTheme?(name: string): unknown;
}

const luminance = ({ r, g, b }: Rgb): number => {
  const linear = (value: number) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};

/** Light text on the background means dark; without a distinct foreground, the WCAG midpoint decides. */
export function backgroundAppearance(background: Rgb, foreground?: Rgb): Appearance {
  const bg = luminance(background);
  if (foreground) {
    const fg = luminance(foreground);
    if (Math.abs(fg - bg) > 0.05) return fg > bg ? "dark" : "light";
  }
  return bg < 0.179 ? "dark" : "light";
}

/** COLORFGBG's background index, classified like Pi and Vim: 0-6 and 8 dark, 7 and 9-15 light. */
export function colorFgBgAppearance(env: Record<string, string | undefined> = process.env): Appearance | undefined {
  const bg = env.COLORFGBG?.split(";").at(-1)?.trim();
  if (!bg || !/^\d{1,2}$/.test(bg)) return undefined;
  const index = Number(bg);
  if (index > 15) return undefined;
  return index <= 6 || index === 8 ? "dark" : "light";
}

/** The live Pi theme's appearance (Pi 1.7+); Pi tracks the terminal for `system` and light/dark pairs. */
export function themeAppearance(theme: unknown): Appearance | undefined {
  try {
    const value = (theme as { appearance?: unknown } | undefined)?.appearance;
    return value === "light" || value === "dark" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The terminal's appearance now: its reported background, then a light/dark report, then COLORFGBG,
 * then dark. The color query is bounded by `timeoutMs` and runs off the startup path.
 */
export async function detectTerminalAppearance(tui: AppearanceTui | undefined, reported?: Appearance, env = process.env, timeoutMs = 100): Promise<Appearance> {
  if (typeof tui?.queryTerminalColors === "function") {
    try {
      const colors = await tui.queryTerminalColors({ timeoutMs });
      if (colors?.background) return backgroundAppearance(colors.background, colors.foreground);
    } catch {
      // fall through to the reported scheme and the environment
    }
  }
  return reported ?? colorFgBgAppearance(env) ?? "dark";
}

/**
 * Calls `onChange` with the terminal's appearance whenever it reports a light/dark switch.
 * Returns the unsubscribe, or undefined when the host's TUI has no color-scheme reports.
 */
export function followTerminal(tui: AppearanceTui | undefined, onChange: (appearance: Appearance) => void): (() => void) | undefined {
  if (typeof tui?.onTerminalColorSchemeChange !== "function") return undefined;
  let latest = 0;
  const stop = tui.onTerminalColorSchemeChange((scheme) => {
    const ticket = ++latest;
    void detectTerminalAppearance(tui, scheme).then((appearance) => {
      if (ticket === latest) onChange(appearance);
    });
  });
  tui.setTerminalColorSchemeNotifications?.(true);
  return stop;
}

type SettingsLike = { getTheme?(): string | undefined; setTheme(theme: string): void; flush?(): Promise<void> };
export type SettingsFactory = (cwd: string) => SettingsLike;

const hostSettings: SettingsFactory | undefined = (() => {
  const manager = (sdk as { SettingsManager?: { create?: (cwd: string) => SettingsLike } }).SettingsManager;
  return typeof manager?.create === "function" ? (cwd: string) => manager.create!(cwd) : undefined;
})();

/**
 * Writes Pi's `theme` setting through Pi's own SettingsManager (global settings in the agent dir,
 * so PI_CODING_AGENT_DIR is honored). Only the `theme` key changes; Pi's /settings reverts it.
 */
export async function persistThemeSetting(cwd: string, value: string, create: SettingsFactory | undefined = hostSettings): Promise<boolean> {
  if (!create) return false;
  try {
    const settings = create(cwd);
    if (settings.getTheme?.() !== value) settings.setTheme(value);
    await settings.flush?.();
    return true;
  } catch {
    return false;
  }
}

/** Shows a theme without saving it (a Theme instance); false when the host cannot. */
export function previewTheme(ui: ThemeUi, name: string): Result {
  if (typeof ui.getTheme !== "function" || typeof ui.setTheme !== "function") return { success: false, error: "this Pi cannot preview themes" };
  const theme = ui.getTheme(name);
  if (!theme) return { success: false, error: `theme ${name} is not loaded; run /reload` };
  return ui.setTheme(theme as never);
}

export interface ApplyResult {
  ok: boolean;
  /** The theme now on screen. */
  shown?: string;
  /** Pi's saved `theme` setting after the change. */
  saved?: string;
  error?: string;
}

/**
 * Applies a catalog theme (or `system`, or any other Pi theme name) to Pi.
 * Fixed light/dark goes through `ctx.ui.setTheme(name)`, which Pi saves itself. Auto saves Pi's
 * `light/dark` pair and shows the side for `appearance` now.
 */
export async function applyPiTheme(ui: ThemeUi, cwd: string, name: string, mode: AppearanceMode, appearance: Appearance, create: SettingsFactory | undefined = hostSettings): Promise<ApplyResult> {
  if (typeof ui.setTheme !== "function") return { ok: false, error: "this Pi cannot switch themes" };
  if (!catalogEntry(name)) {
    const result = ui.setTheme(name as never);
    return result.success ? { ok: true, shown: name, saved: name } : { ok: false, error: result.error ?? `could not load ${name}` };
  }
  if (mode !== "auto") {
    const shown = counterpart(name, mode);
    const result = ui.setTheme(shown as never);
    return result.success ? { ok: true, shown, saved: shown } : { ok: false, error: result.error ?? `could not load ${shown}` };
  }
  const shown = counterpart(name, appearance);
  const pair = themePair(name);
  let result = previewTheme(ui, shown);
  // A host that cannot show an unsaved instance saves the name first; the pair is written after it.
  if (!result.success) result = ui.setTheme(shown as never);
  if (!result.success) return { ok: false, error: result.error ?? `could not load ${shown}` };
  const saved = await persistThemeSetting(cwd, pair, create);
  return saved ? { ok: true, shown, saved: pair } : { ok: true, shown, error: "Pi's settings could not be written; the theme applies to this session only" };
}
