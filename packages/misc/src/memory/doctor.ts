// Ported from pi-sleep-agent's store.doctor and consolidate gates (MIT, Yunus Aydin); see ../../licenses/memory-LICENSE.
import { BUFFER_WINDOW, hoursSince, isKept, similarity, type Candidate, type MemoryStore, type StoreData } from "./store.js";

/** (stale weeks, unused weeks) per kind: how long a quiet stretch is normal. Report-only; nothing expires. */
export const KIND_LIFETIME_WEEKS: Record<string, [number, number]> = {
  fact: [4, 8],
  preference: [13, 26],
  procedure: [8, 12],
  warning: [52, 52],
};
const DEFAULT_LIFETIME: [number, number] = [4, 8];
/** Injections that make "served and ignored" evidence rather than one session that ended early. */
export const MIN_SERVED_IGNORED = 2;
const CONTRADICTION_OVERLAP = 0.5;
const CORRECTION = /\b(?:no longer|not any ?more|instead of|rather than|replaced|deprecated|obsolete|stopped? (?:using|working)|used to|previously|but now|do(?:es)? not|don't|doesn't|isn't|aren't|wasn't|weren't)\b/i;

export interface Finding {
  issue: string;
  [key: string]: unknown;
}

/** Orders two records by the claim's own time: event_at when both state one, else capture ts, else id. */
export function olderNewer(a: Candidate, b: Candidate): [Candidate, Candidate] {
  const [ca, cb] = a.event_at && b.event_at ? [a.event_at, b.event_at] : [a.ts, b.ts];
  if (ca && cb && ca !== cb) return ca < cb ? [a, b] : [b, a];
  if (ca !== cb) return !ca ? [a, b] : [b, a];
  return a.id <= b.id ? [a, b] : [b, a];
}

/** Read-only hygiene report over the store; never changes a record. */
export function doctor(store: MemoryStore, options: { stale?: string; data?: StoreData } = {}): Finding[] {
  const data = options.data ?? store.read();
  const now = store.now();
  const out: Finding[] = [];
  const pool = data.candidates.filter((c) => c.status !== "promoted");
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const a = pool[i]!, b = pool[j]!;
      const sim = similarity(a.text, b.text);
      if (sim >= 0.75) out.push({ issue: "near-duplicate-candidates", pair: [a.id, b.id], similarity: +sim.toFixed(2) });
      else if (sim >= CONTRADICTION_OVERLAP && CORRECTION.test(a.text) !== CORRECTION.test(b.text)) {
        const [older, newer] = olderNewer(a, b);
        out.push({ issue: "contradicting-candidates", pair: [a.id, b.id], similarity: +sim.toFixed(2), older: older.id, newer: newer.id, suggest: `/sleep supersede ${older.id} ${newer.id}` });
      }
    }
  }
  for (const c of data.candidates) {
    if (c.status !== "provisional" || isKept(c, now)) continue;
    const [staleWeeks, unusedWeeks] = KIND_LIFETIME_WEEKS[c.kind] ?? DEFAULT_LIFETIME;
    const last = c.rediscovered_at ?? c.ts;
    const age = hoursSince(last, now);
    if (age !== undefined && age >= staleWeeks * 168) {
      out.push({ issue: "stale-candidate-unrediscovered", id: c.id, kind: c.kind, threshold_weeks: staleWeeks, age_days: Math.floor(age / 24), rediscovered: c.rediscovered ?? 0 });
    }
    const served = c.injected ?? 0, redis = c.rediscovered ?? 0;
    if (served >= MIN_SERVED_IGNORED && redis === 0 && age !== undefined && age >= (staleWeeks * 168) / 2) {
      out.push({ issue: "served-ignored", id: c.id, kind: c.kind, injected: served, age_days: Math.floor(age / 24), threshold_weeks: staleWeeks / 2 });
    }
    const created = hoursSince(c.ts, now);
    if (served + redis === 0 && created !== undefined && created >= unusedWeeks * 168) {
      out.push({ issue: "unused-candidate-never-served", id: c.id, kind: c.kind, threshold_weeks: unusedWeeks, age_days: Math.floor(created / 24) });
    }
  }
  const perProject = new Map<string, number>();
  for (const r of store.readBuffer()) perProject.set(r.project, (perProject.get(r.project) ?? 0) + 1);
  for (const [project, count] of perProject) {
    if (count > BUFFER_WINDOW) out.push({ issue: "buffer-exceeds-consolidation-window", project, buffer_records: count, window: BUFFER_WINDOW, outside_window: count - BUFFER_WINDOW });
  }
  const approved = data.memory.filter((m) => m.status === "approved");
  for (const c of pool) {
    for (const m of approved) {
      const sim = similarity(c.text.slice(0, 600), m.text.slice(0, 1200));
      if (sim >= 0.7) out.push({ issue: "candidate-duplicates-memory", id: c.id, memory: m.id, similarity: +sim.toFixed(2) });
    }
  }
  const ids = new Set(data.candidates.map((c) => c.id));
  for (const c of data.candidates) {
    for (const field of ["supersedes", "superseded_by"] as const) {
      const target = c[field];
      if (target && !ids.has(target)) out.push({ issue: "broken-supersede-link", id: c.id, field, missing: target });
    }
  }
  const needle = options.stale?.trim().toLowerCase();
  if (needle) for (const m of approved) if (m.text.toLowerCase().includes(needle)) out.push({ issue: "stale-value-in-memory", id: m.id, value: options.stale });
  const parked = store.quarantined();
  if (parked.length) out.push({ issue: "quarantine-awaiting-review", count: parked.length, newest: parked.slice(-3).map((q) => q.id) });
  return out;
}

/** What a finding is worth as a reason to run now. Unknown issues weigh 0 so they can never open the gate. */
export const URGENCY_WEIGHTS: Record<string, number> = {
  "buffer-exceeds-consolidation-window": 3,
  "stale-candidate-unrediscovered": 2,
  "unused-candidate-never-served": 2,
  "served-ignored": 2,
  "broken-supersede-link": 1,
  "quarantine-awaiting-review": 1,
  "contradicting-candidates": 1,
  "near-duplicate-candidates": 1,
  "candidate-duplicates-memory": 1,
  "stale-value-in-memory": 1,
};

export function urgency(findings: readonly Finding[]): { score: number; detail: string } {
  let score = 0, best = 0, bestIssue = "";
  const counts = new Map<string, number>();
  for (const finding of findings) {
    const weight = URGENCY_WEIGHTS[finding.issue] ?? 0;
    if (!weight) continue;
    score += weight;
    counts.set(finding.issue, (counts.get(finding.issue) ?? 0) + 1);
    if (weight > best) { best = weight; bestIssue = finding.issue; }
  }
  if (!score) return { score: 0, detail: "" };
  const parts = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([issue, n]) => `${issue} x${n}`).join(", ");
  return { score, detail: `${bestIssue} (+${score}; ${parts})` };
}

/** Is it time? The record floor always holds; urgency can waive only the interval. */
export function sleepGate(input: { records: number; minRecords: number; minIntervalHours: number; lastSleep?: string; now: number; urgency?: number; minUrgency?: number }): { run: boolean; reason: string } {
  if (input.records < input.minRecords) return { run: false, reason: `buffer has ${input.records} record(s), needs ${input.minRecords}` };
  const elapsed = hoursSince(input.lastSleep, input.now);
  if (elapsed !== undefined && elapsed < input.minIntervalHours) {
    const score = input.urgency ?? 0, bar = input.minUrgency ?? 0;
    if (score > 0 && bar > 0 && score >= bar) {
      return { run: true, reason: `ran early: urgency ${score} >= ${bar} | last sleep ${elapsed.toFixed(1)}h ago, minimum interval ${input.minIntervalHours}h waived` };
    }
    return { run: false, reason: `last sleep ${elapsed.toFixed(1)}h ago, minimum interval ${input.minIntervalHours}h` };
  }
  return { run: true, reason: "policy satisfied" };
}

export function describeFinding(f: Finding): string {
  const rest = Object.entries(f).filter(([key]) => key !== "issue").map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(",") : String(value)}`);
  return `${f.issue}: ${rest.join(" ")}`;
}
