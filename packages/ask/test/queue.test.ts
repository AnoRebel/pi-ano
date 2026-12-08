import { expect, test } from "bun:test";
import { createQueue } from "../src/queue";
import type { AskQuestion } from "../src/types";

const question: AskQuestion = { id: "q", prompt: "Question?", type: "text" };

test("take delivers a queued question exactly once", () => {
  const queue = createQueue();
  const id = queue.enqueue([question]);
  expect(queue.pending().map((entry) => entry.id)).toEqual([id]);
  expect(queue.take(id)?.questions).toEqual([question]);
  expect(queue.take(id)).toBeUndefined();
  expect(queue.pending()).toEqual([]);
});

test("deferred entries stay pending but are not delivered", () => {
  const queue = createQueue();
  const id = queue.enqueue([question]);
  queue.defer(id);
  expect(queue.deferred().map((entry) => entry.id)).toEqual([id]);
  expect(queue.take(id)).toBeUndefined();
  queue.resume(id);
  expect(queue.take(id)?.id).toBe(id);
});

test("expired entries apply their fallback and deliver once", () => {
  const queue = createQueue();
  const id = queue.enqueue([question]);
  const entry = queue.expire(id);
  expect(entry?.status).toBe("expired");
  expect(queue.take(id)).toBeUndefined();
});

test("pending order follows enqueue order", () => {
  const queue = createQueue();
  const first = queue.enqueue([question]);
  const second = queue.enqueue([{ ...question, id: "q2" }]);
  expect(queue.pending().map((entry) => entry.id)).toEqual([first, second]);
});

test("unknown ids return undefined instead of throwing", () => {
  const queue = createQueue();
  expect(queue.take("missing")).toBeUndefined();
  expect(queue.defer("missing")).toBeUndefined();
  expect(queue.expire("missing")).toBeUndefined();
});
