import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

/** Keep ANSI sequences (ESC included) but flatten newlines and strip other C0/C1 controls. */
const oneLine = (text: string): string =>
  text
    .replace(/[\r\n]+/g, " ")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f-\x9f]/g, "");

/**
 * One rendered line, padded or truncated to exactly `width` visible columns.
 * ANSI styling is preserved so themed frames keep their colors.
 */
export function fitLine(text: string, width: number): string {
  if (width <= 0) return "";
  return truncateToWidth(oneLine(text), width, "", true);
}

/** Truncate to `width` columns, ending with a marker when content is lost. */
export function truncateWithMarker(text: string, width: number, marker = "…"): string {
  if (width <= 0) return "";
  const clean = oneLine(text);
  if (visibleWidth(clean) <= width) return clean;
  const ellipsis = visibleWidth(marker) < width ? marker : "";
  return truncateToWidth(clean, width, ellipsis);
}

/** Content height clamped to the space a viewport leaves for it. */
export function boundedHeight(contentHeight: number, viewportHeight: number): number {
  return Math.max(0, Math.min(Math.floor(contentHeight), Math.floor(viewportHeight)));
}

/** Wrap to at most `width` columns per line, preserving ANSI styling. */
export function wrapCell(text: string, width: number): string[] {
  if (width <= 0) return [];
  return wrapTextWithAnsi(oneLine(text), width);
}
