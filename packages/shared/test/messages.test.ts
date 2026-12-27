import { expect, test } from "bun:test";
import { PERSON_MESSAGE_EVENT, watchMessages } from "../src/messages";

function host() {
  const on = new Map<string, Function[]>(), bus = new Map<string, Function[]>();
  const add = (map: Map<string, Function[]>) => (name: string, handler: Function) => { map.set(name, [...(map.get(name) ?? []), handler]); };
  const emit = (name: string, data: unknown) => { for (const handler of bus.get(name) ?? []) handler(data); };
  return { pi: { on: add(on), events: { on: add(bus), emit } }, emit, fire: (name: string, event: object = {}) => { for (const handler of on.get(name) ?? []) handler(event); } };
}
test("steering counts as waiting until the turn ends; follow-ups, @agents and extensions do not", () => {
  const h = host(), first = watchMessages(h.pi), second = watchMessages(h.pi);
  h.fire("input", { text: "later", source: "interactive", streamingBehavior: "followUp" });
  h.fire("input", { text: "@scout-1 look there", source: "interactive", streamingBehavior: "steer" });
  h.fire("input", { text: "x", source: "extension", streamingBehavior: "steer" });
  h.fire("input", { text: "idle prompt", source: "interactive" });
  expect(first.waiting()).toBe(false);
  h.emit(PERSON_MESSAGE_EVENT, { version: 1, lane: "steer" });
  expect([first.waiting(), second.waiting()]).toEqual([true, true]);
  h.fire("turn_end");
  expect(first.waiting()).toBe(false);
});
test("a queue extension that takes the input first is noticed through its state", () => {
  const h = host(), messages = watchMessages(h.pi);
  h.emit("queue-steer:state", { pending: 1, paused: true });
  expect(messages.waiting()).toBe(false);
  h.emit("queue-steer:state", { pending: 2, paused: false });
  expect(messages.waiting()).toBe(true);
});
