// Ported from pi-sleep-agent's sleepkit/mine.py (MIT, Yunus Aydin); see ../../licenses/memory-LICENSE.
import { relayReason } from "./safety.js";
import type { BufferRecord, MemoryStore } from "./store.js";

export const MIN_SESSIONS = 2;
const MIN_CHARS = 12;
const MAX_CHARS = 2000;

/** Equality form: case and spacing folded, trailing punctuation dropped. Deliberately literal. */
export const normalize = (text: string): string =>
  (text ?? "").trim().replace(/[\s ]+/g, " ").toLowerCase().replace(/^[ .!?:;—-]+|[ .!?:;—-]+$/g, "");

export interface MinedInstruction {
  text: string;
  count: number;
  sessions: string[];
  project: string;
  ids: string[];
}

/** Instructions the user's own hand typed in more than one session of the same project. No model call. */
export function instructions(records: readonly BufferRecord[], minSessions = MIN_SESSIONS): MinedInstruction[] {
  const groups = new Map<string, MinedInstruction>();
  for (const record of records) {
    if (record.source !== "user" || record.relayed) continue;
    const text = (record.text ?? "").trim();
    // Records written before relay stamping existed are re-checked by shape.
    if (relayReason(text, {}) || text.length < MIN_CHARS || text.length > MAX_CHARS) continue;
    const key = `${normalize(text)}\0${record.project ?? ""}`;
    const group = groups.get(key) ?? { text, count: 0, sessions: [], project: record.project ?? "", ids: [] };
    group.count++;
    if (record.session && !group.sessions.includes(record.session)) group.sessions.push(record.session);
    if (group.ids.length < 8) group.ids.push(record.id);
    groups.set(key, group);
  }
  return [...groups.values()].filter((g) => g.sessions.length >= minSessions)
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}

/** Mined instructions become provisional preferences in the user's own words; promote stays a human act. */
export function mine(store: MemoryStore, options: { dryRun?: boolean; minSessions?: number } = {}): { instructions: number; added: string[]; skipped: string[] } {
  const rows = instructions(store.corpus(), options.minSessions);
  const added: string[] = [], skipped: string[] = [];
  for (const row of rows) {
    if (options.dryRun) { added.push(`(would add) ${row.text.slice(0, 70)}`); continue; }
    const result = store.addCandidate({
      text: row.text, kind: "preference", source: "user", trust: "observed", project: row.project, cwd: row.project,
      evidence: row.ids, notes: `mined: said verbatim in ${row.sessions.length} sessions`,
    });
    if (result.ok) added.push(result.value); else skipped.push(result.error);
  }
  return { instructions: rows.length, added, skipped };
}
