import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { Component, KeybindingsManager, TUI } from "@earendil-works/pi-tui";
import type { DialogPlacement } from "@anorebel/pi-ano-shared";
import { currentLease } from "../pane/adapter.js";

export type { DialogPlacement } from "@anorebel/pi-ano-shared";

export interface DialogViewport {
  rows: number;
  columns: number;
}

export type DialogBlockedKind = "question" | "permission" | "auth";

export interface DialogOptions {
  placement?: DialogPlacement;
  viewport?: DialogViewport;
  /** Content height the dialog needs; used by auto placement. */
  minHeight?: number;
  blocked?: { kind: DialogBlockedKind; message: string };
  /** Closes the dialog with `undefined` when aborted; a later reply is ignored. */
  signal?: AbortSignal;
}

export type DialogFactory<T> = (
  tui: TUI,
  theme: unknown,
  keybindings: KeybindingsManager,
  done: (value: T) => void,
) => Component | Promise<Component>;

export type DialogUi = Pick<ExtensionUIContext, "custom">;

/** Rows the host keeps for the header, status row and composer. */
export const INLINE_CHROME_ROWS = 8;

const CENTERED_OPTIONS = { width: "98%", maxHeight: "95%", margin: 1, anchor: "center" } as const;

/** Centered dialogs center in the main column when a sidebar is mounted, instead of covering it. */
export function centeredOptions(columns = process.stdout.columns ?? 80): Record<string, unknown> {
  const lease = currentLease();
  const reserved = lease ? Math.min(lease.columns(), Math.max(0, columns - 20)) : 0;
  if (!lease || reserved <= 0) return { ...CENTERED_OPTIONS };
  const width = Math.max(20, columns - reserved - 2);
  const shift = Math.round(reserved / 2);
  return { ...CENTERED_OPTIONS, width, offsetX: lease.side === "right" ? -shift : shift };
}

export function resolvePlacement(
  placement: DialogPlacement,
  viewport: DialogViewport,
  minHeight: number,
): "inline" | "centered" {
  if (placement !== "auto") return placement;
  const room = Math.max(0, Math.floor(viewport.rows) - INLINE_CHROME_ROWS);
  return minHeight <= room ? "inline" : "centered";
}

function terminalViewport(): DialogViewport {
  return { rows: process.stdout.rows ?? 24, columns: process.stdout.columns ?? 80 };
}

/**
 * One host for dialogs the toolkit owns. Inline is the default; centered is the
 * existing hub geometry. `blocked` is forwarded so terminals show Pi as waiting.
 * With a `signal`, aborting closes the dialog and resolves `undefined`.
 */
export function mountDialog<T>(ui: DialogUi, factory: DialogFactory<T>, options?: DialogOptions & { signal?: undefined }): Promise<T>;
export function mountDialog<T>(ui: DialogUi, factory: DialogFactory<T>, options: DialogOptions): Promise<T | undefined>;
export function mountDialog<T>(ui: DialogUi, factory: DialogFactory<T>, options: DialogOptions = {}): Promise<T | undefined> {
  const { signal } = options;
  if (signal?.aborted) return Promise.resolve(undefined);
  const viewport = options.viewport ?? terminalViewport();
  const placement = resolvePlacement(options.placement ?? "inline", viewport, options.minHeight ?? 0);
  const customOptions: Record<string, unknown> = {};
  if (options.blocked) customOptions.blocked = options.blocked;
  if (placement === "centered") {
    customOptions.overlay = true;
    // resolved when shown, so a sidebar mounted or resized meanwhile is respected
    customOptions.overlayOptions = () => centeredOptions();
  }
  let close: (() => void) | undefined;
  const mounted = ui.custom<T | undefined>((tui, theme, keybindings, done) => {
    let settled = false;
    const finish = (value: T | undefined) => {
      if (settled) return;
      settled = true;
      done(value);
    };
    if (signal) {
      close = () => finish(undefined);
      signal.addEventListener("abort", close, { once: true });
      if (signal.aborted) {
        close();
        return { render: () => [], invalidate: () => {} };
      }
    }
    return factory(tui, theme, keybindings, finish);
  }, customOptions as Parameters<DialogUi["custom"]>[1]);
  return signal ? mounted.finally(() => close && signal.removeEventListener("abort", close)) : mounted;
}
