import { isPermissionDecision, type PermissionDecision } from "./bridge.js";

export interface PendingDecision {
  id: string;
  sessionId: string;
  decided: boolean;
}

export type DecideResult =
  | { ok: true; decision: PermissionDecision }
  | { ok: false; reason: "unknown" | "stale" | "invalid" | "already-decided" };

/**
 * Request-scoped decisions. A decision is accepted only from the session that
 * opened the request, once, and only in the documented envelope.
 */
export function createDecisionRelay() {
  const open = new Map<string, PendingDecision>();

  return {
    open(id: string, sessionId: string): void {
      open.set(id, { id, sessionId, decided: false });
    },
    decide(id: string, sessionId: string, envelope: unknown): DecideResult {
      const pending = open.get(id);
      if (!pending) return { ok: false, reason: "unknown" };
      if (!isPermissionDecision(envelope)) return { ok: false, reason: "invalid" };
      if (pending.sessionId !== sessionId) return { ok: false, reason: "stale" };
      if (pending.decided) return { ok: false, reason: "already-decided" };
      pending.decided = true;
      return { ok: true, decision: envelope };
    },
    pending(): PendingDecision[] {
      return [...open.values()].filter((entry) => !entry.decided);
    },
    close(id: string): void {
      open.delete(id);
    },
  };
}

export type DecisionRelay = ReturnType<typeof createDecisionRelay>;
