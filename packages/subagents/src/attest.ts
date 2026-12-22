/**
 * `attest: true` on a task: when the run ends, a small JSON record of what ran (task, model and
 * thinking, times, exit state, tool calls, files read or edited, usage) with the SHA-256 of the final
 * report and of the session transcript, written next to run.json. `status` with `verify: true`
 * hashes them again. It is local evidence in a folder the same user can write, not a signature.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { measuredUsage } from "./usage.ts";
import type { RunRecord, Usage } from "./types.ts";

export interface Attestation {
  version: 1;
  run: string; agent: string; task: string; cwd: string;
  model: string; thinking: string;
  startedAt: string; endedAt?: string; state: RunRecord["state"]; error?: string;
  /** Git HEAD when the run started, when it ran in a repository. */
  launchHead?: string;
  /** Context the run started with: "fork" (the agent's conversation, part of the transcript) or "projection". */
  forked?: RunRecord["forked"];
  /** Calls per tool, from the transcript. */
  tools: Record<string, number>;
  files: { read: string[]; edited: string[] };
  usage?: Usage;
  report?: Hashed;
  transcript?: Hashed;
}
export interface Hashed { path: string; sha256: string }
export type Checked = "match" | "changed" | "missing" | "none";
export interface Verified { ok: boolean; attestation: Checked; report: Checked; transcript: Checked }

const MAX_FILES = 200;
const READS = new Set(["read", "grep", "find", "ls"]);
const EDITS = new Set(["edit", "write"]);
export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
async function hashed(file: string | undefined): Promise<Hashed | undefined> {
  if (!file) return undefined;
  try { return { path: file, sha256: sha256(await readFile(file)) }; } catch { return undefined; }
}

/** Tool calls by name and the paths they read or edited, from a Pi session transcript (JSONL). */
export function toolActivity(jsonl: string): Pick<Attestation, "tools" | "files"> {
  const tools: Record<string, number> = {}, read = new Set<string>(), edited = new Set<string>();
  for (const line of jsonl.split("\n")) {
    if (!line.includes("\"toolCall\"")) continue;
    let entry: { type?: string; message?: { role?: string; content?: unknown } };
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type !== "message" || entry.message?.role !== "assistant" || !Array.isArray(entry.message.content)) continue;
    for (const part of entry.message.content as { type?: string; name?: unknown; arguments?: { path?: unknown } }[]) {
      if (part?.type !== "toolCall" || typeof part.name !== "string") continue;
      tools[part.name] = (tools[part.name] ?? 0) + 1;
      const file = typeof part.arguments?.path === "string" ? part.arguments.path : undefined;
      if (file && READS.has(part.name) && read.size < MAX_FILES) read.add(file);
      if (file && EDITS.has(part.name) && edited.size < MAX_FILES) edited.add(file);
    }
  }
  return { tools, files: { read: [...read], edited: [...edited] } };
}

export function attestationFile(record: Pick<RunRecord, "metadataPath">): string {
  return path.join(path.dirname(record.metadataPath), "attestation.json");
}

/** Writes the attestation for a settled run; returns its path and the SHA-256 of the file. */
export async function writeAttestation(record: RunRecord): Promise<Hashed> {
  const transcript = await hashed(record.sessionPath);
  let activity: Pick<Attestation, "tools" | "files"> = { tools: {}, files: { read: [], edited: [] } };
  if (record.sessionPath) { try { activity = toolActivity(await readFile(record.sessionPath, "utf8")); } catch { /* No transcript: no tool list. */ } }
  const usage = measuredUsage(record.usage);
  const report = await hashed(record.reportPath);
  const attestation: Attestation = {
    version: 1, run: record.id, agent: record.agent, task: record.task, cwd: record.cwd, model: record.model, thinking: record.thinking,
    startedAt: record.startedAt, ...(record.endedAt ? { endedAt: record.endedAt } : {}), state: record.state, ...(record.error ? { error: record.error.slice(0, 2000) } : {}),
    ...(record.launchHead ? { launchHead: record.launchHead } : {}), ...(record.forked ? { forked: record.forked } : {}),
    ...activity, ...(usage ? { usage } : {}), ...(report ? { report } : {}), ...(transcript ? { transcript } : {}),
  };
  const text = JSON.stringify(attestation, null, 2) + "\n";
  const file = attestationFile(record), temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text, { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
  return { path: file, sha256: sha256(text) };
}

/** Hashes the attestation, the report and the transcript again and says whether each still matches. */
export async function verifyAttestation(recorded: { path?: string; sha256?: string }): Promise<Verified> {
  // Never written (the run is still going, or was started without attest: true).
  if (!recorded.path) return { ok: false, attestation: "none", report: "none", transcript: "none" };
  let text: string;
  try { text = await readFile(recorded.path, "utf8"); } catch { return { ok: false, attestation: "missing", report: "none", transcript: "none" }; }
  const attestation: Checked = recorded.sha256 && sha256(text) === recorded.sha256 ? "match" : "changed";
  let value: Partial<Attestation> = {};
  try { value = JSON.parse(text) as Partial<Attestation>; } catch { return { ok: false, attestation: "changed", report: "none", transcript: "none" }; }
  const check = async (entry: Hashed | undefined): Promise<Checked> => {
    if (!entry?.path) return "none";
    const now = await hashed(entry.path);
    return !now ? "missing" : now.sha256 === entry.sha256 ? "match" : "changed";
  };
  const [report, transcript] = await Promise.all([check(value.report), check(value.transcript)]);
  return { ok: attestation === "match" && report !== "changed" && report !== "missing" && transcript !== "changed" && transcript !== "missing", attestation, report, transcript };
}

/** One line for the person: "Verified ✓ …" or what changed. */
export function verifiedText(value: Verified): string {
  if (value.ok) return `Attestation verified ✓ · report ${value.report} · transcript ${value.transcript}`;
  if (value.attestation === "none") return "No attestation yet: the run has not ended, or it was started without attest: true";
  return `Attestation check failed ✗ · attestation ${value.attestation} · report ${value.report} · transcript ${value.transcript}`;
}
/** The card's short mark, e.g. "attested ✓ sha256:ab12cd34…". */
export function attestedMark(attestation: { sha256?: string; error?: string } | undefined): string | undefined {
  if (!attestation) return undefined;
  return attestation.sha256 ? `attested ✓ sha256:${attestation.sha256.slice(0, 8)}…` : "attestation failed";
}
