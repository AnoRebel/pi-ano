// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { attestedMark } from "./attest.ts";
import { getMarkdownTheme, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Editor, Markdown, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type Focusable, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { errorText, isLive, type RunRecord } from "./types.ts";
import { formatUsage } from "./usage.ts";
import { formatContext, formatElapsed, plain } from "./ui.ts";
import { HumanState, stateLabel } from "./presentation.ts";
import { conversationText, liveSession, readConversation, type ConversationMessage } from "./conversation.ts";
import { threadOverlay } from "./fleet.ts";
import { ChatLog, chatKit, type ChatKit } from "./chat.ts";

export type HumanCommand = { action: "list" } | { action: "attach"; id: string } | { action: "stop"; id: string }
  | { action: "resume"; id: string }
  | { action: "steer"; id: string; message: string } | { action: "followUp"; id: string; message: string } | { action: "reply"; id: string; message: string }
  | { action: "doctor" } | { action: "cost" } | { action: "merge"; id: string; op: "diff" | "apply" | "discard" }
  | { action: "cleanup" } | { action: "clear" } | { action: "missions" } | { action: "schedules" }
  | { action: "mission" | "schedule"; op: "pause" | "resume" | "remove"; id: string };
export const USAGE = "Usage: /subagents [id | doctor | cost | cleanup | clear | missions | schedules | resume <id> | stop <id> | steer <id> <text> | followUp <id> <text> | reply <id> <text> | merge <id> diff|apply|discard | mission|schedule pause|resume|remove <id>]";
export function parseCommand(args: string): HumanCommand {
  const trimmed = args.trim();
  if (!trimmed || trimmed === "fleet") return { action: "list" };
  const words = trimmed.split(/\s+/), head = words[0]!;
  if ((head === "doctor" || head === "cost" || head === "cleanup" || head === "clear" || head === "missions" || head === "schedules") && words.length === 1) return { action: head };
  if (head === "mission" || head === "schedule") {
    const op = words[1];
    if (words.length !== 3 || (op !== "pause" && op !== "resume" && op !== "remove")) throw new Error(`Usage: /subagents ${head} pause|resume|remove <id>`);
    return { action: head, op, id: words[2]! };
  }
  if (head === "merge") {
    const op = words[2];
    if (words.length !== 3 || (op !== "diff" && op !== "apply" && op !== "discard")) throw new Error("Usage: /subagents merge <id> diff|apply|discard");
    return { action: "merge", id: words[1]!, op };
  }
  if (head === "stop") {
    if (words.length !== 2) throw new Error("Usage: /subagents stop <id>");
    return { action: "stop", id: words[1]! };
  }
  if (head === "resume") {
    if (words.length !== 2) throw new Error("Usage: /subagents resume <id>");
    return { action: "resume", id: words[1]! };
  }
  if (head === "steer" || head === "reply" || head === "followUp") {
    const rest = trimmed.slice(head.length).trimStart(), split = rest.search(/\s/);
    if (split < 1 || !rest.slice(split).trim()) throw new Error(`Usage: /subagents ${head} <id> <text>`);
    return { action: head, id: rest.slice(0, split), message: rest.slice(split).trim() };
  }
  if (words.length === 1 && /^[a-f0-9-]{8,36}$/i.test(head)) return { action: "attach", id: head };
  throw new Error(USAGE);
}
export function resolveRun(runs: RunRecord[], ref: string): RunRecord {
  const exact = runs.find(run => run.id === ref);
  if (exact) return exact;
  const matches = runs.filter(run => run.id.startsWith(ref));
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) throw new Error("Ambiguous run prefix; use more of the id");
  throw new Error("Unknown run ID for this agent runtime");
}
export interface InspectActions {
  status(id: string): RunRecord;
  preview(id: string): string[];
  steer(id: string, message: string): Promise<string>;
  followUp?(id: string, message: string): Promise<string>;
  reply(id: string, requestId: string, message: string): Promise<void>;
  resume(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  subscribe(listener: () => void): () => void;
  live(): RunRecord[];
  /** Messages this run sent or received, and its batch board, as display lines. */
  mail?(id: string): string[];
  /** A settled side question (/btw) takes a follow-up question from the viewer: the thread continues. */
  continue?(id: string, message: string): Promise<void>;
}

/** Keybinding lookup as Pi's keybindings manager offers it (absent or partial on older hosts). */
export interface ViewKeys { matches?(data: string, id: string): boolean; getKeys?(id: string): string[] }
export interface ViewOptions { kit?: ChatKit; keys?: ViewKeys }
/** Every row of the terminal: the observer in Pi's fullscreen mode. */
export const fullscreenOverlay = { anchor: "top-left" as const, width: "100%" as const, maxHeight: "100%" as const, margin: 0 };

/**
 * Threads open as this package's own opaque overlay: the main column in Pi's regular mode, the whole
 * terminal in fullscreen mode. Pi's chat components draw the conversation where the host exports them.
 */
export async function attach(ctx: ExtensionContext, id: string, actions: InspectActions, state = new HumanState(), onView?: (close: () => void) => void): Promise<void> {
  const record = actions.status(id);
  let fullscreen = false;
  await ctx.ui.custom((tui, theme, keys, done) => {
    fullscreen = (tui as { mode?: string }).mode === "fullscreen";
    const kit = chatKit(record.cwd);
    const view = new InspectView(tui, theme, id, actions, done, state, undefined, { ...(kit ? { kit } : {}), keys: keys as ViewKeys });
    onView?.(() => view.dispose());
    // The overlay host owns focus acquisition and its original restore target.
    return view;
  }, {
    overlay: true, overlayOptions: () => fullscreen ? fullscreenOverlay : threadOverlay(),
  });
}

export class InspectView implements Component, Focusable {
  focused = true;
  /** Fullscreen viewport keys (PageUp/PageDown…) scroll this thread, not the transcript beneath. */
  readonly capturesViewportInput = true;
  private readonly input: Editor;
  private readonly unsubscribe: () => void;
  private readonly draft;
  private zone: "message" | "transcript" | "actions";
  private action = 0;
  private note = "Esc back · Tab focus · Enter send · Shift+Enter newline";
  private closed = false;
  private details = false;
  private confirmStop = false;
  private followUp = false;
  private confirmResume = false;
  private stopping = false;
  private resuming = false;
  private inflight = false;
  private messages: ConversationMessage[] = [];
  private preview: string[] = [];
  private before?: number;
  private omitted = false;
  private history = false;
  private reading = false;
  private reread = false;
  private lastWidth = 80;
  private detailsScroll = 0;
  private bodyHeight = 1;
  private lastInputStart = 0;
  private inputCrop = 0;
  private contentRevision = 0;
  private bodyCache?: { key: string; width: number; lines: string[]; source?: readonly string[] };
  private lastActionsRow = 0;
  private buttonHits: Array<{ index: number; x0: number; x1: number }> = [];
  private inputOrigin = 0;
  private readonly tick: ReturnType<typeof setInterval>;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly id: string;
  private readonly actions: InspectActions;
  private readonly done: (value?: void) => void;
  private readonly state: HumanState;
  private readonly markdownTheme = getMarkdownTheme();
  private readonly markdownCache = new Map<string, readonly string[]>();
  /** Pi's own chat components, when the host exports them. */
  private readonly chat?: ChatLog;
  private readonly keys?: ViewKeys;
  /** Messages shown when the reader scrolled away from the bottom. */
  private leftAt = 0;
  private dividerRow = -1;
  /** Where Pi's chat lines sit, for routing clicks to them: body rows on screen, and the chat span within the body. */
  private hitBody = { top: 0, from: 0, width: 0 };
  private chatSpan?: { prefix: number; count: number };
  private lastContent?: { width: number; length: number };
  constructor(tui: TUI, theme: Theme, id: string,
    actions: InspectActions, done: (value?: void) => void, state = new HumanState(), notice?: string, options: ViewOptions = {}) {
    this.tui = tui; this.theme = theme; this.id = id; this.keys = options.keys;
    this.actions = actions; this.done = done; this.state = state;
    if (notice) this.note = notice;
    const record = actions.status(id);
    if (options.kit) { this.chat = new ChatLog(options.kit, tui, record.cwd); this.chat.onChange = () => { if (!this.closed) tui.requestRender(); }; }
    this.state.open = id;
    this.draft = state.draft(record);
    this.history = this.draft.pageEnd !== undefined;
    this.before = this.draft.pageEnd;
    // A settled side question (/btw) still takes a follow-up, so its input keeps focus.
    this.zone = isLive(record.state) || (record.side && actions.continue) ? "message" : "transcript";
    const accent = (text: string) => theme.fg("accent", text), dim = (text: string) => theme.fg("dim", text);
    this.input = new Editor(tui, { borderColor: dim, selectList: { selectedPrefix: accent, selectedText: accent, description: dim, scrollInfo: dim, noMatch: dim } }, { paddingX: 0 });
    this.input.setText(this.draft.text);
    this.input.onChange = () => {
      const next = this.input.getExpandedText();
      if (!this.draft.text || !next) this.draft.questionId = this.safeStatus()?.question?.id;
      this.draft.text = next;
      tui.requestRender();
    };
    this.unsubscribe = actions.subscribe(() => this.refresh());
    this.tick = setInterval(() => {
      if (this.closed) return;
      const live = this.safeStatus();
      if (live && isLive(live.state) && !live.endedAt) this.tui.requestRender();
    }, 1000);
    this.tick.unref?.();
    this.refresh();
  }
  dispose(): void {
    if (this.closed) return;
    this.closed = true; clearInterval(this.tick); this.unsubscribe(); this.chat?.dispose();
    this.state.open = undefined;
    this.done();
  }
  private get buttons(): string[] {
    const record = this.safeStatus();
    return record?.state === "failed" && record.resume?.eligible
      ? ["Back", "Details", "Tools", "Older", "Latest", "Stop", "Resume"]
      : record && !isLive(record.state)
        // Settled: nothing to stop, and anything sent continues the thread.
        ? ["Back", "Details", "Tools", "Older", "Latest"]
        : ["Back", "Details", "Tools", "Older", "Latest", "Stop", ...(this.actions.followUp ? [this.followUp ? "Send: follow-up" : "Send: steer"] : [])];
  }
  invalidate(): void { this.input.invalidate(); this.markdownCache.clear(); this.bodyCache = undefined; this.chat?.invalidate(); }
  private matches(data: string, id: string, fallback: Parameters<typeof matchesKey>[1]): boolean {
    try { if (typeof this.keys?.matches === "function" && this.keys.getKeys?.(id)?.length) return this.keys.matches(data, id); }
    catch { /* Older hosts: the default key. */ }
    return matchesKey(data, fallback);
  }
  private expandKey(): string {
    try { return this.keys?.getKeys?.("app.tools.expand")?.[0] ?? "ctrl+o"; } catch { return "ctrl+o"; }
  }
  handleInput(data: string): void {
    if (this.closed) return;
    if (this.confirmStop) {
      if (matchesKey(data, "escape")) { this.confirmStop = false; this.note = "Stop cancelled"; }
      else if (matchesKey(data, "enter")) { this.confirmStop = false; void this.halt(); }
      this.tui.requestRender(); return;
    }
    if (this.confirmResume) {
      if (matchesKey(data, "escape")) { this.confirmResume = false; this.note = "Resume cancelled"; }
      else if (matchesKey(data, "enter")) { this.confirmResume = false; void this.resumeRun(); }
      this.tui.requestRender(); return;
    }
    if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) { this.dispose(); return; }
    if (this.chat && this.matches(data, "app.tools.expand", "ctrl+o")) { this.activate(2); return; }
    if (matchesKey(data, "ctrl+end") || (this.zone === "transcript" && matchesKey(data, "end"))) { this.latest(); return; }
    if (matchesKey(data, "tab") || matchesKey(data, "shift+tab")) {
      const zones = ["message", "transcript", "actions"] as const;
      const next = zones.indexOf(this.zone) + (matchesKey(data, "shift+tab") ? -1 : 1);
      this.zone = zones[(next + zones.length) % zones.length]!;
      this.tui.requestRender(); return;
    }
    if (matchesKey(data, "pageUp") || matchesKey(data, "pageDown")) {
      this.scroll(matchesKey(data, "pageUp") ? this.bodyHeight : -this.bodyHeight); return;
    }
    if (this.zone === "actions") {
      if (matchesKey(data, "left") || matchesKey(data, "right")) this.action = Math.max(0, Math.min(this.buttons.length - 1, this.action + (matchesKey(data, "right") ? 1 : -1)));
      else if (matchesKey(data, "enter") || matchesKey(data, "space")) this.activate(this.action);
      this.tui.requestRender(); return;
    }
    if (this.zone === "transcript") {
      if (matchesKey(data, "up") || matchesKey(data, "down")) this.scroll(matchesKey(data, "up") ? 1 : -1);
      return;
    }
    if (matchesKey(data, "enter")) { void this.send(this.input.getExpandedText()); return; }
    this.input.focused = this.focused;
    this.input.handleInput(data); // Space/arrows and Ctrl-X are ordinary editing, never switching/Stop.
    this.tui.requestRender();
  }
  render(width: number): string[] {
    this.lastWidth = Math.max(1, width);
    const inner = this.lastWidth, height = Math.max(1, this.tui.terminal.rows), record = this.safeStatus();
    if (!this.closed && this.focused && record && this.isPresented()) this.state.markRead(record);
    const activity = record?.currentTool ? ` · ${plain(record.currentTool)}` : "";
    const header = [this.theme.fg("accent", truncateToWidth(`Agent › ${record ? this.state.title(record) : "Unavailable worker"}`, inner)),
      this.theme.fg("dim", truncateToWidth(record ? `${stateLabel(record)} · ${plain(record.model.split("/").slice(1).join("/"))}${activity} · ${record.thinking} · ${formatContext(record)} · ${formatElapsed(record.elapsedMs)}` : "Run unavailable", inner)),
      ...(record?.usage ? [this.theme.fg("dim", truncateToWidth(formatUsage(record.usage, record.usagePartial), inner))] : [])];
    this.input.focused = this.focused && this.zone === "message" && !this.details;
    const editor = this.fitEditor(inner, Math.max(1, Math.min(5, height - 5)));
    const footer = [this.theme.fg("dim", truncateToWidth(this.note, inner)),
      this.theme.fg("accent", truncateToWidth(this.buttons.map((label, i) => `${this.zone === "actions" && this.action === i ? CURSOR_MARKER + "›" : ""}[${label}]`).join(" "), inner)),
      ...(this.details ? [] : [this.theme.fg("dim", truncateToWidth(record?.question ? "Reply to this question" : record && !isLive(record.state) ? record.side && this.actions.continue ? "Ask a follow-up (continues this side thread)" : "Settled · sending disabled · draft retained" : this.followUp ? "Follow-up (queued after its current work)" : "Message the sub-agent (steer)", inner)), ...editor])];
    const rich = Boolean(this.chat) && !this.details;
    // Pi's chat lines leave one column for the scrollbar.
    const bodyWidth = rich ? Math.max(1, inner - 1) : inner;
    const content = this.body(bodyWidth, record);
    const keptFooter = footer.slice(-Math.max(1, height - 1));
    const keptHeader = header.slice(0, Math.max(0, height - keptFooter.length - 1));
    this.bodyHeight = Math.max(0, height - keptHeader.length - keptFooter.length);
    const offset = this.details ? this.detailsScroll : this.draft.scroll;
    const maxOffset = Math.max(0, content.length - this.bodyHeight), clamped = Math.min(offset, maxOffset);
    const from = Math.max(0, content.length - this.bodyHeight - clamped);
    const body = content.slice(from, from + this.bodyHeight);
    while (body.length < this.bodyHeight) body.push("");
    if (this.zone === "transcript" && this.focused && body.length) body[0] = CURSOR_MARKER + body[0];
    this.dividerRow = -1;
    this.hitBody = { top: keptHeader.length, from, width: bodyWidth };
    if (rich && body.length) this.observerChrome(body, bodyWidth, content.length, from, clamped, keptHeader.length);
    const chrome = this.details ? footer.length : footer.length - editor.length;
    const footerFrom = footer.length - keptFooter.length;
    const buttonsVisible = 1 >= footerFrom && 1 < footerFrom + keptFooter.length;
    this.lastActionsRow = buttonsVisible ? height - keptFooter.length + (1 - footerFrom) : -1;
    this.buttonHits = [];
    if (buttonsVisible) {
      let column = 0;
      for (let i = 0; i < this.buttons.length; i++) {
        const token = `${this.zone === "actions" && this.action === i ? "›" : ""}[${this.buttons[i]}]`;
        const span = visibleWidth(token) + (i < this.buttons.length - 1 ? 1 : 0);
        if (column >= inner) break;
        this.buttonHits.push({ index: i, x0: column, x1: Math.min(inner, column + span) });
        column += span;
      }
    }
    this.inputOrigin = this.details ? 0 : Math.max(0, footerFrom - chrome);
    this.lastInputStart = height - (this.details ? 0 : Math.max(0, keptFooter.length - Math.max(0, chrome - footerFrom)));
    // Every viewport row is painted: no parent transcript can show through.
    return [...keptHeader, ...body, ...keptFooter].slice(-height).map(line => truncateToWidth(line, inner));
  }
  /** Scrollbar column and, while scrolled away, the jump-to-latest divider on the last body row. */
  private observerChrome(body: string[], width: number, total: number, from: number, offset: number, top: number): void {
    if (offset > 0) {
      const fresh = Math.max(0, this.messageCount() - this.leftAt);
      const label = `[ ↓ ${fresh ? `${fresh} new message${fresh === 1 ? "" : "s"}` : "Latest"} · Ctrl+End ]`;
      const pad = Math.max(0, Math.floor((width - visibleWidth(label)) / 2));
      body[body.length - 1] = this.theme.fg("accent", truncateToWidth(" ".repeat(pad) + label, width));
      this.dividerRow = top + body.length - 1;
    }
    const height = body.length;
    const thumb = total > height ? Math.max(1, Math.round(height * height / total)) : 0;
    const at = thumb ? Math.round(from / (total - height) * (height - thumb)) : 0;
    for (let i = 0; i < height; i++) {
      const line = truncateToWidth(body[i]!, width);
      const bar = !thumb ? " " : i >= at && i < at + thumb ? this.theme.fg("accent", "┃") : this.theme.fg("dim", "│");
      body[i] = line + " ".repeat(Math.max(0, width - visibleWidth(line))) + bar;
    }
  }
  private messageCount(): number { return this.chat ? this.chat.count() : this.messages.length; }
  /** Back to the newest message: follow resumes. */
  private latest(): void {
    if (this.history && !this.details) { this.activate(4); return; }
    if (this.details) this.detailsScroll = 0; else this.draft.scroll = 0;
    this.tui.requestRender();
  }
  handleMouse(event: TuiMouseEvent) {
    if (event.type === "wheel") { this.scroll(-(event.wheelDelta ?? 0)); return { handled: true, focus: true }; }
    // Every pointer event is this overlay's: nothing reaches the view underneath.
    if (event.type !== "click" || event.button !== "left") return { handled: true, render: false };
    if (event.y === this.dividerRow) { this.zone = "transcript"; this.latest(); return { handled: true, focus: true }; }
    if (event.y >= this.lastInputStart && !this.details) {
      this.zone = "message"; this.input.handleMouse({ ...event, y: event.y - this.lastInputStart + this.inputCrop + this.inputOrigin });
    } else if (event.y === this.lastActionsRow) {
      const hit = this.buttonHits.find(item => event.x >= item.x0 && event.x < item.x1);
      if (hit) { this.zone = "actions"; this.action = hit.index; this.activate(hit.index); }
    } else {
      this.zone = "transcript";
      // a click on a Pi block toggles it as in the main chat (tool output, thinking, summaries)
      const { top, from, width } = this.hitBody, span = this.chatSpan;
      if (this.chat && !this.details && span && event.y >= top && event.y < top + this.bodyHeight && event.x < width) {
        const line = from + (event.y - top) - span.prefix;
        if (line >= 0 && line < span.count) this.chat.click(line, { ...event, width });
      }
    }
    this.tui.requestRender(); return { handled: true, focus: true };
  }
  private body(width: number, record?: RunRecord): string[] {
    const key = `${this.contentRevision}:${this.details}:${this.draft.expanded}:${this.history}:${record?.question?.id}:${record?.error}`;
    if (this.chat && !this.details) return this.chatBody(width, key, record);
    if (!this.details && this.bodyCache?.key === key && this.bodyCache.width === width) return this.bodyCache.lines;
    if (this.details && record) return wrapTextWithAnsi(conversationText([
      `Run ID: ${record.id}`, `Native session ID: ${record.sessionId ?? "starting"}`, `Shared process PID: ${record.pid ?? "unknown"}`,
      `Workspace: ${record.cwd}`, `Model: ${record.model} · ${record.thinking}`, `Context estimate: ${formatContext(record)}`,
      `Usage: ${formatUsage(record.usage, record.usagePartial)}`, `Accounting (includes cache tokens): ${JSON.stringify(record.usage ?? "unknown")}`, `Metadata: ${record.metadataPath}`, `Transcript: ${record.sessionPath ?? "not ready"}`,
      `Report: ${record.reportPath ?? "not saved"}`, `Delivery warning: ${record.notificationError ?? "none"}`,
      `Resume: ${record.resume ? `${record.resume.eligible ? "eligible" : "not eligible"} · ${record.resume.attempts} of ${record.resume.maxAttempts} resumes used` : "not resumable"}`,
      ...(record.worktree ? [`Worktree: ${record.worktree.path} · ${record.worktree.branch}${record.worktree.merged ? ` · ${record.worktree.merged}` : ""}`] : []),
      ...(record.watchdog ? [`Run guard: ${record.watchdog}`] : []),
      ...(record.attestation ? [`Attestation: ${attestedMark(record.attestation)}${record.attestation.path ? ` · ${record.attestation.path}` : ""}${record.attestation.error ? ` · ${record.attestation.error}` : ""}`] : []),
      ...(this.actions.mail?.(record.id) ?? []),
    ].join("\n")), width);
    const lines: string[] = [];
    if (this.history) lines.push(this.theme.fg("dim", "Earlier conversation page · Latest returns to live messages"));
    if (this.omitted) lines.push(this.theme.fg("dim", "Earlier/oversized/incomplete content omitted · Older loads a bounded page · Details has the original"));
    if (this.messages.length) for (const message of this.messages) {
      lines.push(this.theme.fg("accent", message.label));
      if (message.tool) {
        const text = wrapTextWithAnsi(message.text, width);
        lines.push(...(!this.draft.expanded ? [...text.slice(0, 3), ...(text.length > 3 ? [this.theme.fg("dim", "… Tools expands output")] : [])] : text), "");
      } else lines.push(...this.markdownLines(message, width), "");
    }
    else if (this.history) lines.push("No finalized messages in this page · Details has the original");
    else lines.push(...this.preview.flatMap(line => wrapTextWithAnsi(conversationText(line), width)));
    if (record?.error) lines.push(...wrapTextWithAnsi(conversationText(record.error), width), "");
    if (record?.question) lines.push(this.theme.fg("warning", "Question"), ...wrapTextWithAnsi(conversationText(record.question.message, 8192), width), "");
    const body = lines.length ? lines : ["Waiting for finalized conversation messages…"];
    this.bodyCache = { key, width, lines: body };
    return body;
  }
  /** Pi's chat components; the flattened lines are rebuilt only when a block or the page changed. */
  private chatBody(width: number, key: string, record?: RunRecord): string[] {
    const chat = this.chat!;
    chat.setExpanded(this.draft.expanded);
    const drawn = chat.render(width);
    this.chatSpan = drawn.length ? { prefix: (this.history ? 1 : 0) + (this.omitted ? 1 : 0), count: drawn.length } : undefined;
    if (this.bodyCache?.key === key && this.bodyCache.width === width && this.bodyCache.source === drawn) return this.bodyCache.lines;
    const lines: string[] = [];
    if (this.history) lines.push(this.theme.fg("dim", "Earlier conversation page · Latest returns to live messages"));
    if (this.omitted) lines.push(this.theme.fg("dim", "Earlier/oversized/incomplete content omitted · Older loads a bounded page · Details has the original"));
    if (drawn.length) lines.push(...drawn);
    else if (this.history) lines.push("No finalized messages in this page · Details has the original");
    else lines.push(...this.preview.flatMap(line => wrapTextWithAnsi(conversationText(line), width)));
    if (record?.error) lines.push("", ...wrapTextWithAnsi(conversationText(record.error), width));
    if (record?.question) lines.push("", this.theme.fg("warning", "Question"), ...wrapTextWithAnsi(conversationText(record.question.message, 8192), width));
    const body = lines.length ? lines : ["Waiting for finalized conversation messages…"];
    // Scrolled away: growth below keeps the reader's place. At the bottom the view follows.
    if (this.draft.scroll > 0 && !this.history && this.lastContent?.width === width) this.draft.scroll += Math.max(0, body.length - this.lastContent.length);
    this.lastContent = { width, length: body.length };
    this.bodyCache = { key, width, lines: body, source: drawn };
    return body;
  }
  /** Native Pi markdown for finalized conversation text; plain fallback never breaks the thread. */
  private markdownLines(message: ConversationMessage, width: number): readonly string[] {
    const key = `${message.offset}:${width}`;
    const cached = this.markdownCache.get(key);
    if (cached) return cached;
    let lines: readonly string[];
    try { lines = new Markdown(message.text, 0, 0, this.markdownTheme).render(width); }
    catch { lines = wrapTextWithAnsi(message.text, width); }
    this.markdownCache.set(key, lines);
    if (this.markdownCache.size > 256) this.markdownCache.delete(this.markdownCache.keys().next().value!);
    return lines;
  }
  private fitEditor(width: number, limit: number): string[] {
    const lines = this.input.render(width);
    this.inputCrop = 0;
    if (lines.length <= limit) return lines;
    const cursor = lines.findIndex(line => line.includes(CURSOR_MARKER));
    const from = Math.max(0, Math.min(lines.length - limit, cursor < 0 ? lines.length - limit : cursor - limit + 1));
    this.inputCrop = from;
    return lines.slice(from, from + limit);
  }
  private isPresented(): boolean {
    const current = (this.tui as TUI & { getFocusedComponent?(): Component | null }).getFocusedComponent?.();
    return current === undefined || current === this;
  }
  private refresh(): void {
    if (this.closed) return;
    const record = this.safeStatus();
    try { this.preview = this.actions.preview(this.id); } catch { this.preview = []; }
    this.contentRevision++;
    if (!this.draft.text) this.draft.questionId = record?.question?.id;
    if (this.chat && !this.history) this.chat.follow(record && isLive(record.state) ? liveSession(record.sessionPath) : undefined);
    if (record?.sessionPath && (!this.history || !this.messages.length)) {
      if (this.reading) { if (!this.history) this.reread = true; }
      else void this.read(record.sessionPath, this.history);
    }
    this.tui.requestRender();
  }
  private async read(path: string, older = false): Promise<void> {
    if (this.reading || this.closed) return;
    this.reading = true;
    try {
      const page = await readConversation(path, older ? this.before : undefined);
      if (this.closed || this.history !== older) return;
      const previousHeight = this.body(this.lastWidth, this.safeStatus()).length;
      const hadMessages = this.messages.length > 0;
      this.messages = page.messages;
      this.before = page.before;
      this.omitted = page.omitted;
      this.chat?.sync(page.entries, !older);
      this.contentRevision++;
      if (!this.chat && this.draft.scroll > 0 && !older && hadMessages) this.draft.scroll += Math.max(0, this.body(this.lastWidth, this.safeStatus()).length - previousHeight);
      this.tui.requestRender();
    } catch (error) {
      // A run opened as it starts has no transcript yet; the next change reads it.
      if (!this.closed && (error as { code?: string })?.code !== "ENOENT") { this.note = plain(errorText(error)); this.tui.requestRender(); }
    }
    finally {
      this.reading = false;
      if (this.reread && !this.closed) { this.reread = false; void this.read(path, this.history); }
    }
  }
  private scroll(delta: number): void {
    const width = this.chat && !this.details ? Math.max(1, this.lastWidth - 1) : this.lastWidth;
    const max = Math.max(0, this.body(width, this.safeStatus()).length - this.bodyHeight);
    if (this.details) this.detailsScroll = Math.max(0, Math.min(max, this.detailsScroll + delta));
    else {
      if (this.draft.scroll === 0) this.leftAt = this.messageCount();
      this.draft.scroll = Math.max(0, Math.min(max, this.draft.scroll + delta));
    }
    this.tui.requestRender();
  }
  private activate(index: number): void {
    if (index === 0) this.dispose();
    else if (index === 1) { this.details = !this.details; this.detailsScroll = 0; }
    else if (index === 2) this.draft.expanded = !this.draft.expanded;
    else if (this.buttons[index] === "Resume") {
      const record = this.safeStatus();
      if (!record || record.state !== "failed" || !record.resume?.eligible) this.note = "Resume unavailable";
      else if (this.resuming) this.note = "Resume already requested";
      else { this.confirmResume = true; this.note = `Resume this worker (${record.resume.attempts} of ${record.resume.maxAttempts} resumes used)? Enter confirms · Esc cancels`; }
    }
    else if (this.buttons[index]?.startsWith("Send:")) { this.followUp = !this.followUp; this.note = this.followUp ? "Messages queue as follow-ups" : "Messages steer after the current turn"; }
    else if (index === 3) {
      const path = this.safeStatus()?.sessionPath;
      if (this.reading) this.note = "Loading conversation · try Older again when ready";
      else if (this.before !== undefined && path) {
        this.history = true; this.draft.pageEnd = this.before; this.draft.scroll = 0;
        void this.read(path, true);
      } else this.note = "No earlier page available";
    } else if (index === 4) {
      this.history = false; this.draft.pageEnd = undefined; this.draft.scroll = 0; this.before = undefined;
      const path = this.safeStatus()?.sessionPath;
      if (path) { if (this.reading) this.reread = true; else void this.read(path); }
    } else if (index === 5) {
      if (!this.safeStatus() || !isLive(this.safeStatus()!.state)) this.note = "Already settled";
      else { this.confirmStop = true; this.note = "Stop this worker? Enter confirms · Esc cancels"; }
    }
    this.tui.requestRender();
  }
  private safeStatus(): RunRecord | undefined { try { return this.actions.status(this.id); } catch { return undefined; } }
  private async send(value: string): Promise<void> {
    const message = value.trim();
    if (!message || this.closed) return;
    if (this.inflight) { this.note = "Sending previous message · draft kept"; this.tui.requestRender(); return; }
    const record = this.safeStatus();
    if (record?.side && !isLive(record.state) && this.actions.continue) {
      this.inflight = true;
      try {
        await this.actions.continue(this.id, message);
        if (this.draft.text === value) { this.draft.text = ""; if (!this.closed) this.input.setText(""); }
        this.note = "Asked · the answer streams in here";
      } catch (error) { this.note = `${plain(errorText(error))} · draft kept`; }
      finally { this.inflight = false; if (!this.closed) this.tui.requestRender(); }
      return;
    }
    if (!record || !isLive(record.state) || !["running", "waiting_for_agent"].includes(record.state)) {
      this.note = "Cannot send in this state · draft kept"; this.tui.requestRender(); return;
    }
    if (this.draft.questionId !== record.question?.id) {
      this.note = "Question changed or resolved · draft kept; clear it to target the current conversation";
      this.tui.requestRender(); return;
    }
    this.inflight = true;
    try {
      if (record.question) await this.actions.reply(this.id, record.question.id, message);
      else if (this.followUp && this.actions.followUp) await this.actions.followUp(this.id, message);
      else await this.actions.steer(this.id, message);
      if (this.draft.text === value) {
        this.draft.text = ""; this.draft.questionId = this.safeStatus()?.question?.id;
        if (!this.closed) this.input.setText("");
      }
      this.note = record.question ? "Reply delivered" : "Message queued · delivery is not compliance";
    } catch (error) { this.note = `${plain(errorText(error))} · draft kept`; }
    finally { this.inflight = false; if (!this.closed) this.tui.requestRender(); }
  }
  private async halt(): Promise<void> {
    if (this.closed || this.stopping) return;
    this.stopping = true;
    try { await this.actions.stop(this.id); this.note = "Stop requested"; }
    catch (error) { this.note = plain(errorText(error)); }
    finally { this.stopping = false; if (!this.closed) this.tui.requestRender(); }
  }
  private async resumeRun(): Promise<void> {
    if (this.closed || this.resuming) return;
    const record = this.safeStatus();
    if (!record || record.state !== "failed" || !record.resume?.eligible) { this.note = "Resume unavailable"; this.tui.requestRender(); return; }
    this.resuming = true;
    try { await this.actions.resume(this.id); this.note = "Resume requested"; }
    catch (error) { this.note = plain(errorText(error)); }
    finally { this.resuming = false; if (!this.closed) this.tui.requestRender(); }
  }
}
