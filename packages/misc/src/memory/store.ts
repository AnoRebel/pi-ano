// Ported from pi-sleep-agent's sleepkit/store.py (MIT, Yunus Aydin); see ../../licenses/memory-LICENSE.
import { randomBytes } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentDir } from "@anorebel/pi-ano-shared";
import { asSource, capTrust, machineDriven, quarantineReason, redact, relayReason, type Source, type Trust } from "./safety.js";

/**
 * Three tiers:
 *   T0 buffer      buffer/<session>.jsonl  captures while you work, disposable
 *   T1 candidates  store.json candidates   consolidated, provisional, never a directive
 *   T2 memory      store.json memory       written only by an explicit promote
 * Every write to store.json happens under one lock file, so concurrent sessions never lose a verdict.
 */

export const KINDS = ["fact", "preference", "procedure", "warning"] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (value: unknown): value is Kind => (KINDS as readonly unknown[]).includes(value);

/** How many records one consolidation pass reads per project. */
export const BUFFER_WINDOW = 120;
/** Kinds expensive to re-derive: kept in T0 when they fell outside a pass's window. */
export const KEEP_WHEN_UNREAD: readonly Kind[] = ["preference", "procedure", "warning"];
export const MAX_CAPTURE_CHARS = 8000;
const MAX_TAGS = 6;
const MAX_TAG_CHARS = 32;
const DUPLICATE_THRESHOLD = 0.6;
export const REFUSED_DUP_THRESHOLD = 0.42;

export interface BufferRecord {
  id: string;
  ts: string;
  kind: Kind;
  source: Source;
  session: string;
  cwd: string;
  project: string;
  tags: string[];
  evidence: string[];
  redacted: boolean;
  text: string;
  relayed?: string;
}

export type CandidateStatus = "provisional" | "refused" | "promoted" | "superseded";

export interface Candidate {
  id: string;
  ts: string;
  /** When the described thing happened, only when the text states a date; "" means the record does not say. */
  event_at: string;
  source: Source;
  trust: Trust;
  kind: Kind;
  status: CandidateStatus;
  session: string;
  cwd: string;
  project: string;
  tags: string[];
  evidence: string[];
  redacted: boolean;
  text: string;
  notes?: string;
  supersedes?: string;
  superseded_by?: string;
  valid_from?: string;
  valid_until?: string;
  reviewed?: string;
  rediscovered?: number;
  rediscovered_in?: string[];
  rediscovered_at?: string;
  injected?: number;
  injected_at?: string;
  kept?: string;
  kept_until?: string;
  promoted_to?: string;
  promoted_at?: string;
  confirmed_by?: "user";
  confirmed_at?: string;
}

export interface Permanent extends Omit<Candidate, "status"> {
  status: "approved" | "retracted";
  /** The candidate it was promoted from. */
  from: string;
  promoted_at: string;
  retracted_at?: string;
  note?: string;
}

export interface QuarantineRecord {
  id: string;
  ts: string;
  reason: string;
  source: string;
  text: string;
  session?: string;
  project?: string;
}

export interface SleepState {
  last_sleep?: string;
  sleep_count?: number;
  last_sleep_attempt?: string;
  last_sleep_skip?: { reason: string; buffer_records: number };
  sleep_skip_count?: number;
  last_sleep_result?: Record<string, unknown>;
  /** A session ended with the "session end" trigger on; the next start runs the pass. */
  pending?: boolean;
}

export interface StoreData {
  version: 1;
  /** Bumped by every change to what injection could show; injection stamps leave it alone. */
  revision: number;
  candidates: Candidate[];
  memory: Permanent[];
  state: SleepState;
}

export type Result<T = string> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

const WORD = /[a-z0-9_]+/g;
export const tokens = (text: string): Set<string> => new Set((text ?? "").toLowerCase().match(WORD) ?? []);
const bigrams = (text: string): Set<string> => {
  const value = (text ?? "").toLowerCase();
  const out = new Set<string>();
  for (let i = 0; i < value.length - 1; i++) out.add(value.slice(i, i + 2));
  return out;
};
const jaccard = (a: Set<string>, b: Set<string>): number => {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return shared / (a.size + b.size - shared);
};
/** Token Jaccard: the general duplicate bar. */
export const similarity = (a: string, b: string): number => jaccard(tokens(a), tokens(b));
/** Character-bigram Jaccard: tolerant of paraphrase, used against refused ideas. */
export const ngramSimilarity = (a: string, b: string): number => jaccard(bigrams(a), bigrams(b));

export function cleanTags(tags: readonly unknown[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = String(raw).trim().toLowerCase().replace(/[^a-z0-9._:+-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!tag || out.includes(tag.slice(0, MAX_TAG_CHARS))) continue;
    out.push(tag.slice(0, MAX_TAG_CHARS));
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

const DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
/** A date the record's own wording states; never the capture day (that is the same clock). */
export function statedEventAt(text: string, ts = ""): string {
  const value = DATE.exec(text ?? "")?.[1] ?? "";
  return value && !ts.startsWith(value) ? value : "";
}
function validEventAt(value: string, ts = ""): string {
  const trimmed = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) && !ts.startsWith(trimmed) ? trimmed : "";
}

/** The git root above `cwd`, else `cwd`: memory is scoped to a project, not to a subdirectory. */
export function projectRoot(cwd: string): string {
  if (!cwd) return "";
  let dir = cwd;
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return cwd;
    dir = parent;
  }
}

/** Path-aware containment: a sibling with a shared prefix is not inside. */
export const withinProject = (path: string, project: string): boolean =>
  !project || (!!path && (path === project || path.startsWith(project.endsWith("/") ? project : `${project}/`)));

export const newId = (prefix: string): string => prefix + BigInt(`0x${randomBytes(5).toString("hex")}`).toString(36).padStart(7, "0").slice(-7);
const safeName = (session: string): string => (session || "anon").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
const emptyData = (): StoreData => ({ version: 1, revision: 0, candidates: [], memory: [], state: {} });

export const defaultMemoryRoot = (): string => join(agentDir(), "pi-ano", "memory");

const sleepFor = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * Exclusive lock by O_EXCL; a lock older than `staleMs` is from a crashed writer and is broken,
 * because a killed process must not disable memory forever.
 */
export function tryLock(path: string, staleMs: number): boolean {
  try {
    closeSync(openSync(path, "wx", 0o600));
    return true;
  } catch {
    try {
      if (Date.now() - statSync(path).mtimeMs > staleMs) { unlinkSync(path); return tryLock(path, staleMs); }
    } catch { /* gone meanwhile: next attempt */ }
    return false;
  }
}

export interface StoreOptions {
  root?: string;
  now?: () => number;
  env?: Record<string, string | undefined>;
}

export class MemoryStore {
  readonly root: string;
  readonly now: () => number;
  readonly env: Record<string, string | undefined>;

  constructor(options: StoreOptions = {}) {
    this.root = options.root ?? defaultMemoryRoot();
    this.now = options.now ?? Date.now;
    this.env = options.env ?? process.env;
  }

  iso(): string { return new Date(this.now()).toISOString(); }
  private get file(): string { return join(this.root, "store.json"); }
  get bufferDir(): string { return join(this.root, "buffer"); }
  get archiveDir(): string { return join(this.root, "archive", "buffer"); }
  private get quarantineFile(): string { return join(this.root, "quarantine.jsonl"); }

  /** Reads store.json; a missing or unreadable file reads as empty (it is never overwritten blind: see mutate). */
  read(): StoreData {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as Partial<StoreData>;
      return { ...emptyData(), ...raw, candidates: raw.candidates ?? [], memory: raw.memory ?? [], state: raw.state ?? {} };
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") return emptyData();
      throw new Error(`memory store at ${this.file} is unreadable; fix or move it (nothing was changed)`);
    }
  }

  revision(): number {
    try { return this.read().revision; } catch { return -1; }
  }

  /** Runs `edit` under the store lock and writes atomically; `bump` marks a change injection could show. */
  locked<T>(edit: (data: StoreData) => T, bump = true): T {
    mkdirSync(this.root, { recursive: true });
    const lock = join(this.root, ".lock");
    const deadline = Date.now() + 5000;
    while (!tryLock(lock, 10_000)) {
      if (Date.now() > deadline) throw new Error("memory store is busy (another session holds its lock); try again");
      sleepFor(15);
    }
    try {
      const data = this.read();
      const before = JSON.stringify(data);
      const result = edit(data);
      const after = JSON.stringify(data);
      if (after !== before) {
        if (bump) data.revision++;
        const temp = `${this.file}.${process.pid}.tmp`;
        writeFileSync(temp, `${JSON.stringify(data, null, 1)}\n`, { mode: 0o600 });
        renameSync(temp, this.file);
      }
      return result;
    } finally {
      try { unlinkSync(lock); } catch { /* already broken as stale */ }
    }
  }

  // ------------------------------------------------------------------ T0 --

  private quarantine(record: Omit<QuarantineRecord, "id" | "ts">): string {
    mkdirSync(this.root, { recursive: true });
    const entry: QuarantineRecord = { id: newId("q"), ts: this.iso(), ...record };
    appendFileSync(this.quarantineFile, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return entry.id;
  }

  quarantined(): QuarantineRecord[] {
    try {
      return readFileSync(this.quarantineFile, "utf8").split("\n").filter(Boolean).flatMap((line) => {
        try { return [JSON.parse(line) as QuarantineRecord]; } catch { return []; }
      });
    } catch { return []; }
  }

  /** T0: one observation. Refusals are the point: a secret or an injection never enters the pipeline. */
  capture(input: { text: string; kind?: string; source?: string; session?: string; cwd?: string; evidence?: string[]; tags?: string[] }): Result {
    const text = (input.text ?? "").trim();
    if (!text) return fail("empty");
    if (text.length > MAX_CAPTURE_CHARS) return fail("too large");
    const kind = input.kind ?? "fact";
    if (!isKind(kind)) return fail(`unknown kind ${kind}`);
    const { text: clean, hit } = redact(text);
    let source = asSource(input.source ?? "agent");
    let relayed: string | undefined;
    if (source === "user") {
      const machine = machineDriven(this.env);
      relayed = relayReason(clean, this.env) ?? (machine ? `machine-driven session (${machine})` : undefined);
      if (relayed) source = "inferred";
    }
    const session = input.session ?? "";
    const cwd = input.cwd ?? "";
    const project = projectRoot(cwd);
    const reason = quarantineReason(clean, source);
    if (reason) {
      this.quarantine({ reason, source, text: clean, session, project });
      return fail(`quarantined: ${reason}`);
    }
    const record: BufferRecord = {
      id: newId("b"), ts: this.iso(), kind, source, session, cwd, project,
      tags: input.tags ?? [], evidence: input.evidence ?? [], redacted: hit, text: clean, ...(relayed ? { relayed } : {}),
    };
    mkdirSync(this.bufferDir, { recursive: true });
    const file = join(this.bufferDir, `${safeName(session)}.jsonl`);
    // Under the store lock so a prune rewriting this file cannot drop the append.
    this.locked(() => {
      // The same words twice in one session are one observation, not two.
      if (this.readJsonl(file).some((other) => other.text === record.text && other.kind === record.kind)) return;
      appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    }, false);
    return ok(record.id);
  }

  private readJsonl(file: string): BufferRecord[] {
    try {
      return readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => {
        try { return [JSON.parse(line) as BufferRecord]; } catch { return []; }
      });
    } catch { return []; }
  }

  private bufferFiles(dir = this.bufferDir): string[] {
    try { return readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort().map((name) => join(dir, name)); } catch { return []; }
  }

  readBuffer(): BufferRecord[] {
    return this.bufferFiles().flatMap((file) => this.readJsonl(file));
  }

  /** Live buffer plus every archived generation: what `mine` reads. */
  corpus(): BufferRecord[] {
    return [...this.bufferFiles(), ...this.bufferFiles(this.archiveDir)].flatMap((file) =>
      this.readJsonl(file).map((record) => ({ ...record, session: record.session || file })));
  }

  bufferCounts(): { records: number; files: number } {
    const files = this.bufferFiles();
    return { files: files.length, records: files.reduce((sum, file) => sum + this.readJsonl(file).length, 0) };
  }

  private archive(session: string, records: BufferRecord[]): void {
    if (!records.length) return;
    mkdirSync(this.archiveDir, { recursive: true });
    const day = this.iso().slice(0, 10).replace(/-/g, "");
    appendFileSync(join(this.archiveDir, `${day}-${safeName(session)}.jsonl`), records.map((r) => `${JSON.stringify(r)}\n`).join(""), { mode: 0o600 });
  }

  /** Explicit clear-out: whole session files move to the archive (kind-blind, like upstream `prune`). */
  pruneBuffer(session?: string): { moved: number } {
    let moved = 0;
    this.locked(() => {
      for (const file of this.bufferFiles()) {
        const name = file.slice(this.bufferDir.length + 1, -".jsonl".length);
        if (session !== undefined && name !== safeName(session)) continue;
        const records = this.readJsonl(file);
        this.archive(name, records);
        unlinkSync(file);
        moved += records.length;
      }
    }, false);
    return { moved };
  }

  /** After a pass: archive what it read; keep what it did not read unless the kind is cheap to re-learn. */
  pruneConsumed(read: ReadonlySet<string>, unread: ReadonlySet<string>): { archived: number; kept: number } {
    let archived = 0, kept = 0;
    this.locked(() => {
      for (const file of this.bufferFiles()) {
        const name = file.slice(this.bufferDir.length + 1, -".jsonl".length);
        const records = this.readJsonl(file);
        const drop = records.filter((r) => read.has(r.id) || (unread.has(r.id) && !KEEP_WHEN_UNREAD.includes(r.kind)));
        if (!drop.length) continue;
        const stay = records.filter((r) => !drop.includes(r));
        this.archive(name, drop);
        if (stay.length) {
          const temp = `${file}.${process.pid}.tmp`;
          writeFileSync(temp, stay.map((r) => `${JSON.stringify(r)}\n`).join(""), { mode: 0o600 });
          renameSync(temp, file);
        } else unlinkSync(file);
        archived += drop.length;
        kept += stay.filter((r) => unread.has(r.id)).length;
      }
    }, false);
    return { archived, kept };
  }

  // ------------------------------------------------------------------ T1 --

  /** T1: provisional, never injected as a directive. Goes through every gate again. */
  addCandidate(input: {
    text: string; kind?: string; source?: string; trust?: string; session?: string; cwd?: string; project?: string;
    evidence?: string[]; tags?: string[]; notes?: string; event_at?: string;
  }): Result {
    const text = (input.text ?? "").trim();
    if (!text) return fail("empty");
    const { text: clean, hit } = redact(text);
    let source = asSource(input.source ?? "agent");
    if (source === "user" && relayReason(clean, this.env)) source = "inferred";
    const reason = quarantineReason(clean, source);
    const project = input.project ?? projectRoot(input.cwd ?? "");
    if (reason) {
      this.quarantine({ reason, source, text: clean, ...(input.session ? { session: input.session } : {}), project });
      return fail(`quarantined: ${reason}`);
    }
    return this.locked((data): Result => {
      const pool = data.candidates.filter((c) => c.status !== "promoted");
      let best: Candidate | undefined, score = 0;
      for (const other of pool) {
        const s = similarity(clean, other.text);
        if (s > score) { best = other; score = s; }
      }
      if (best && score >= DUPLICATE_THRESHOLD) {
        const note = source === "agent" ? this.rediscover(best, input.session ?? "") : undefined;
        return fail(note ?? `duplicate of ${best.id} (${score.toFixed(2)}); use /sleep supersede ${best.id} <new>`);
      }
      // A refused idea is matched against every refusal, wherever its record lives.
      let refused: Candidate | undefined, refusedScore = 0;
      for (const other of data.candidates) {
        if (other.status !== "refused") continue;
        const s = ngramSimilarity(clean, other.text);
        if (s > refusedScore) { refused = other; refusedScore = s; }
      }
      if (refused && refusedScore >= REFUSED_DUP_THRESHOLD) {
        return fail(`duplicate of earlier refusal ${refused.id} (${refusedScore.toFixed(2)}); this idea was judged and rejected`);
      }
      const ts = this.iso();
      const record: Candidate = {
        id: newId("c"), ts, event_at: validEventAt(input.event_at ?? "", ts) || statedEventAt(clean, ts),
        source, trust: capTrust(source, input.trust ?? "observed"), kind: isKind(input.kind) ? input.kind : "fact",
        status: "provisional", session: input.session ?? "", cwd: input.cwd ?? "", project,
        tags: cleanTags(input.tags), evidence: input.evidence ?? [], redacted: hit, text: clean,
        ...(input.notes ? { notes: input.notes.replace(/\n/g, " ") } : {}),
      };
      data.candidates.push(record);
      return ok(record.id);
    });
  }

  /** An agent re-learned a provisional fact in a different session: counted, never auto-kept. */
  private rediscover(record: Candidate, session: string): string | undefined {
    const sessions = [...(record.rediscovered_in ?? [])];
    if (record.session && !sessions.includes(record.session)) sessions.push(record.session);
    if (!session || sessions.includes(session)) return undefined;
    sessions.push(session);
    record.rediscovered = (record.rediscovered ?? 0) + 1;
    record.rediscovered_in = sessions;
    record.rediscovered_at = this.iso();
    return `duplicate of ${record.id} (rediscovered in a later session: ${record.rediscovered} distinct sessions now)`;
  }

  candidate(id: string): Candidate | undefined { return this.read().candidates.find((c) => c.id === id); }
  permanent(ref: string): Permanent | undefined { return this.read().memory.find((m) => m.id === ref || m.from === ref); }

  /** Stamps the records a session's context carried, without bumping the revision (the snapshot stays put). */
  recordInjection(ids: readonly string[]): void {
    if (!ids.length) return;
    try {
      this.locked((data) => {
        const stamp = this.iso();
        for (const record of [...data.candidates, ...data.memory]) {
          if (!ids.includes(record.id)) continue;
          record.injected = (record.injected ?? 0) + 1;
          record.injected_at = stamp;
        }
      }, false);
    } catch { /* a failed stamp never breaks an injection */ }
  }

  /** A refusal is a recorded verdict: the record keeps its text and its place, and cannot be promoted. */
  refuse(id: string, note = ""): Result {
    return this.locked((data): Result => {
      const record = data.candidates.find((c) => c.id === id);
      if (!record) return fail(`no such candidate: ${id}`);
      if (record.status === "promoted") return fail(`${id} is approved memory; use /sleep demote ${id}`);
      record.status = "refused";
      record.reviewed = this.iso();
      if (note) record.notes = note.replace(/\n/g, " ");
      return ok(`refused ${id}`);
    });
  }

  /** Park a provisional record: the queue checks stop naming it until the window ends; nothing else changes. */
  keep(id: string, weeks = 8): Result {
    if (!Number.isFinite(weeks) || weeks <= 0) return fail("weeks must be a positive number");
    return this.locked((data): Result => {
      const record = data.candidates.find((c) => c.id === id);
      if (!record) return fail(`no such candidate: ${id}`);
      if (record.status !== "provisional") return fail(`${id} is ${record.status}, not provisional`);
      const days = Math.max(1, Math.round(weeks * 7));
      record.kept = this.iso().slice(0, 10);
      record.kept_until = new Date(this.now() + days * 86_400_000).toISOString().slice(0, 10);
      return ok(`kept ${id} until ${record.kept_until} (${days} day(s))`);
    });
  }

  /** Marks `oldId` invalid as of now and `newId` valid as of now. */
  supersede(oldId: string, nextId: string): Result {
    if (oldId === nextId) return fail("a record cannot supersede itself");
    return this.locked((data): Result => {
      const old = data.candidates.find((c) => c.id === oldId);
      const next = data.candidates.find((c) => c.id === nextId);
      if (!old || !next) return fail(`no such candidate: ${!old ? oldId : nextId}`);
      const stamp = this.iso();
      Object.assign(old, { status: "superseded", superseded_by: nextId, valid_until: stamp, reviewed: stamp });
      Object.assign(next, { supersedes: oldId, valid_from: stamp, reviewed: stamp });
      if (next.status === "superseded") next.status = "provisional";
      return ok(`superseded ${oldId} by ${nextId}`);
    });
  }

  /**
   * T1 -> T2, an explicit human act. A preference from anyone but the user needs the user's confirmation
   * (`confirmed`), which rewrites its source to user; a speculative record from a non-user is refused either way.
   */
  promote(id: string, options: { confirmed?: boolean; global?: boolean; dryRun?: boolean } = {}): Result {
    return this.locked((data): Result => {
      const record = data.candidates.find((c) => c.id === id);
      if (!record) return fail(`no such candidate: ${id}`);
      if (record.status === "promoted") return fail(`already promoted: ${id}`);
      if (record.status === "refused") return fail(`refusing to promote a record judged wrong: ${id}; forget it or re-capture it if that judgement changed`);
      if (record.status === "superseded") return fail(`${id} was superseded by ${record.superseded_by ?? "a newer record"}; promote that one`);
      if (record.source !== "user" && record.trust === "speculative") {
        return fail(`refusing to persist speculative memory from source=${record.source}; re-record it in your own words`);
      }
      if (record.kind === "preference" && record.source !== "user" && !options.confirmed) {
        return fail(`refusing to persist a preference from source=${record.source}: a statement about what you want needs your own words. If you read it and it is right, run /sleep promote ${id} --confirmed-by-user`);
      }
      if (options.dryRun) return ok(`would promote ${id}${options.global ? " as global memory" : ""}`);
      const stamp = this.iso();
      if (options.confirmed) Object.assign(record, { source: "user", confirmed_by: "user", confirmed_at: stamp });
      const permanent: Permanent = {
        ...structuredClone(record), id: newId("m"), from: record.id, status: "approved", promoted_at: stamp,
        valid_from: record.valid_from ?? stamp, injected: 0, ...(options.global ? { project: "" } : {}),
      };
      delete (permanent as Partial<Permanent>).injected_at;
      data.memory.push(permanent);
      Object.assign(record, { status: "promoted", reviewed: stamp, promoted_to: permanent.id, promoted_at: stamp });
      return ok(`promoted ${id} → ${permanent.id}${options.global ? " (global)" : ""}`);
    });
  }

  /** T2 -> retracted (kept on record), and its candidate re-opened as refused. */
  demote(ref: string, note = ""): Result {
    return this.locked((data): Result => {
      const permanent = data.memory.find((m) => (m.id === ref || m.from === ref) && m.status === "approved");
      if (!permanent) return fail(`no approved memory matching ${ref}`);
      const stamp = this.iso();
      Object.assign(permanent, { status: "retracted", retracted_at: stamp, ...(note ? { note } : {}) });
      const record = data.candidates.find((c) => c.id === permanent.from);
      if (record) Object.assign(record, { status: "refused", reviewed: stamp, notes: note || "retracted from approved memory" });
      return ok(`retracted ${permanent.id}${record ? `; ${record.id} is refused` : ""}`);
    });
  }

  /** Deletes a record outright (candidate, memory or quarantine entry). The only path that erases text. */
  forget(id: string): Result {
    const inQuarantine = this.quarantined().some((q) => q.id === id);
    if (inQuarantine) {
      const rest = this.quarantined().filter((q) => q.id !== id);
      writeFileSync(this.quarantineFile, rest.map((q) => `${JSON.stringify(q)}\n`).join(""), { mode: 0o600 });
      return ok(`forgot quarantined ${id}`);
    }
    return this.locked((data): Result => {
      const before = data.candidates.length + data.memory.length;
      const linked = new Set([id, ...data.memory.filter((m) => m.id === id).map((m) => m.from), ...data.candidates.filter((c) => c.id === id).map((c) => c.promoted_to ?? "")]);
      data.candidates = data.candidates.filter((c) => !linked.has(c.id));
      data.memory = data.memory.filter((m) => !linked.has(m.id));
      const removed = before - data.candidates.length - data.memory.length;
      return removed ? ok(`forgot ${[...linked].filter(Boolean).join(", ")}`) : fail(`no record ${id}`);
    });
  }

  setState(patch: (state: SleepState) => void): void {
    this.locked((data) => patch(data.state), false);
  }
}

export const isKept = (record: Pick<Candidate, "kept" | "kept_until">, now: number): boolean =>
  !!record.kept && !!record.kept_until && new Date(now).toISOString().slice(0, 10) < record.kept_until;

export const hoursSince = (iso: string | undefined, now: number): number | undefined => {
  if (!iso) return undefined;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? undefined : (now - at) / 3_600_000;
};
