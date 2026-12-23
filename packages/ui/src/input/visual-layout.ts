/**
 * The editor's wrapped rows, across Pi versions: Pi 1.10 and earlier have `buildVisualLineMap(width)`,
 * Pi 1.11 has `getVisualLayout(width).rows`, and its `findCurrentVisualLine` / `moveToVisualLine` take
 * that layout instead of the rows. `handle` is what to pass to those two.
 */
export type VisualLine = { logicalLine: number; startCol: number; length: number };
export interface LayoutEditor {
  buildVisualLineMap?(width: number): VisualLine[];
  getVisualLayout?(width: number): { rows: VisualLine[] };
}

export function visualLayout(editor: LayoutEditor, width: number): { rows: VisualLine[]; handle: unknown } | undefined {
  if (typeof editor.getVisualLayout === "function") {
    const layout = editor.getVisualLayout(width);
    return Array.isArray(layout?.rows) ? { rows: layout.rows, handle: layout } : undefined;
  }
  if (typeof editor.buildVisualLineMap === "function") {
    const rows = editor.buildVisualLineMap(width);
    return Array.isArray(rows) ? { rows, handle: rows } : undefined;
  }
  return undefined;
}

export const hasVisualLayout = (editor: unknown): boolean =>
  typeof (editor as LayoutEditor | null)?.getVisualLayout === "function" || typeof (editor as LayoutEditor | null)?.buildVisualLineMap === "function";
