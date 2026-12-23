import { expect, test } from "bun:test";
import { createAskRuntime } from "../../src/ask/background";
import { planDelivery } from "../../src/ask/delivery";
import { ASK_ANSWER_MESSAGE_TYPE, ASK_JOURNAL_ENTRY_TYPE, createAskJournal, pendingForms, replayJournal } from "../../src/ask/journal";
import { executeAsk } from "../../src/ask/tools";
import type { PresentOptions } from "../../src/ask/tool";
import type { AskQuestion, FormResult } from "../../src/ask/types";

const question: AskQuestion = { id: "fw", prompt: "Which framework?", type: "single", options: [{ label: "Vitest" }, { label: "Bun" }] };
const answered = (value: string): FormResult => ({ status: "submitted", answers: { fw: { values: [value], labels: [value] } }, unanswered: [], skipped: [] });

/** A Pi session in miniature: entries and messages land on one branch, as Pi writes them. */
function fakeSession(branch: any[] = []) {
  const sent: { content: string; triggerTurn?: boolean; details: any }[] = [];
  const shown: { questions: readonly AskQuestion[]; options: PresentOptions; resolve: (result: FormResult) => void }[] = [];
  const widgets: (string[] | undefined)[] = [];
  let editor = "";
  let idle = true;
  const pi: any = {
    appendEntry: (customType: string, data: unknown) => branch.push({ type: "custom", customType, data }),
    sendMessage: (message: any, options: any) => {
      sent.push({ content: message.content, triggerTurn: options?.triggerTurn, details: message.details });
      branch.push({ type: "custom_message", ...message });
    },
  };
  const ctx: any = {
    hasUI: true,
    mode: "tui",
    isIdle: () => idle,
    sessionManager: { getBranch: () => branch },
    ui: {
      getEditorText: () => editor,
      setWidget: (_key: string, lines: string[] | undefined) => widgets.push(lines),
      theme: { fg: (_color: string, text: string) => text },
      notify() {},
    },
  };
  const presenter = (questions: readonly AskQuestion[], options: PresentOptions) =>
    new Promise<FormResult>((resolve) => {
      shown.push({ questions, options, resolve });
      options.signal.addEventListener("abort", () => resolve({ status: "cancelled", answers: {}, unanswered: [], skipped: [] }));
    });
  const notified: string[] = [];
  const runtime = createAskRuntime(pi, { presenterFor: () => presenter, notify: (subject) => notified.push(subject) });
  return {
    branch, sent, shown, widgets, notified, runtime, ctx, pi, presenter,
    setEditor: (text: string) => { editor = text; },
    setIdle: (value: boolean) => { idle = value; },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a background question returns a receipt, opens in the empty composer and wakes the idle agent once", async () => {
  const session = fakeSession();
  const receipt = await executeAsk({ background: true, questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  expect(receipt.details).toMatchObject({ status: "queued", pending: 1 });
  expect(receipt.details.requestId).toMatch(/^ask-/);
  expect(receipt.content[0]?.text).toContain("Not an answer");
  expect(session.notified).toEqual(["Which framework?"]);
  expect(session.shown).toHaveLength(1);

  session.shown[0]?.resolve(answered("Vitest"));
  await settle();
  expect(session.sent).toHaveLength(1);
  expect(session.sent[0]?.triggerTurn).toBe(true);
  expect(session.sent[0]?.content).toContain(`answered ask_user ${receipt.details.requestId}`);
  expect(session.sent[0]?.content).toContain('fw "Which framework?": Vitest');

  // The branch now proves delivery: a later pump or a reload sends nothing again.
  session.runtime.delivery.post();
  session.runtime.delivery.pump(session.ctx);
  const reloaded = fakeSession(session.branch);
  reloaded.runtime.attach(reloaded.ctx);
  expect(session.sent).toHaveLength(1);
  expect(reloaded.sent).toHaveLength(0);
});

test("a queued form never takes over a draft; /ask-panel brings it", async () => {
  const session = fakeSession();
  session.setEditor("half a message");
  await executeAsk({ background: true, questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  expect(session.shown).toHaveLength(0);
  expect(session.widgets.at(-1)).toEqual(["1 question waiting · /ask-panel"]);
  session.runtime.open(session.ctx);
  expect(session.shown).toHaveLength(1);
});

test("a pending form and its draft survive a reload", async () => {
  const session = fakeSession();
  await executeAsk({ background: true, questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  session.shown[0]?.options.onChange?.({ answers: { fw: { values: ["Bun"] } } });

  const reloaded = fakeSession(session.branch);
  reloaded.runtime.attach(reloaded.ctx);
  expect(reloaded.shown).toHaveLength(0);
  expect(reloaded.widgets.at(-1)).toEqual(["1 question waiting · /ask-panel"]);
  reloaded.runtime.open(reloaded.ctx);
  expect(reloaded.shown[0]?.options.draft).toEqual({ answers: { fw: { values: ["Bun"] } } });
  reloaded.shown[0]?.resolve(answered("Bun"));
  await settle();
  expect(reloaded.sent).toHaveLength(1);
});

test("Ctrl+L on a blocking form returns deferred and the answer follows as a message", async () => {
  const session = fakeSession();
  const call = executeAsk({ questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter, toolCallId: "call-1" });
  expect(session.shown).toHaveLength(1);
  expect(session.shown[0]?.options.allowDefer).toBe(true);
  session.shown[0]?.resolve({ status: "deferred", answers: {}, unanswered: ["fw"], skipped: [] });
  const receipt = await call;
  expect(receipt.details.status).toBe("deferred");
  // Put away: it waits until /ask-panel, even though the composer is empty.
  expect(session.shown).toHaveLength(1);
  expect(pendingForms(replayJournal(session.branch))).toHaveLength(1);

  session.runtime.open(session.ctx);
  session.shown[1]?.resolve(answered("Vitest"));
  await settle();
  expect(session.sent).toHaveLength(1);
  expect(session.sent[0]?.details.requestId).toBe(receipt.details.requestId);
});

test("a blocking form's answer is its tool result, never also a message", async () => {
  const session = fakeSession();
  const call = executeAsk({ questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter, toolCallId: "call-1" });
  session.shown[0]?.resolve(answered("Bun"));
  const result = await call;
  expect(result.details).toMatchObject({ status: "submitted", requestId: expect.stringMatching(/^ask-/) });
  session.runtime.settled(session.ctx, false);
  expect(session.sent).toHaveLength(0);
});

test("an answer journalled before Pi died, without its tool result, is adopted and sent once", () => {
  const branch: any[] = [];
  const journal = createAskJournal((entry) => branch.push({ type: "custom", customType: ASK_JOURNAL_ENTRY_TYPE, data: entry }));
  const requestId = journal.recordForm({ mode: "foreground", form: { questions: [question] }, toolCallId: "call-9" });
  journal.recordOutcome(requestId, { status: "submitted", answers: { fw: { values: ["Bun"], labels: ["Bun"] } }, unanswered: [], skipped: [], expired: [] }, "tool");

  const session = fakeSession(branch);
  session.runtime.attach(session.ctx);
  expect(session.sent).toHaveLength(1);
  session.runtime.attach(session.ctx);
  expect(session.sent).toHaveLength(1);
});

test("while the agent works, answers join at the next turn boundary", async () => {
  const session = fakeSession();
  session.setIdle(false);
  await executeAsk({ background: true, questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  session.shown[0]?.resolve(answered("Vitest"));
  await settle();
  expect(session.sent).toHaveLength(0);

  const result = session.runtime.delivery.boundary(session.ctx, { entries: [], outcome: "completed" });
  expect(result?.continue).toBe(true);
  expect(result?.entries?.[0]).toMatchObject({ type: "custom_message", customType: ASK_ANSWER_MESSAGE_TYPE });
});

test("a cancellation is recorded without starting a turn", async () => {
  const session = fakeSession();
  await executeAsk({ background: true, questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  session.shown[0]?.resolve({ status: "cancelled", answers: {}, unanswered: ["fw"], skipped: [], comment: "not now" });
  await settle();
  expect(session.sent[0]?.triggerTurn).toBe(false);
  expect(session.sent[0]?.content).toContain("Reason: not now");
});

test("a blocking form makes an open queued form step aside, then brings it back with its draft", async () => {
  const session = fakeSession();
  await executeAsk({ background: true, questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  session.shown[0]?.options.onChange?.({ answers: { fw: { values: ["Bun"] } } });
  const call = executeAsk({ questions: [{ id: "go", prompt: "Go?", type: "text" }] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  expect(session.shown[0]?.options.signal.aborted).toBe(true);
  session.shown[1]?.resolve({ status: "submitted", answers: { go: { values: ["yes"], labels: ["yes"] } }, unanswered: [], skipped: [] });
  await call;
  await settle();
  expect(session.shown).toHaveLength(3);
  expect(session.shown[2]?.options.draft).toEqual({ answers: { fw: { values: ["Bun"] } } });
  expect(session.sent).toHaveLength(0);
});

test("a queued form never opens over a blocking legacy form", async () => {
  const session = fakeSession();
  let finish: () => void = () => {};
  const blocking = session.runtime.foreground(session.ctx, undefined, () => new Promise<void>((resolve) => { finish = resolve; }));
  await executeAsk({ background: true, questions: [question] }, session.ctx, { runtime: session.runtime, presenterFor: () => session.presenter });
  expect(session.shown).toHaveLength(0);
  finish();
  await blocking;
  expect(session.shown).toHaveLength(1);
});

test("a foreground form the conversation moved past is not recovered", () => {
  const branch: any[] = [];
  const journal = createAskJournal((entry) => branch.push({ type: "custom", customType: ASK_JOURNAL_ENTRY_TYPE, data: entry }));
  journal.recordForm({ mode: "foreground", form: { questions: [question] } });
  expect(pendingForms(replayJournal(branch))).toHaveLength(1);
  branch.push({ type: "message", message: { role: "user", content: "never mind" } });
  expect(pendingForms(replayJournal(branch))).toHaveLength(0);
});

test("unknown or foreign journal entries are ignored", () => {
  const records = replayJournal([
    { type: "custom", customType: ASK_JOURNAL_ENTRY_TYPE, data: { v: 99, kind: "form", requestId: "x" } },
    { type: "custom", customType: ASK_JOURNAL_ENTRY_TYPE, data: { v: 1, kind: "draft", requestId: "never-asked", draft: { answers: {} } } },
    { type: "custom", customType: "other", data: {} },
  ]);
  expect(records).toEqual([]);
});

test("the delivery planner proposes at boundaries, wakes once when idle and never wakes for cancellations", () => {
  const items = [
    { outcomeId: "a", cancelled: false, inFlight: false },
    { outcomeId: "b", cancelled: false, inFlight: false },
    { outcomeId: "c", cancelled: true, inFlight: true },
  ];
  expect(planDelivery(items, { trigger: "boundary", idle: false }).map((step) => step.action)).toEqual(["propose", "propose", "hold"]);
  expect(planDelivery(items, { trigger: "now", idle: true }).map((step) => step.action)).toEqual(["wake", "hold", "hold"]);
  expect(planDelivery(items, { trigger: "now", idle: false }).map((step) => step.action)).toEqual(["hold", "hold", "hold"]);
  expect(planDelivery([{ outcomeId: "x", cancelled: true, inFlight: false }], { trigger: "settled", idle: false })[0]?.action).toBe("append");
  expect(planDelivery([{ outcomeId: "x", cancelled: false, inFlight: false }], { trigger: "settled", idle: false, aborted: true })[0]?.action).toBe("append");
});
