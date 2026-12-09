// Adapted from pi-slate (MIT, Gagan Devagiri)
import { matchesKey, truncateToWidth, wrapTextWithAnsi, type Component, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { mountDialog, type DialogUi } from "../dialogs/host.js";

interface InspectorTheme {
  fg(role: string, text: string): string;
}

/** Rows the inspector body gets: 85% of the screen minus the title, two rules and the hint row. */
const bodyRows = (rows: number): number => Math.max(1, Math.min(24, Math.floor(rows * 0.85)) - 4);

/** A scrollable read-only view of one sidebar item or panel; Esc, q or Enter closes it. */
export function inspectorView(title: string, text: string, rows: () => number, theme?: InspectorTheme, onClose?: () => void, repaint?: () => void): Component {
  const paint = (role: string, value: string) => (typeof theme?.fg === "function" ? theme.fg(role, value) : value);
  let offset = 0;
  let height = 1;
  let count = 0;
  const scroll = (delta: number): void => {
    offset = Math.max(0, Math.min(offset + delta, Math.max(0, count - height)));
    repaint?.();
  };
  return {
    render(width: number): string[] {
      const inner = Math.max(1, width - 2);
      const lines = text.split("\n").flatMap((line) => (line ? wrapTextWithAnsi(line, inner) : [""]));
      height = bodyRows(rows());
      count = lines.length;
      offset = Math.min(offset, Math.max(0, count - height));
      // padded to the full width so the transcript behind never shows through
      const shown = lines.slice(offset, offset + height).map((line) => truncateToWidth(` ${line}`, width, "", true));
      const more = count > height ? `${offset + shown.length}/${count} · ` : "";
      const rule = paint("border", "─".repeat(Math.max(0, width)));
      return [
        paint("accent", truncateToWidth(` ${title}`, width, "", true)),
        rule,
        ...shown,
        rule,
        paint("muted", truncateToWidth(` ${more}↑↓/wheel scroll · Esc closes`, width, "", true)),
      ];
    },
    handleInput(data: string): void {
      if (matchesKey(data, "escape") || matchesKey(data, "enter") || data === "q" || matchesKey(data, "ctrl+c")) onClose?.();
      else if (matchesKey(data, "up")) scroll(-1);
      else if (matchesKey(data, "down")) scroll(1);
      else if (matchesKey(data, "pageUp")) scroll(-height);
      else if (matchesKey(data, "pageDown")) scroll(height);
    },
    handleMouse(event: TuiMouseEvent) {
      if (event.type !== "wheel") return undefined;
      scroll(event.wheelDelta ?? 0);
      return { handled: true, render: true };
    },
    invalidate() {},
  };
}

/** Opens the inspector as a centered dialog; resolves when it closes. Hosts without custom UI skip it. */
export async function openInspector(ui: Partial<DialogUi>, title: string, text: string, theme?: InspectorTheme): Promise<void> {
  if (typeof ui.custom !== "function") return;
  await mountDialog(ui as DialogUi, (tui, _theme, _keys, done) =>
    inspectorView(title, text, () => tui.terminal.rows, theme, () => done(undefined), () => tui.requestRender()), { placement: "centered" });
}
