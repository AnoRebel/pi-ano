import type { GateDecision } from "./gate.js";
import type { ToolCall } from "./gate.js";

export type ClassifierLabel = "safe" | "unsafe" | "uncertain";

export interface ClassifierVerdict {
  label: ClassifierLabel;
  confidence: number;
}

/** The classifier never receives file contents, edits, rules or conversation. */
export interface ClassifyInput {
  tool: string;
  command?: string;
  path?: string;
}

export type Classify = (input: ClassifyInput) => Promise<ClassifierVerdict>;

export interface ClassifierOptions {
  threshold?: number;
  classify?: Classify;
}

export const DEFAULT_THRESHOLD = 0.65;

/**
 * Only a safe verdict at or above the threshold grants an allow. Unsafe,
 * uncertain, a missing classifier and any failure all go to the human.
 */
export async function classifyCall(call: ToolCall, options: ClassifierOptions = {}): Promise<GateDecision> {
  if (!options.classify) return { action: "ask", reason: "classifier: not configured" };
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const payload: ClassifyInput = { tool: call.tool };
  if (call.command !== undefined) payload.command = call.command;
  if (call.path !== undefined) payload.path = call.path;

  let verdict: ClassifierVerdict;
  try {
    verdict = await options.classify(payload);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return { action: "ask", reason: `classifier error: ${message}` };
  }

  if (!Number.isFinite(verdict.confidence) || verdict.confidence < 0 || verdict.confidence > 1) {
    return { action: "ask", reason: "classifier error: invalid confidence" };
  }
  if (verdict.label === "safe" && verdict.confidence >= threshold) {
    return { action: "allow", reason: `classifier: safe ${verdict.confidence}` };
  }
  return { action: "ask", reason: `classifier: ${verdict.label} ${verdict.confidence}` };
}
