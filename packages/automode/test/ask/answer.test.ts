import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { extractionContext, extractQuestions, latestAssistantText, parseExtraction, registerAnswerCommand } from "../../src/ask/answer";
import type { FormResult } from "../../src/ask/types";

const assistant = (text: string, stopReason = "stop") => ({ type: "message", message: { role: "assistant", stopReason, content: [{ type: "text", text }] } });
const user = (text: string) => ({ type: "message", message: { role: "user", content: text } });
const call = (args: unknown) => ({ content: [{ type: "toolCall", name: "ask_user", arguments: args }], stopReason: "stop" }) as any;
const questions = { questions: [{ id: "db", prompt: "Which database?", type: "single", options: [{ label: "Postgres" }, { label: "SQLite" }] }] };

test("the latest finished assistant text is the source, with the user message before it", () => {
  expect(latestAssistantText([user("plan it"), assistant("Postgres or SQLite?")])).toEqual({ text: "Postgres or SQLite?", previousUserText: "plan it" });
  expect(latestAssistantText([assistant("half", "length")])).toHaveProperty("error");
  expect(latestAssistantText([user("hi")])).toHaveProperty("error");
});

test("the extraction prompt fences the excerpts as data", () => {
  const context: any = extractionContext({ text: "Postgres or SQLite?", previousUserText: "plan it" });
  const text = context.messages[0].content[0].text;
  expect(text).toContain("<assistant_message>\nPostgres or SQLite?\n</assistant_message>");
  expect(text).toContain("<previous_user_message>");
  expect(context.tools[0].name).toBe("ask_user");
});

test("a reply is parsed from the tool call or a fenced JSON fallback", () => {
  expect(parseExtraction(call(questions))).toMatchObject({ ok: true, input: questions });
  const fenced = { content: [{ type: "text", text: "```json\n" + JSON.stringify(questions) + "\n```" }] } as any;
  expect(parseExtraction(fenced)).toMatchObject({ ok: true });
  expect(parseExtraction(call({ questions: [] }))).toEqual({ ok: true, input: { questions: [] } });
  expect(parseExtraction(call({ questions: [{ id: "x", prompt: "Pick", type: "single" }] }))).toMatchObject({ ok: false });
  expect(parseExtraction({ content: [{ type: "text", text: "sorry" }] } as any)).toMatchObject({ ok: false });
});

test("an invalid extraction is retried once with the error", async () => {
  const contexts: any[] = [];
  const replies = [call({ questions: [{ id: "x", prompt: "Pick", type: "single" }] }), call(questions)];
  const input = await extractQuestions({
    source: { text: "Postgres or SQLite?" },
    model: {} as any,
    complete: async (_model, context) => {
      contexts.push(context);
      return replies.shift();
    },
    signal: new AbortController().signal,
  });
  expect(input.questions[0]?.id).toBe("db");
  expect(contexts[1].messages[0].content[0].text).toContain("needs at least one option");
});

test("/answer extracts, shows the form and sends the answers as the next message", async () => {
  const commands = new Map<string, any>();
  const sent: { text: string; options: unknown }[] = [];
  const pi: any = {
    registerCommand: (name: string, options: any) => commands.set(name, options),
    sendUserMessage: (text: string, options: unknown) => sent.push({ text, options }),
  };
  const answered: FormResult = { status: "submitted", answers: { db: { values: ["SQLite"], labels: ["SQLite"] } }, unanswered: [], skipped: [] };
  registerAnswerCommand(pi, () => async () => answered);
  // The loader draws with Pi's global theme; a temp agent dir keeps ~/.pi out of it.
  const agentDir = mkdtempSync(join(tmpdir(), "pi-ano-ask-answer-"));
  process.env.PI_CODING_AGENT_DIR = agentDir;
  initTheme("dark", false);
  const ctx: any = {
    model: { provider: "test", id: "m" },
    isIdle: () => true,
    sessionManager: { getBranch: () => [assistant("Postgres or SQLite?")] },
    modelRegistry: { complete: async () => call(questions) },
    ui: {
      notify() {},
      // Runs the loader factory and resolves with what it reports.
      custom: (factory: any) => new Promise((resolve) => factory({ requestRender() {} }, { fg: (_c: string, t: string) => t, bold: (t: string) => t }, {}, resolve)),
    },
  };
  await commands.get("answer").handler("", ctx);
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(agentDir, { recursive: true, force: true });
  expect(sent).toEqual([{ text: expect.stringContaining('"Which database?"="SQLite"'), options: undefined }]);
});
