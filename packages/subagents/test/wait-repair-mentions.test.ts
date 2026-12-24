import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { AutocompleteProvider } from "@earendil-works/pi-tui";
import { Background } from "../src/background.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { endReason, failureText, lastAssistantText, resumeHint, unfinished } from "../src/failure.ts";
import { findMention, mentionProvider, parseMention, slug } from "../src/mentions.ts";
import { prepare, repairArguments, takeRepairs } from "../src/repair.ts";
import { RunManager } from "../src/runs.ts";
import type { RunRecord } from "../src/types.ts";
import { holdKey, runnerCards, withHint } from "../src/ui.ts";
import { MemoryStore, plan, temp, waitForAbort } from "./helpers.ts";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text, bg: (_color: string, text: string) => text } as unknown as Theme;
function record(extra: Partial<RunRecord> = {}): RunRecord {
  return { id: "11111111-2222-3333-4444-555555555555", owner: "o", agent: "scout", mode: "inspect", cwd: "/w", workspace: "/w", model: "fixture/m",
    thinking: "low", task: "Map the parser", state: "running", startedAt: new Date().toISOString(), elapsedMs: 0, metadataPath: "/e/run.json", ...extra };
}

test("repair fixes what weak models get wrong and never invents a field", () => {
  const whole = repairArguments(JSON.stringify({ action: "run", tasks: [{ task: "x", mode: "inspect" }] }));
  assert.deepEqual(whole.value, { action: "run", tasks: [{ task: "x", mode: "inspect" }] });
  assert.match(whole.notes[0]!, /JSON string/);
  const stuffed = repairArguments({ arguments: JSON.stringify({ action: "status", id: "abc" }) });
  assert.deepEqual(stuffed.value, { action: "status", id: "abc" });
  const fields = repairArguments({ action: "run", detach: "true", tasks: JSON.stringify({ task: "x", mode: "edit", worktree: "false", step: "2", role: null }) });
  assert.deepEqual(fields.value, { action: "run", detach: true, tasks: [{ task: "x", mode: "edit", worktree: false, step: 2 }] });
  assert.deepEqual(repairArguments({ action: "wait", ids: "abc", timeoutMs: "5000", message: null }).value, { action: "wait", ids: ["abc"], timeoutMs: 5000 });
  const missing = { action: "run", tasks: [{ mode: "inspect" }] };
  assert.equal(repairArguments(missing).value, missing, "nothing to repair: the same object, no task text invented");
  assert.deepEqual(repairArguments({ action: "run", tasks: "do the thing" }).value, { action: "run", tasks: "do the thing" }, "free text is not turned into a task");
  assert.equal(repairArguments("not json").value, "not json");
  // the halyard session: model held the mode, eight times
  const typo = repairArguments({ action: "run", tasks: [{ task: "audit", name: "go-audit", model: "inspect", context: "fresh" }, { task: "b", model: "" }] });
  assert.deepEqual(typo.value, { action: "run", tasks: [{ task: "audit", name: "go-audit", context: "fresh", mode: "inspect" }, { task: "b" }] });
  assert.deepEqual(typo.notes, ['read tasks[0].model "inspect" as mode', "dropped empty tasks[1].model"]);
  // one task at the top level, in this tool's names or Claude Code's
  assert.deepEqual(repairArguments({ task: "review", agent: "reviewer", async: true, model: "opus" }).value,
    { action: "run", detach: true, tasks: [{ task: "review", model: "opus", template: "reviewer" }] });
  assert.deepEqual(repairArguments({ prompt: "map it", subagent_type: "scout", run_in_background: false }).value,
    { action: "run", detach: false, tasks: [{ task: "map it", template: "scout" }] });
  assert.equal((repairArguments({ action: "status", task: "x" }).value as { action: string }).action, "status", "other actions are left alone");
  // the print-mode run: cwd and timeoutMs at the top of run
  assert.deepEqual(repairArguments({ action: "run", cwd: "/w", timeoutMs: 60000, tasks: [{ task: "a" }, { task: "b", cwd: "/x" }] }).value,
    { action: "run", tasks: [{ task: "a", cwd: "/w" }, { task: "b", cwd: "/x" }] });
  assert.deepEqual(repairArguments({ action: "workflow", name: "w", cwd: "/w" }).value, { action: "workflow", name: "w", cwd: "/w" }, "workflow keeps its own cwd");
  // prepareArguments' notes reach execute.
  const prepared = prepare(JSON.stringify({ action: "list" }));
  assert.deepEqual(takeRepairs(prepared).notes, ["parsed the arguments from a JSON string"]);
  assert.deepEqual(takeRepairs(prepared).notes, [], "notes are taken once");
});

test("failure text names the reason, the last words, the transcript and how to continue", async t => {
  const root = await temp(t), session = path.join(root, "s.jsonl");
  await writeFile(session, [
    JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "first" }] } }),
    JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "Found two bugs so far." }, { type: "toolCall" }] } }),
    JSON.stringify({ type: "message", message: { role: "toolResult", content: [{ type: "text", text: "noise" }] } }),
    "{broken",
  ].join("\n"));
  assert.equal(lastAssistantText(session), "Found two bugs so far.");
  assert.equal(lastAssistantText(path.join(root, "missing.jsonl")), undefined);
  const stopped = record({ state: "cancelled", sessionPath: session, resume: { eligible: true, attempts: 0, maxAttempts: 3, kind: "cancelled" } });
  assert(unfinished(stopped) && !unfinished(record({ state: "completed" })) && !unfinished(record()));
  const text = failureText(stopped);
  assert.match(text, /did not finish: stopped by the user\.\nPartial output before the failure:\n {2}Found two bugs so far\.\nTranscript: .*s\.jsonl/);
  assert.match(text, /"action":"resume","id":"11111111-2222-3333-4444-555555555555"/);
  assert.equal(endReason(record({ state: "cancelled", watchdog: "turn limit 5 reached" })), "stopped by the run guard: turn limit 5 reached");
  assert.equal(endReason(record({ state: "interrupted" })), "interrupted because Pi ended or reloaded while it was working");
  assert.equal(endReason(record({ state: "failed", error: "401 bad key" })), "error: 401 bad key");
  assert.match(resumeHint(record({ state: "failed" })), /no transcript/);
  assert.match(resumeHint(record({ state: "failed", sessionPath: session, resume: { eligible: false, attempts: 0, maxAttempts: 3, kind: "provider" } })), /cannot resume/);
});

test("a stopped run resumes with its context, and a finished one takes a follow-up message", async () => {
  const prompts: (string | undefined)[] = [];
  const manager = new RunManager({ owner: "o", config: DEFAULT_CONFIG, store: new MemoryStore(), notify: async () => {} } as never);
  const task = plan(undefined, {
    async start(context) {
      context.transcript(`${context.directory}/t.jsonl`);
      return { prompt: async (message?: string) => { prompts.push(message); return prompts.length === 1 ? waitForAbort(context) : { report: "ok", toolErrors: 0 }; },
        steer: async () => "q", followUp: async () => "q", abort: async () => {}, dispose() {} };
    },
  });
  const [id] = await manager.launch([task]);
  await new Promise(resolve => setTimeout(resolve, 10));
  await manager.stop(id!);
  assert.equal(manager.status(id!).state, "cancelled");
  await manager.resume(id!, undefined, "focus on the lexer");
  await manager.settled(id!);
  assert.equal(manager.status(id!).state, "completed");
  assert.match(prompts[1]!, /You were stopped before you finished[\s\S]*focus on the lexer/);
  await assert.rejects(manager.resume(id!), /Resume requires/, "a finished run needs a message");
  await manager.resume(id!, undefined, "one more thing");
  await manager.settled(id!);
  assert.equal(prompts[2], "one more thing", "a follow-up is the person's message alone");
  assert.equal(manager.status(id!).resume?.attempts, 1, "follow-ups do not use resumes");
  await manager.shutdown();
});

test("mentions parse, resolve by name, template or ID, and join Pi's @ completion", async () => {
  assert.deepEqual(parseMention("  @scout-2 look at the tests\nand docs "), { token: "scout-2", message: "look at the tests\nand docs" });
  assert.equal(parseMention("@scout-2"), undefined, "a bare mention has no message");
  assert.equal(parseMention("hello @scout"), undefined);
  const a = record({ id: "aaaaaaaa-0000-0000-0000-000000000000", state: "completed" });
  const b = record({ id: "bbbbbbbb-0000-0000-0000-000000000000" });
  const name = (run: RunRecord) => run === a ? "Scout 1" : "Scout 2";
  assert.equal(slug("Security reviewer 3"), "security-reviewer-3");
  assert.equal(findMention("Scout-1", [a, b], name), a);
  assert.equal(findMention("scout", [a, b], name), b, "a template name picks its latest live run");
  assert.equal(findMention("bbbbbbbb", [a, b], name), b);
  assert.equal(findMention("src/index.ts", [a, b], name), undefined);
  const files: AutocompleteProvider = {
    async getSuggestions(lines, _line, col) { const before = lines[0]!.slice(0, col); return before.startsWith("@") ? { prefix: before, items: [{ value: "@src/", label: "src/" }] } : null; },
    applyCompletion: (lines, line, col, item, prefix) => ({ lines: [lines[line]!.slice(0, col - prefix.length) + item.value + lines[line]!.slice(col)], cursorLine: line, cursorCol: 99 }),
  };
  let enabled = true;
  const provider = mentionProvider(files, () => ({ enabled: () => enabled, runs: () => [a, b], name, send: async () => "" }));
  const signal = new AbortController().signal;
  const offered = await provider.getSuggestions(["@sc"], 0, 3, { signal });
  assert.deepEqual(offered!.items.map(item => item.label), ["@scout-2", "@scout-1", "src/"], "sub-agents first, files kept");
  const applied = provider.applyCompletion(["@sc"], 0, 3, offered!.items[0]!, offered!.prefix);
  assert.deepEqual(applied, { lines: ["@scout-2 "], cursorLine: 0, cursorCol: 9 });
  assert.equal(provider.applyCompletion(["@sc"], 0, 3, offered!.items[2]!, "@sc").cursorCol, 99, "file items go to Pi's provider");
  assert.equal(await provider.getSuggestions(["fix @sc"], 0, 7, { signal }), null, "only at the start of the prompt");
  enabled = false;
  assert.deepEqual((await provider.getSuggestions(["@sc"], 0, 3, { signal }))!.items.map(item => item.label), ["src/"], "mentions: false leaves completion alone");
});

test("ctrl+b is held only while focused, the hint waits two seconds, and detached cards read the runner's status", async t => {
  let handler: ((data: string) => { consume?: boolean } | undefined) | undefined;
  const ui = { onTerminalInput: (next: typeof handler) => { handler = next; return () => { handler = undefined; }; } };
  let focused = true, pressed = 0;
  const release = holdKey(ui, "ctrl+b", () => focused, () => { pressed++; })!;
  assert.equal(handler!("b"), undefined);
  assert.deepEqual(handler!("\x02"), { consume: true });
  focused = false;
  assert.equal(handler!("\x02"), undefined, "with focus elsewhere the key goes on to Pi");
  assert.equal(pressed, 1);
  release();
  assert.equal(handler, undefined);
  assert.equal(holdKey(ui, "off", () => true, () => {}), undefined);
  assert.equal(holdKey({}, "ctrl+b", () => true, () => {}), undefined, "hosts without a terminal hook keep their keys");

  const inner = { invalidate() {}, render: () => ["card"] };
  assert.deepEqual(withHint(inner, "(ctrl+b to stop waiting)", Date.now(), theme, 1).render(40), ["card"]);
  assert.deepEqual(withHint(inner, "(ctrl+b to stop waiting)", Date.now() - 2500, theme, 1).render(40), ["card", " (ctrl+b to stop waiting)"]);

  const root = await temp(t), runnerId = "cccccccc-0000-4000-8000-000000000000";
  const dir = path.join(root, "pi-ano", "subagents", "runners", runnerId);
  const bg = new Background({ agentDir: root, project: "/w", config: () => DEFAULT_CONFIG, deliver() {}, changed() {} });
  const fallback = { invalidate() {}, render: () => ["Sub-agents · detached runner cccccccc"] };
  const frame = { pad: 1, paint: (text: string) => text };
  const cards = runnerCards(() => bg.runsOf(runnerId), run => run.agent, theme, frame, fallback);
  assert.deepEqual(cards.render(60), ["Sub-agents · detached runner cccccccc"], "before the runner reports, the plain line");
  assert.equal(cards.live(), true);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "job.json"), JSON.stringify({ version: 1, id: runnerId, kind: "run", project: "/w", cwd: "/w", owner: "o", createdAt: new Date().toISOString(), deadline: new Date(Date.now() + 1e6).toISOString(), link: {}, config: DEFAULT_CONFIG }));
  await writeFile(path.join(dir, "runner.json"), JSON.stringify({ pid: 0, startedAt: "", heartbeatAt: new Date().toISOString(), state: "done", runs: [record({ state: "completed", endedAt: new Date().toISOString(), toolUses: 3 })], chains: [] }));
  cards.invalidate();
  const drawn = cards.render(80).join("\n");
  assert.match(drawn, /scout {2}Map the parser/);
  assert.match(drawn, /3 tool uses/);
  assert.equal(cards.live(), false, "a settled runner stops the row's clock");
  assert.equal(bg.runsOf("not-an-id"), undefined);
});
