/**
 * `/btw`: a side question the person asks while the main agent keeps working. It is a user-started
 * sub-agent run (`side`), so it streams in the conversation viewer and stays in the roster, but it
 * never wakes the main agent and none of its text reaches it, except through /btw:inject or
 * /btw:summarize, which send it as the person's own message. It adds no tool, skill or prompt text.
 */
import { readFile } from "node:fs/promises";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { getMarkdownTheme, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Markdown, truncateToWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import { endReason } from "./failure.ts";
import { taskTitle } from "./presentation.ts";
import { errorText, isLive, type Config, type RunRecord, type Task, type Thinking } from "./types.ts";
import { plain } from "./ui.ts";

/** The current side thread, saved so a /reload or restart keeps it (not sent to the model). */
export const BTW_ENTRY = "pi-ano-subagents:btw";
/** A `--save`d answer: shown in the chat, never part of the main agent's context. */
export const BTW_NOTE = "pi-ano-subagents:btw-note";
export type SideMode = "btw" | "ask" | "tangent";
export interface Exchange { question: string; answer?: string; save?: boolean }
export interface Thread { id: string; mode: SideMode; exchanges: Exchange[] }

const ANSWER_CHARS = 16000;
const LABEL: Record<SideMode, string> = { btw: "", ask: " (read-only)", tangent: " (without the conversation)" };
export const USAGE = "Usage: /btw <question> asks on the side while the agent works · /btw:ask read-only · /btw:tangent without the conversation";
const ROLE = "This is the person's side question (/btw), asked while the main agent keeps working. Answer the person directly and concisely: "
  + "they read your reply themselves, and the main agent never sees it. Do only what the question asks. contact_agent reaches the person.";
const SUMMARY = "Summarize this side conversation for the main agent in a few short lines: the decisions, findings, open questions and next steps. Output only the summary.";

/** What the extension lends: launching, continuing and showing a side run. */
export interface BtwPort {
  /** Starts a side run (trust, health and the owner are checked there); its ID. */
  launch(ctx: ExtensionContext, task: Task): Promise<string>;
  /** A run of this session, or undefined. */
  run(id: string): RunRecord | undefined;
  /** Answers its question, steers it, or continues it with the message; what happened. */
  send(ctx: ExtensionContext, run: RunRecord, message: string): Promise<string>;
  stop(id: string): Promise<void>;
  /** Opens the conversation viewer without waiting; Esc returns to the main input. */
  open(ctx: ExtensionContext, id: string): void;
  /** The viewer shows this run now. */
  viewing(id: string): boolean;
  /** btw settings, read fresh so a change applies to the next question. */
  config(): Config["btw"];
  thinking(): Thinking;
  /** The thread changed: redraw the roster, which keeps the current thread listed. */
  redraw(): void;
}

/** `--save` first or last; the rest is the question. */
export function parseQuestion(args: string): { text: string; save: boolean } {
  let text = args.trim(), save = false;
  const head = /^--save(?:\s+|$)/.exec(text);
  if (head) { save = true; text = text.slice(head[0].length).trim(); }
  if (/(?:^|\s)--save$/.test(text)) { save = true; text = text.replace(/\s*--save$/, "").trim(); }
  return { text, save };
}

/** The thread as plain Q/A text, for the main agent or a summary. */
export function threadText(thread: Thread): string {
  return thread.exchanges.map(exchange => `Q: ${exchange.question}${exchange.answer ? `\n\nA: ${exchange.answer}` : ""}`).join("\n\n---\n\n");
}

interface ModelLike { provider: string; id: string }
interface Registry { find?(provider: string, id: string): ModelLike | undefined; hasConfiguredAuth?(model: ModelLike): boolean; complete?(model: unknown, context: unknown): Promise<{ content?: { type: string; text?: string }[]; stopReason?: string; errorMessage?: string }> }
/** The side model: btw.model when it is known and has credentials, else the main model (with a warning). */
export function sideModel(ctx: Pick<ExtensionContext, "model" | "modelRegistry">, wanted: string | undefined, thinking: Thinking): { model?: string; object?: ModelLike; thinking?: Thinking; warning?: string; error?: string } {
  const registry = ctx.modelRegistry as unknown as Registry | undefined;
  let warning: string | undefined;
  if (wanted) {
    const at = wanted.indexOf("/");
    let found: ModelLike | undefined, usable = false;
    try { found = registry?.find?.(wanted.slice(0, at), wanted.slice(at + 1)); usable = Boolean(found) && (registry?.hasConfiguredAuth?.(found!) ?? true); } catch { usable = false; }
    if (found && usable) return { model: wanted, object: found, thinking: level(found, thinking) };
    warning = `btw.model ${wanted} ${found ? "has no credentials" : "is not a known model"}; using the main model`;
  }
  if (!ctx.model) return { error: "No model for /btw: pick one with /model, or set btw.model in subagents.json" };
  return { object: ctx.model, thinking: level(ctx.model, thinking), ...(warning ? { warning } : {}) };
}
/** The wanted thinking level, or the model's nearest one. */
function level(model: ModelLike, wanted: Thinking): Thinking {
  try {
    const levels = getSupportedThinkingLevels(model as never) as Thinking[];
    return levels.includes(wanted) ? wanted : levels.includes("off") ? "off" : levels[0] ?? wanted;
  } catch { return wanted; }
}

export interface Btw {
  /** The current thread's run ID. */
  current(): string | undefined;
  /** Reads the saved thread of this session. */
  restore(ctx: ExtensionContext): void;
  /** A side run asked or settled: the person hears of it here, the agent never does. */
  settled(ctx: ExtensionContext, record: RunRecord, event: "question" | "finished"): void;
  /** The viewer's follow-up question to a settled side run. */
  follow(ctx: ExtensionContext, id: string, message: string): Promise<void>;
}

export function registerBtw(pi: ExtensionAPI, port: BtwPort): Btw {
  let thread: Thread | undefined;
  const notify = (ctx: ExtensionContext, message: string, level: "info" | "warning" | "error" = "info") => {
    try { ctx.ui.notify(plain(message, 600), level); } catch { /* No UI. */ }
  };
  const persist = () => {
    try { pi.appendEntry(BTW_ENTRY, { thread: thread ?? null }); } catch { /* The thread still works in this runtime. */ }
    try { port.redraw(); } catch { /* Display only. */ }
  };
  const forget = () => { thread = undefined; persist(); };

  pi.registerEntryRenderer?.(BTW_NOTE, (entry, { expanded }, theme) => {
    const data = (entry.data ?? {}) as { question?: string; answer?: string };
    const answer = new Markdown(data.answer ?? "", 0, 0, getMarkdownTheme());
    return {
      invalidate() { answer.invalidate(); },
      render(width: number): string[] {
        // One column each side, like Pi's own messages.
        const inner = Math.max(1, width - 2);
        const lines = answer.render(inner);
        const shown = expanded || lines.length <= 24 ? lines : [...lines.slice(0, 20), theme.fg("dim", `… ${lines.length - 20} more lines (expand to read all)`)];
        return ["", ...[
          truncateToWidth(`${theme.fg("accent", theme.bold("btw"))} ${theme.fg("dim", "· saved side answer · not in the agent's context")}`, inner),
          ...wrapTextWithAnsi(theme.fg("muted", `› ${plain(data.question ?? "", 2000)}`), inner),
          ...shown,
        ].map(line => ` ${line}`)];
      },
    } satisfies Component;
  });

  /** Asks, or continues the thread in the same mode. Never awaited by the command: the input stays free. */
  async function ask(ctx: ExtensionContext, mode: SideMode, text: string, save: boolean): Promise<void> {
    const prior = thread && port.run(thread.id);
    if (thread && prior && thread.mode === mode) {
      const exchange: Exchange = { question: text, ...(save ? { save: true } : {}) };
      thread.exchanges.push(exchange);
      try {
        const how = await port.send(ctx, prior, text);
        persist();
        notify(ctx, `btw: ${how}`);
        port.open(ctx, prior.id);
      } catch (error) {
        thread.exchanges = thread.exchanges.filter(item => item !== exchange);
        notify(ctx, `btw: not continued: ${errorText(error)} · /btw:new starts a fresh thread`, "error");
      }
      return;
    }
    const settings = port.config();
    const choice = sideModel(ctx, settings.model, settings.thinking ?? port.thinking());
    if (choice.error) { notify(ctx, choice.error, "error"); return; }
    if (choice.warning) notify(ctx, choice.warning, "warning");
    const task: Task = {
      task: text, mode: mode === "ask" ? "inspect" : "edit", name: "btw", role: ROLE,
      ...(mode === "tangent" ? {} : { context: "fork" as const }),
      ...(choice.model ? { model: choice.model } : {}), ...(choice.thinking ? { thinking: choice.thinking } : {}),
    };
    let id: string;
    try { id = await port.launch(ctx, task); }
    catch (error) { notify(ctx, `btw: not started: ${errorText(error)}`, "error"); return; }
    const switched = Boolean(thread && prior);
    thread = { id, mode, exchanges: [{ question: text, ...(save ? { save: true } : {}) }] };
    persist();
    notify(ctx, `btw: asking${LABEL[mode]}${switched ? " in a new thread (the earlier one stays in the roster)" : ""} · Esc returns to your input; ↓ reaches it in the roster`);
    port.open(ctx, id);
  }

  async function handoff(ctx: ExtensionContext, instructions: string, summarize: boolean): Promise<void> {
    if (!thread) { notify(ctx, "Nothing to send: there is no side thread. /btw <question> starts one", "warning"); return; }
    const run = port.run(thread.id);
    if (run && isLive(run.state)) { notify(ctx, "btw is still answering: send it once the answer is in", "warning"); return; }
    if (!thread.exchanges.some(exchange => exchange.answer)) { notify(ctx, "Nothing to send yet: the side thread has no answer", "warning"); return; }
    let body = threadText(thread);
    const sent = thread;
    if (summarize) {
      const settings = port.config();
      const choice = sideModel(ctx, settings.model, "off");
      const registry = ctx.modelRegistry as unknown as Registry | undefined;
      if (choice.error) { notify(ctx, choice.error, "error"); return; }
      if (typeof registry?.complete !== "function") { notify(ctx, "This Pi cannot make a one-off model request; /btw:inject sends the whole thread", "error"); return; }
      notify(ctx, "btw: summarizing the side thread (one model request)…");
      try {
        const reply = await registry.complete(choice.object, { systemPrompt: SUMMARY, messages: [{ role: "user", content: [{ type: "text", text: body }], timestamp: Date.now() }] });
        if (reply.stopReason === "error" || reply.stopReason === "aborted") throw new Error(reply.errorMessage ?? `the request ${reply.stopReason === "error" ? "failed" : "was aborted"}`);
        body = (reply.content ?? []).filter(block => block.type === "text").map(block => block.text ?? "").join("\n").trim();
        if (!body) throw new Error("the model returned no summary");
      } catch (error) { notify(ctx, `btw: summary failed: ${errorText(error)} · the thread is kept`, "error"); return; }
    }
    if (thread !== sent) return; // Cleared or replaced while the summary was written.
    const extra = instructions.trim();
    const content = `Here is ${summarize ? "a summary of " : ""}a side conversation I had (/btw)${extra ? `. ${extra}` : ":"}\n\n${body}`;
    const idle = typeof ctx.isIdle === "function" ? ctx.isIdle() : true;
    try { if (idle) pi.sendUserMessage(content); else pi.sendUserMessage(content, { deliverAs: "followUp" }); }
    catch (error) { notify(ctx, `btw: not sent: ${errorText(error)}`, "error"); return; }
    const count = sent.exchanges.length;
    forget();
    notify(ctx, `Sent ${summarize ? "a summary of " : ""}the side thread (${count} question${count === 1 ? "" : "s"}) to the agent${idle ? "" : " · it follows the current turn"}; /btw starts a new thread`);
  }

  const command = (mode: SideMode, fresh = false) => async (args: string, ctx: ExtensionContext) => {
    const { text, save } = parseQuestion(args);
    if (fresh) {
      const had = Boolean(thread);
      if (had) forget();
      if (!text) { notify(ctx, `${had ? "Side thread closed. " : ""}The next /btw <question> starts a fresh thread`); return; }
    }
    if (!text) {
      const run = thread && port.run(thread.id);
      if (run && ctx.mode === "tui") port.open(ctx, run.id);
      else notify(ctx, run ? `btw · ${taskTitle(run.task)} · ${run.state}` : USAGE);
      return;
    }
    void ask(ctx, mode, text, save);
  };
  const QUESTION = "[--save] <question>";
  pi.registerCommand("btw", { description: `Ask a side question while the agent works; the agent never sees it: /btw ${QUESTION} (--save also shows the answer in the chat; no text opens the thread)`, handler: command("btw") });
  pi.registerCommand("side", { description: `Same as /btw: /side ${QUESTION}`, handler: command("btw") });
  pi.registerCommand("btw:new", { description: "Start a fresh side thread: /btw:new [question]", handler: command("btw", true) });
  pi.registerCommand("btw:ask", { description: `Read-only side question, with the conversation: /btw:ask ${QUESTION}`, handler: command("ask") });
  pi.registerCommand("btw:tangent", { description: `Side question without the conversation: /btw:tangent ${QUESTION}`, handler: command("tangent") });
  pi.registerCommand("btw:inject", { description: "Send the side thread to the agent as your message: /btw:inject [instructions]", handler: async (args, ctx) => { await handoff(ctx, args, false); } });
  pi.registerCommand("btw:summarize", { description: "Send a short summary of the side thread to the agent (one extra model request): /btw:summarize [instructions]", handler: async (args, ctx) => { void handoff(ctx, args, true); } });
  pi.registerCommand("btw:clear", {
    description: "End and forget the side thread (a live answer is stopped)",
    async handler(_args, ctx) {
      if (!thread) { notify(ctx, "No side thread to clear"); return; }
      const run = port.run(thread.id);
      forget();
      if (run && isLive(run.state)) await port.stop(run.id).catch(() => {});
      notify(ctx, "Side thread cleared");
    },
  });

  return {
    current: () => thread?.id,
    restore(ctx) {
      // A thread whose run this session does not have (a copied session, say) is simply not found.
      thread = undefined;
      let entries: readonly { type: string; customType?: string; data?: unknown }[] = [];
      try { entries = ctx.sessionManager.getEntries?.() ?? []; } catch { /* Older hosts: no saved thread. */ }
      for (const entry of entries) {
        if (entry.type !== "custom" || entry.customType !== BTW_ENTRY) continue;
        const data = entry.data as { thread?: Thread | null } | undefined;
        if (data && "thread" in data) thread = data.thread ?? undefined;
      }
    },
    settled(ctx, record, event) {
      const current = thread?.id === record.id ? thread : undefined;
      if (event === "question") {
        notify(ctx, `btw asks: ${taskTitle(record.question?.message ?? "")} · reply in its view${current ? " or with /btw <answer>" : ""}`, "warning");
        return;
      }
      if (record.state !== "completed") {
        notify(ctx, `btw ${record.state === "cancelled" ? "stopped" : "failed"}: ${endReason(record)}${current ? " · /btw <text> tries again in this thread, /btw:new starts over" : ""}`,
          record.state === "cancelled" ? "warning" : "error");
        return;
      }
      void (async () => {
        let answer = "";
        try { answer = record.reportPath ? (await readFile(record.reportPath, "utf8")).trim() : ""; } catch { /* Shown in the viewer anyway. */ }
        if (answer.length > ANSWER_CHARS) answer = `${answer.slice(0, ANSWER_CHARS)}\n[clipped]`;
        const exchange = current?.exchanges.at(-1);
        if (current && exchange && answer) {
          exchange.answer = answer;
          if (exchange.save) {
            delete exchange.save;
            try {
              pi.appendEntry(BTW_NOTE, { question: exchange.question, answer });
              if (!pi.registerEntryRenderer) notify(ctx, `btw: ${answer}`);
            } catch (error) { notify(ctx, `btw: answer not saved: ${errorText(error)}`, "warning"); }
          }
          if (thread === current) persist();
        }
        if (ctx.mode !== "tui") notify(ctx, `btw: ${answer || "answered"}`);
        else if (!port.viewing(record.id)) notify(ctx, `btw answered: ${taskTitle(answer || record.task)} · /btw opens it`);
      })();
    },
    async follow(ctx, id, message) {
      const run = port.run(id);
      if (!run) throw new Error("This side run is gone");
      const exchange: Exchange = { question: message };
      if (thread?.id === id) thread.exchanges.push(exchange);
      try { await port.send(ctx, run, message); persist(); }
      catch (error) { if (thread?.id === id) thread.exchanges = thread.exchanges.filter(item => item !== exchange); throw error; }
    },
  };
}
