import { afterEach, expect, test } from "bun:test";
import { COLUMN_LEASE_KEY, mainColumn } from "../src/column";

const root = globalThis as Record<symbol, unknown>;
afterEach(() => {
  delete root[COLUMN_LEASE_KEY];
});

test("without a sidebar the main column is the whole terminal", () => {
  expect(mainColumn(120)).toEqual({ columns: 120, offsetX: 0 });
});

test("a right sidebar shrinks the main column and shifts overlays left by half its width", () => {
  root[COLUMN_LEASE_KEY] = { side: "right", columns: () => 40 };
  expect(mainColumn(160)).toEqual({ columns: 120, offsetX: -20 });
});

test("a left sidebar shifts overlays right, and the main column keeps at least 20 columns", () => {
  root[COLUMN_LEASE_KEY] = { side: "left", columns: () => 30 };
  expect(mainColumn(100)).toEqual({ columns: 70, offsetX: 15 });
  root[COLUMN_LEASE_KEY] = { side: "left", columns: () => 90 };
  expect(mainColumn(100)).toEqual({ columns: 20, offsetX: 40 });
});
