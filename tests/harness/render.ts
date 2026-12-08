import { expect } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";

export function assertLinesFit(lines: readonly string[], width: number): void {
  for (const line of lines) {
    expect(visibleWidth(line)).toBeLessThanOrEqual(width);
  }
}

export function assertExactWidth(lines: readonly string[], width: number): void {
  for (const line of lines) {
    expect(visibleWidth(line)).toBe(width);
  }
}
