// Adapted from pi-slate (MIT, Gagan Devagiri)
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mainColumn } from "@anorebel/pi-ano-shared";
import { ThemeBrowser, SYSTEM_THEME, type BrowserTheme } from "./browser.js";
import { catalogEntry, counterpart, type Appearance } from "./catalog.js";
import { effectivePalette } from "./palettes.js";
import {
  applyPiTheme, colorFgBgAppearance, detectTerminalAppearance, followTerminal, previewTheme, themeAppearance,
  type AppearanceMode, type AppearanceTui, type ApplyResult, type SettingsFactory,
} from "./pi-theme.js";

export interface ThemeSettings {
  palette: string;
  appearance: AppearanceMode;
}

export interface ThemeControllerDeps {
  read(): ThemeSettings;
  /** Saves a changed palette or appearance in ui.json and redraws. */
  write(patch: Partial<ThemeSettings>): void;
  refresh(): void;
  /** Tests inject Pi's SettingsManager factory here. */
  settings?: SettingsFactory;
}

type ThemeCtx = Pick<ExtensionContext, "ui" | "cwd" | "mode">;

/**
 * Keeps Pi's theme and the sidebar palette together. The sidebar reads `palette(ctx)` on each
 * paint; in auto mode it takes the appearance of the theme Pi is showing, so both always agree.
 */
export function createThemeController(deps: ThemeControllerDeps) {
  let tui: AppearanceTui | undefined;
  let stopFollow: (() => void) | undefined;
  let followCtx: ThemeCtx | undefined;

  const appearance = (ctx: ThemeCtx | undefined): Appearance => {
    const mode = deps.read().appearance;
    if (mode !== "auto") return mode;
    return themeAppearance(ctx?.ui.theme) ?? colorFgBgAppearance() ?? "dark";
  };

  /** In auto mode with a catalog theme, swap Pi's theme on each terminal light/dark report. */
  const follow = (ctx: ThemeCtx | undefined): void => {
    const { palette, appearance: mode } = deps.read();
    const wanted = !!ctx && !!tui && mode === "auto" && catalogEntry(palette) !== undefined;
    if (!wanted) {
      stopFollow?.();
      stopFollow = undefined;
      followCtx = undefined;
      return;
    }
    followCtx = ctx;
    stopFollow ??= followTerminal(tui, (next) => {
      const current = deps.read();
      if (!followCtx || current.appearance !== "auto" || !catalogEntry(current.palette)) return;
      previewTheme(followCtx.ui, counterpart(current.palette, next));
      deps.refresh();
    });
  };

  const controller = {
    /** The host TUI, once a widget or dialog hands it over; starts following when wanted. */
    attach(next: unknown, ctx: ThemeCtx | undefined): void {
      if (!next) return;
      if (next !== tui) {
        stopFollow?.();
        stopFollow = undefined;
        tui = next as AppearanceTui;
      }
      follow(ctx);
    },
    appearance,
    /** The palette id the sidebar paints with now. */
    palette(ctx: ThemeCtx | undefined): string {
      return effectivePalette(deps.read().palette, appearance(ctx));
    },
    /** Applies the saved palette to Pi: catalog themes and `system` change Pi's theme, sidebar-only palettes do not. */
    async apply(ctx: ThemeCtx): Promise<ApplyResult | undefined> {
      const { palette, appearance: mode } = deps.read();
      if (palette !== SYSTEM_THEME && !catalogEntry(palette)) {
        follow(ctx);
        return undefined;
      }
      const now = mode === "auto" ? await detectTerminalAppearance(tui, themeAppearance(ctx.ui.theme)) : mode;
      const result = await applyPiTheme(ctx.ui, ctx.cwd, palette, mode, now, deps.settings);
      follow(ctx);
      deps.refresh();
      return result;
    },
    /** `/ui theme`: browse the catalog with a live preview. Resolves the kept theme, or undefined. */
    async browse(ctx: ThemeCtx): Promise<string | undefined> {
      if (ctx.mode !== "tui" || typeof ctx.ui.custom !== "function") {
        ctx.ui.notify("The theme browser needs the interactive terminal; use /ui theme <name>.", "info");
        return undefined;
      }
      const originalName = (ctx.ui.theme as { name?: string } | undefined)?.name;
      const original = originalName && typeof ctx.ui.getTheme === "function" ? ctx.ui.getTheme(originalName) : undefined;
      let previewed = false;
      let kept: string | undefined;
      const { palette, appearance: mode } = deps.read();
      try {
        const choice = await ctx.ui.custom<string | undefined>((nextTui, theme, _keys, done) => {
          controller.attach(nextTui, ctx);
          return new ThemeBrowser({
            theme: theme as unknown as BrowserTheme,
            rows: Math.max(3, Math.min(14, (nextTui.terminal?.rows ?? 24) - 14)),
            initial: palette,
            subtitle: `Appearance: ${mode}${mode === "auto" ? ` (${appearance(ctx)} now) · light/dark pairs follow the terminal` : ""} · /ui appearance`,
            preview: (name) => {
              previewed = true;
              const result = previewTheme(ctx.ui, name);
              return result.success || name === SYSTEM_THEME ? undefined : result.error;
            },
            done,
            requestRender: () => nextTui.requestRender(),
          });
        }, {
          overlay: true,
          overlayOptions: () => {
            const main = mainColumn(process.stdout.columns ?? 80);
            return { width: Math.max(30, Math.min(72, main.columns - 2)), maxHeight: "90%", anchor: "center", ...(main.offsetX ? { offsetX: main.offsetX } : {}) };
          },
        } as never);
        if (choice) {
          deps.write({ palette: choice });
          const result = await controller.apply(ctx);
          if (result && !result.ok) ctx.ui.notify(`Theme: ${result.error}`, "error");
          else {
            kept = choice;
            if (result?.error) ctx.ui.notify(`Theme: ${result.error}`, "warning");
          }
        }
      } finally {
        if (!kept && previewed) {
          // `system` by name keeps Pi following the terminal; any other theme comes back as it was.
          if (originalName === SYSTEM_THEME) ctx.ui.setTheme(SYSTEM_THEME);
          else if (original) ctx.ui.setTheme(original);
          deps.refresh();
        }
      }
      return kept;
    },
    dispose(): void {
      stopFollow?.();
      stopFollow = undefined;
      followCtx = undefined;
      tui = undefined;
    },
  };
  return controller;
}

export type ThemeController = ReturnType<typeof createThemeController>;
