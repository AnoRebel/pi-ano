/**
 * The pi-ano sidebar publishes its geometry on this global key (pi-ano-ui `publishLease`), so any
 * package can keep overlays out of it without depending on the UI package.
 */
export const COLUMN_LEASE_KEY = Symbol.for("pi-ano.column-lease.v1");

export interface ColumnLease {
  side: "left" | "right";
  columns(): number;
}

export function columnLease(): ColumnLease | undefined {
  return (globalThis as { [COLUMN_LEASE_KEY]?: ColumnLease })[COLUMN_LEASE_KEY];
}

/**
 * The columns left beside the sidebar, and the `offsetX` that centers an overlay in them.
 * The main column keeps at least 20 columns.
 */
export function mainColumn(columns: number): { columns: number; offsetX: number } {
  const lease = columnLease();
  const reserved = lease ? Math.min(Math.max(0, lease.columns()), Math.max(0, columns - 20)) : 0;
  if (!lease || reserved <= 0) return { columns, offsetX: 0 };
  const shift = Math.round(reserved / 2);
  return { columns: columns - reserved, offsetX: lease.side === "right" ? -shift : shift };
}
