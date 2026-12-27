/** Emitted when the person sends a message while the agent works: `{ version: 1, lane: "steer" | "followUp" }`. */
export const PERSON_MESSAGE_EVENT = "pi-ano:person-message:v1";
/** pi-queue-steer-factory's queue state (`{ pending, paused }`): it takes the input before later extensions see it. */
const QUEUE_STATE_EVENT = "queue-steer:state";

interface Host {
  on(name: never, handler: never): unknown;
  events?: { on?(name: string, handler: (data: unknown) => void): unknown; emit?(name: string, data: unknown): void };
}

/**
 * Knows when a steering message is waiting for the running tool. Pi delivers steering only once the
 * turn's tools return, so a tool that merely waits ends early while `waiting()` holds.
 * Follow-ups wait for the run to end anyway and do not count.
 */
export function watchMessages(pi: object): { waiting(): boolean } {
  const host = pi as Host;
  const on = host.on.bind(host) as unknown as (name: string, handler: (event: unknown) => unknown) => unknown;
  let waiting = false, heardAt = 0, pending = 0;
  on("input", (raw) => {
    const event = raw as { text?: string; source?: string; streamingBehavior?: string } | undefined;
    if (!event?.streamingBehavior || event.source === "extension") return undefined;
    // "@scout-1 …" goes to that sub-agent, not to the agent that is waiting.
    if (event.streamingBehavior === "steer" && /^@[\w-]+\s/.test(event.text ?? "")) return undefined;
    host.events?.emit?.(PERSON_MESSAGE_EVENT, { version: 1, lane: event.streamingBehavior });
    return undefined;
  });
  host.events?.on?.(PERSON_MESSAGE_EVENT, (data) => {
    heardAt = Date.now();
    if ((data as { lane?: unknown } | null)?.lane === "steer") waiting = true;
  });
  // ponytail: the state has no lane, so a queued follow-up counts as steering when nobody saw its input first.
  host.events?.on?.(QUEUE_STATE_EVENT, (data) => {
    const state = data as { pending?: unknown; paused?: unknown } | null;
    const next = typeof state?.pending === "number" ? state.pending : 0;
    if (next > pending && !state?.paused && Date.now() - heardAt > 1000) waiting = true;
    pending = next;
  });
  for (const name of ["turn_end", "agent_start", "agent_end", "session_start"]) on(name, () => { waiting = false; });
  return { waiting: () => waiting };
}
