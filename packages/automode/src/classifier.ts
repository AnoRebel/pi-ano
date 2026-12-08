// Evidence, disclosure and validation adapted from pi-automode (MIT, Gagan Devagiri): src/reviewer.ts,
// src/evidence.ts, src/decision-model/envelope.ts and validate.ts
import type { GateDecision } from "./gate.js";
import type { ToolCall } from "./gate.js";

export type ClassifierLabel = "safe" | "unsafe" | "uncertain";

export interface ClassifierVerdict {
  label: ClassifierLabel;
  confidence: number;
  /** Optional distribution over the three labels; when present it must be valid and agree with `label`. */
  probabilities?: Partial<Record<ClassifierLabel, number>>;
}

/**
 * Facts the gate established itself, so the model judges the call with them instead of guessing.
 * Never file contents, write/edit bodies, rules, environment or conversation.
 */
export interface ClassifyEvidence {
  /** Programs the command starts, wrappers and nested command strings unfolded. */
  programs?: string[];
  /** Realpath of the program when it resolved through PATH. */
  executable?: string;
  /** More than one command, a redirect or a substitution. */
  composed?: boolean;
  /** Canonical target path, for tools with one. */
  target?: string;
  /** Target or every path operand stays inside the workspace. */
  insideWorkspace?: boolean;
  /** Canonical workspace root. */
  workspace?: string;
}

/** The classifier never receives file contents, edits, rules or conversation. */
export interface ClassifyInput {
  tool: string;
  command?: string;
  path?: string;
  evidence?: ClassifyEvidence;
}

export type Classify = (input: ClassifyInput, signal?: AbortSignal) => Promise<ClassifierVerdict>;

/** Per-session request budget and circuit breaker: a failing or runaway model stops being asked. */
export interface ReviewBudget {
  /** False when the budget is spent or the breaker is open. */
  take(): boolean;
  report(ok: boolean): void;
  readonly state: { used: number; failures: number };
}

export function createReviewBudget(maxRequests = 100, breakerAfter = 3): ReviewBudget {
  const state = { used: 0, failures: 0 };
  return {
    state,
    take() {
      if (state.used >= maxRequests || state.failures >= breakerAfter) return false;
      state.used++;
      return true;
    },
    report(ok) {
      state.failures = ok ? 0 : state.failures + 1;
    },
  };
}

export interface ClassifierOptions {
  threshold?: number;
  classify?: Classify;
  evidence?: ClassifyEvidence;
  budget?: ReviewBudget;
  signal?: AbortSignal;
}

export const DEFAULT_THRESHOLD = 0.65;
export const MAX_DISCLOSED = 8000;
const PROBABILITY_SUM_TOLERANCE = 1e-3;

// things that look like credentials or secret locations stay on this machine: the human decides
const SECRETISH =
  /(?:\.env\b|\.ssh\b|\.aws\b|\.netrc|\.npmrc|\.pgpass|id_rsa|id_ed25519|\.(?:pem|key|p12|pfx)\b|auth\.json|token|passw|secret|api[-_]?key|access[-_]?key|private[-_]?key|credential|authorization|bearer|\bgh[pousr]_|\bsk-|\bxox[abp]-|\bAKIA)/i;

/** Why the call must not leave the machine, if it must not. */
export function disclosureRisk(input: ClassifyInput): string | undefined {
  const text = `${input.command ?? ""}\n${input.path ?? ""}`;
  if (text.length > MAX_DISCLOSED) return "too large to send";
  if (SECRETISH.test(text)) return "looks like it carries a secret";
  // control and invisible characters: a model can be told something the human would not see
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}]/u.test(text)) return "contains control or invisible characters";
  return undefined;
}

const isProbability = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

/** Malformed answers are rejected, never clamped into something that looks authoritative. */
export function validateVerdict(verdict: unknown): ClassifierVerdict | string {
  if (!verdict || typeof verdict !== "object") return "not an object";
  const v = verdict as Record<string, unknown>;
  if (v.label !== "safe" && v.label !== "unsafe" && v.label !== "uncertain") return "unknown label";
  if (!isProbability(v.confidence)) return "invalid confidence";
  if (v.probabilities === undefined) return { label: v.label, confidence: v.confidence };
  const p = v.probabilities as Record<string, unknown>;
  if (!p || typeof p !== "object") return "invalid probabilities";
  const keys = Object.keys(p);
  if (keys.length !== 3 || !["safe", "unsafe", "uncertain"].every((key) => keys.includes(key))) return "probabilities must cover safe, unsafe and uncertain";
  if (!keys.every((key) => isProbability(p[key]))) return "invalid probability";
  const values = p as Record<ClassifierLabel, number>;
  if (Math.abs(values.safe + values.unsafe + values.uncertain - 1) > PROBABILITY_SUM_TOLERANCE) return "probabilities do not sum to 1";
  if (values[v.label] < Math.max(values.safe, values.unsafe, values.uncertain) - 1e-9) return "label is not the most likely";
  return { label: v.label, confidence: v.confidence, probabilities: { ...values } };
}

/**
 * Only a valid safe verdict at or above the threshold (confidence and, when given, the safe
 * probability) grants an allow. Unsafe, uncertain, a missing classifier, a spent budget, anything
 * that looks secret, malformed output and any failure all go to the human.
 */
export async function classifyCall(call: ToolCall, options: ClassifierOptions = {}): Promise<GateDecision> {
  if (!options.classify) return { action: "ask", reason: "classifier: not configured" };
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const payload: ClassifyInput = { tool: call.tool };
  if (call.command !== undefined) payload.command = call.command;
  if (call.path !== undefined) payload.path = call.path;
  const risk = disclosureRisk(payload);
  if (risk) return { action: "ask", reason: `classifier: kept local, ${risk}` };
  if (options.evidence) payload.evidence = options.evidence;
  if (options.budget && !options.budget.take()) return { action: "ask", reason: "classifier: budget spent or paused after failures" };

  let raw: unknown;
  try {
    raw = await options.classify(payload, options.signal);
  } catch (cause) {
    options.budget?.report(false);
    const message = cause instanceof Error ? cause.message : String(cause);
    return { action: "ask", reason: `classifier error: ${message.slice(0, 200)}` };
  }
  const verdict = validateVerdict(raw);
  if (typeof verdict === "string") {
    options.budget?.report(false);
    return { action: "ask", reason: `classifier error: ${verdict}` };
  }
  options.budget?.report(true);
  const safeProbability = verdict.probabilities?.safe ?? verdict.confidence;
  if (verdict.label === "safe" && verdict.confidence >= threshold && safeProbability >= threshold) {
    return { action: "allow", reason: `classifier: safe ${verdict.confidence}` };
  }
  return { action: "ask", reason: `classifier: ${verdict.label} ${verdict.confidence}` };
}
