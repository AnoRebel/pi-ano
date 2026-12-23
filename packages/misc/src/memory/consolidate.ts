// Ported from pi-sleep-agent's sleepkit/consolidate.py and prompts/consolidate.md (MIT, Yunus Aydin); see ../../licenses/memory-LICENSE.
import { doctor, sleepGate, urgency } from "./doctor.js";
import { redact } from "./safety.js";
import { BUFFER_WINDOW, tryLock, type BufferRecord, type MemoryStore } from "./store.js";
import { join } from "node:path";
import { mkdirSync, unlinkSync } from "node:fs";

/** One model call: the system prompt and the user prompt in, the reply text out. */
export type Engine = (system: string, user: string, signal: AbortSignal) => Promise<string>;

export const CONSOLIDATE_PROMPT = `# Memory consolidation - proposal writer

You are the offline consolidation pass of a memory pipeline. You run after a work session, with no new
user input. Your only job is to PROPOSE durable observations. You do not decide what becomes long-term
memory: a deterministic policy layer applies its gates to whatever you emit, and a human promotes.

## Output format

Reply with one JSON object and nothing else:

{"proposals": [{"kind": "fact|preference|procedure|warning", "tags": ["deploy", "aws"], "event_at": "YYYY-MM-DD", "evidence": ["path or session ref"], "text": "..."}]}

- text: one observation, 1-3 sentences, written so a reader in a future session can act on it without
  seeing this conversation.
- tags: 1-4 lowercase topic words a person would search for (deploy, gitlab, auth); never the kind.
- event_at: ONLY when the observation itself states a date for the thing it describes; omit it otherwise.
  Never derive it and never write the session's own date.
- evidence: optional file paths or session refs.

{"proposals": []} is a perfectly good answer: most sessions contain nothing worth carrying forward, and
inventing something to fill the space is the failure mode here.

## What counts as worth keeping

- Something that cost this session real time and will cost the next one too.
- A constraint the user stated, in the user's own words.
- A procedure discovered by trial, including the attempt that failed and why.
- A warning about a tool's actual behavior that contradicts its documentation.

## What must not be written

- Secrets, tokens, passwords, key material, connection strings. Never. If the only durable part is
  "credential X lives in Vault", write that instead.
- Anything phrased as a standing rule ("always", "never", "must") unless the user said it. The policy
  layer rejects directive-shaped text from any other provenance.
- Restatements of anything in the "already-known memory" list. If a new observation corrects an old one,
  say so and name the old id.
- Generic advice, style opinions, or a recap of what happened. A proposal that would be true in any
  session is worthless.
- Uncertainty dressed as certainty: when in doubt, emit fewer.

Do not run commands or tools; everything you need is in this prompt.`;

const HEADER = /^(source|kind|trust|tags|event_at|evidence)\s*:\s*(.+)$/gm;
const HEADER_LINE = /^(source|kind|trust|tags|event_at|evidence)\s*:.*$/;
const SEP_LINE = /^[^A-Za-z0-9\n]*PROPOSAL[^A-Za-z0-9\n]*$/im;
export const MIN_BODY = 30;

export interface Proposal {
  kind: string;
  tags: string[];
  event_at: string;
  evidence: string[];
  text: string;
}

export type ParseMode = "json" | "marker" | "header" | "none";

const strList = (value: unknown, split: RegExp): string[] =>
  Array.isArray(value) ? value.map(String).filter(Boolean) : typeof value === "string" ? value.split(split).map((s) => s.trim()).filter(Boolean) : [];

function parseJson(text: string): Proposal[] | undefined {
  const stripped = text.replace(/```(?:json)?/g, "");
  const start = stripped.indexOf("{"), end = stripped.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(stripped.slice(start, end + 1)); } catch { return undefined; }
  const list = (parsed as { proposals?: unknown })?.proposals;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((item): Proposal[] => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    const body = String(entry.text ?? entry.body ?? "").trim();
    return body.length >= MIN_BODY ? [{ kind: String(entry.kind ?? "fact"), tags: strList(entry.tags, /[|,]/), event_at: String(entry.event_at ?? ""), evidence: strList(entry.evidence, /,/), text: body }] : [];
  });
}

/** Upstream's block format: tolerant split on a PROPOSAL marker, else header-shaped runs. */
export function splitBlocks(text: string): { blocks: string[]; mode: ParseMode } {
  const value = text ?? "";
  if (SEP_LINE.test(value)) {
    const parts = value.split(new RegExp(SEP_LINE.source, "im"));
    const blocks = parts.slice(1).filter((b) => b.trim());
    const leading = parts[0] ?? "";
    const first = leading.split("\n").findIndex((line) => HEADER_LINE.test(line));
    if (first >= 0) blocks.unshift(leading.split("\n").slice(first).join("\n"));
    return { blocks, mode: "marker" };
  }
  const lines = value.split("\n");
  const blocks: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!HEADER_LINE.test(lines[i]!)) { i++; continue; }
    let k = i;
    while (k < lines.length && HEADER_LINE.test(lines[k]!)) k++;
    let j = k;
    while (j < lines.length && !lines[j]!.trim()) j++;
    const body: string[] = [];
    while (j < lines.length && lines[j]!.trim()) body.push(lines[j++]!);
    if (body.length) { blocks.push([...lines.slice(i, k), "", ...body].join("\n").trim()); i = j; } else i = k;
  }
  return blocks.length ? { blocks, mode: "header" } : { blocks: [], mode: "none" };
}

function parseBlock(chunk: string): Proposal | undefined {
  let value = chunk.trim();
  if (value.toLowerCase().startsWith("```")) value = value.includes("\n") ? value.slice(value.indexOf("\n") + 1) : "";
  const fields: Record<string, string> = {};
  for (const match of value.matchAll(HEADER)) fields[match[1]!] = match[2]!.trim();
  let lines = value.replace(HEADER, "").trim().replace(/^`+|`+$/g, "").trim().split("\n");
  // A closing ===/``` fence is protocol, not memory.
  while (lines.length && /^[=`]+$/.test(lines.at(-1)!.trim())) lines = lines.slice(0, -1);
  while (lines.length && /^[=`]+$/.test(lines[0]!.trim())) lines = lines.slice(1);
  const body = lines.join("\n").trim();
  if (body.length < MIN_BODY) return undefined;
  return { kind: fields.kind ?? "fact", tags: strList(fields.tags, /[|,]/), event_at: fields.event_at ?? "", evidence: strList(fields.evidence, /,/), text: body };
}

/** Model output to proposals: JSON first, then upstream's marker/header blocks. Prose is never data. */
export function parseOutput(text: string): { proposals: Proposal[]; mode: ParseMode } {
  const json = parseJson(text);
  if (json) return { proposals: json, mode: "json" };
  const { blocks, mode } = splitBlocks(text);
  return { proposals: blocks.flatMap((block) => parseBlock(block) ?? []), mode };
}

export function buildUserPrompt(records: readonly BufferRecord[], pool: string): string {
  const lines = records.map((r) => `- [${r.kind}|${r.source}] ${r.text.replace(/\n/g, " ")}`).join("\n");
  return `Wake-phase observations from recent sessions in this project (T0 buffer):\n\n${lines}\n\n` +
    `Already-known memory (do NOT restate these; only supersede or add):\n\n${pool || "(none)"}\n\nReply with the JSON object now.`;
}

export interface SleepOptions {
  engine?: Engine;
  minRecords: number;
  minIntervalHours: number;
  /** Doctor urgency that waives the interval; 0 keeps the flat policy. */
  minUrgency: number;
  force?: boolean;
  dryRun?: boolean;
  signal?: AbortSignal;
}

export interface SleepReport {
  action: "skipped" | "would-run" | "locked" | "ran";
  reason: string;
  buffer_records: number;
  urgency?: number;
  proposals?: number;
  accepted?: number;
  accepted_ids?: string[];
  refused?: string[];
  outside_window?: number;
  unaddressed?: number;
  errors?: string[];
  warn?: string;
  pruned?: { archived: number; kept: number };
}

const SLEEP_LOCK_STALE_MS = 30 * 60_000;

/** The gated pass: cheap when there is nothing to do (file reads, no model call). */
export async function runSleep(store: MemoryStore, options: SleepOptions): Promise<SleepReport> {
  const buffer = store.readBuffer();
  const data = store.read();
  const { score, detail } = options.minUrgency > 0 ? urgency(doctor(store, { data })) : { score: 0, detail: "" };
  const gate = sleepGate({
    records: buffer.length, minRecords: options.minRecords, minIntervalHours: options.minIntervalHours,
    ...(data.state.last_sleep ? { lastSleep: data.state.last_sleep } : {}), now: store.now(), urgency: score, minUrgency: options.minUrgency,
  });
  const base = { buffer_records: buffer.length, ...(score ? { urgency: score } : {}) };
  if (!gate.run && !options.force) {
    if (!options.dryRun) {
      // A pass that decided not to run still happened; last_sleep stays the last real consolidation.
      store.setState((state) => {
        state.last_sleep_attempt = store.iso();
        state.last_sleep_skip = { reason: gate.reason, buffer_records: buffer.length };
        state.sleep_skip_count = (state.sleep_skip_count ?? 0) + 1;
      });
    }
    return { action: "skipped", reason: gate.reason + (detail ? ` | ${detail}` : ""), ...base };
  }
  const reason = gate.run ? gate.reason : `${gate.reason} (forced)`;
  if (options.dryRun) return { action: "would-run", reason, ...base };
  if (!options.engine) return { action: "skipped", reason: "no consolidation engine is available", ...base };
  mkdirSync(store.root, { recursive: true });
  const lock = join(store.root, ".sleep.lock");
  if (!tryLock(lock, SLEEP_LOCK_STALE_MS)) return { action: "locked", reason: "another consolidation is running", ...base };
  try {
    const groups = new Map<string, BufferRecord[]>();
    const unaddressed: BufferRecord[] = [];
    for (const record of buffer) {
      if (!record.project || record.project === "/") unaddressed.push(record);
      else groups.set(record.project, [...groups.get(record.project) ?? [], record]);
    }
    const report: SleepReport = { action: "ran", reason, ...base, proposals: 0, accepted: 0, accepted_ids: [], refused: [], outside_window: 0, unaddressed: unaddressed.length, errors: [] };
    const read = new Set<string>(), unread = new Set<string>();
    for (const [project, records] of groups) {
      if (options.signal?.aborted) break;
      const window = records.slice(-BUFFER_WINDOW);
      const outside = records.slice(0, Math.max(0, records.length - BUFFER_WINDOW));
      report.outside_window! += outside.length;
      const pool = store.read().candidates
        .filter((c) => c.status !== "promoted" && (!c.project || c.project === project))
        .slice(-60).map((c) => `- id=${c.id} status=${c.status} :: ${c.text.replace(/\n/g, " ").slice(0, 160)}`).join("\n");
      let output: string;
      try {
        output = await options.engine(CONSOLIDATE_PROMPT, buildUserPrompt(window, pool), options.signal ?? new AbortController().signal);
      } catch (cause) {
        report.errors!.push(redact(cause instanceof Error ? cause.message : String(cause)).text.slice(0, 300));
        continue;
      }
      const { proposals, mode } = parseOutput(output);
      if (mode === "none" && !proposals.length) {
        report.warn = "the engine answered, but no proposal object or block matched the contract";
        continue;
      }
      report.proposals! += proposals.length;
      for (const proposal of proposals) {
        // Model text cannot assign its own provenance: every proposal is agent/observed.
        const sessions = [...new Set(window.map((r) => r.session))];
        const result = store.addCandidate({ ...proposal, source: "agent", trust: "observed", project, cwd: project, session: sessions.at(-1) ?? "" });
        if (result.ok) { report.accepted!++; report.accepted_ids!.push(result.value); }
        else report.refused!.push(`${proposal.text.slice(0, 60)} → ${result.error}`);
      }
      // The engine answered in contract: what it read is consumed, even when it had nothing to propose.
      for (const r of window) read.add(r.id);
      for (const r of outside) unread.add(r.id);
    }
    if (read.size) report.pruned = store.pruneConsumed(read, unread);
    if (options.signal?.aborted && !read.size) return { ...report, reason: "aborted" };
    store.setState((state) => {
      if (!read.size && report.errors!.length) {
        // Nothing was consumed: an attempt, not a sleep, so the interval does not block the retry.
        state.last_sleep_attempt = store.iso();
        state.last_sleep_skip = { reason: `engine failed: ${report.errors![0]}`, buffer_records: buffer.length };
        state.sleep_skip_count = (state.sleep_skip_count ?? 0) + 1;
        return;
      }
      state.last_sleep = store.iso();
      state.sleep_count = (state.sleep_count ?? 0) + 1;
      state.sleep_skip_count = 0;
      delete state.last_sleep_skip;
      state.last_sleep_result = { proposals: report.proposals, accepted: report.accepted, refused: report.refused!.length, buffer_records: buffer.length, outside_window: report.outside_window, errors: report.errors!.length };
    });
    return report;
  } finally {
    try { unlinkSync(lock); } catch { /* broken as stale meanwhile */ }
  }
}
