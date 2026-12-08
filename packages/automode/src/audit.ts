import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { GateAction } from "./gate.js";

export interface AuditEntry {
  at: number;
  tool: string;
  target?: string;
  action: GateAction;
  reason: string;
  source?: string;
}

export interface AuditLog {
  append(entry: AuditEntry): void;
  read(): AuditEntry[];
  /** Empties the log. */
  clear?(): void;
}

const DEFAULT_MAX = 500;

/**
 * Bounded JSONL audit. Rotation rewrites the newest `maxEntries` lines; a
 * malformed line is skipped rather than failing the gate.
 */
export function createAuditLog(file: string, options: { maxEntries?: number } = {}): AuditLog {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX;

  const read = (): AuditEntry[] => {
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    const entries: AuditEntry[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const value = JSON.parse(line) as AuditEntry;
        if (value && typeof value.at === "number" && typeof value.tool === "string") entries.push(value);
      } catch {
        // A torn or hand-edited line is not evidence; keep the rest.
      }
    }
    return entries;
  };

  const rotate = (entries: AuditEntry[]): void => {
    mkdirSync(dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`, { mode: 0o600 });
    renameSync(temp, file);
  };

  return {
    read,
    clear() {
      try {
        rmSync(file, { force: true });
      } catch {
        // nothing to clear
      }
    },
    append(entry) {
      mkdirSync(dirname(file), { recursive: true });
      const entries = read();
      entries.push(entry);
      if (entries.length > maxEntries) rotate(entries.slice(entries.length - maxEntries));
      else writeFileSync(file, `${JSON.stringify(entry)}\n`, { flag: "a", mode: 0o600 });
    },
  };
}
