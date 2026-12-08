import { expect, test } from "bun:test";
import queueStatus from "../src/queue-status";

function fakePi() {
  const events = new Map<string, Function[]>();
  const handlers = new Map<string, Function[]>();
  const statuses: (string | undefined)[] = [];
  const pi: any = {
    events: {
      on(name: string, handler: Function) {
        events.set(name, [...(events.get(name) ?? []), handler]);
        return () => {};
      },
    },
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => {};
    },
  };
  const ctx: any = { hasUI: true, ui: { setStatus: (_key: string, value: string | undefined) => statuses.push(value) } };
  const call = (map: Map<string, Function[]>, name: string) => {
    const found = map.get(name)?.[0];
    if (!found) throw new Error(`no ${name} handler registered`);
    return found;
  };
  return { pi, events, handlers, statuses, ctx, on: (name: string) => call(handlers, name), event: (name: string) => call(events, name) };
}

test("publishes the pending queue count and pauses", () => {
  const { pi, on, event, statuses, ctx } = fakePi();
  queueStatus(pi);
  on("session_start")({}, ctx);
  event("queue-steer:state")({ pending: 2, paused: false, blocked: false });
  expect(statuses.at(-1)).toBe("2");
  event("queue-steer:state")({ pending: 0, paused: true, blocked: false });
  expect(statuses.at(-1)).toBe("paused");
});

test("clears the status on shutdown", () => {
  const { pi, on, event, statuses, ctx } = fakePi();
  queueStatus(pi);
  on("session_start")({}, ctx);
  event("queue-steer:state")({ pending: 3, paused: false, blocked: false });
  expect(statuses.at(-1)).toBe("3");
  on("session_shutdown")({}, ctx);
  expect(statuses.at(-1)).toBeUndefined();
});

test("ignores malformed queue state", () => {
  const { pi, on, event, statuses, ctx } = fakePi();
  queueStatus(pi);
  on("session_start")({}, ctx);
  const before = statuses.length;
  event("queue-steer:state")({ pending: "two" });
  expect(statuses.length).toBe(before);
});
