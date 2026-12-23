import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "../../src/memory/store";

export const DAY = 86_400_000;

/** A store in a fresh temp dir with a settable clock; never touches ~/.pi. */
export function tempStore(start = Date.parse("2026-12-01T12:00:00Z")) {
  const dir = mkdtempSync(join(tmpdir(), "pi-ano-memory-"));
  let now = start;
  const store = new MemoryStore({ root: join(dir, "memory"), now: () => now, env: {} });
  const project = join(dir, "proj");
  mkdirSync(join(project, ".git"), { recursive: true });
  return { store, dir, project, advance: (ms: number) => { now += ms; }, at: () => now };
}

export function idOf(result: { ok: boolean; value?: string; error?: string }): string {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
  return result.value!;
}
