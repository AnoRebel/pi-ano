/**
 * A sub-agent's conversation drawn with Pi's own chat components (user and assistant messages,
 * tool executions with their renderers, compaction summaries), as the main chat draws them.
 *
 * Idea from opensec-pi-subagents' observer; written for this package, no code taken.
 * Hosts without these exports (the Pi 1.7 API floor) get no kit, and the viewer keeps its text view.
 */
import * as Pi from "@earendil-works/pi-coding-agent";
import { wrapTextWithAnsi, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { conversationText, type ConversationEntry, type LiveSession } from "./conversation.ts";

type Ctor = new (...args: any[]) => Component & Record<string, any>;
type Message = Record<string, any>;

export interface ChatKit {
  Assistant: Ctor;
  Tool: Ctor;
  User: Ctor;
  Compaction?: Ctor;
  markdownTheme: unknown;
  hideThinking: boolean;
  hiddenThinkingLabel?: string;
  outputPad: number;
  /** Renderers for Pi's built-in tools when no live session lends its definitions. */
  builtIn(name: string, cwd: string): unknown;
}

const BUILT_IN: Record<string, string> = {
  read: "createReadToolDefinition", bash: "createBashToolDefinition", edit: "createEditToolDefinition",
  write: "createWriteToolDefinition", grep: "createGrepToolDefinition", find: "createFindToolDefinition", ls: "createLsToolDefinition",
};

/** Pi's chat components when this host exports them; undefined keeps the text viewer. */
export function chatKit(cwd: string, exports: Record<string, unknown> = Pi as unknown as Record<string, unknown>): ChatKit | undefined {
  const fn = (name: string) => typeof exports[name] === "function" ? exports[name] as Ctor : undefined;
  const Assistant = fn("AssistantMessageComponent"), Tool = fn("ToolExecutionComponent"), User = fn("UserMessageComponent");
  if (!Assistant || !Tool || !User) return undefined;
  let markdownTheme: unknown;
  try { markdownTheme = (exports.getMarkdownTheme as () => unknown)(); } catch { return undefined; }
  let hideThinking = false, outputPad = 1, hiddenThinkingLabel: string | undefined;
  try {
    // Read-only: Pi's own settings decide thinking visibility and padding, as in the main chat.
    const Settings = exports.SettingsManager as { create(cwd: string, agentDir: string): Record<string, (() => unknown) | undefined> } | undefined;
    const agentDir = (exports.getAgentDir as (() => string) | undefined)?.();
    const settings = Settings && agentDir ? Settings.create(cwd, agentDir) : undefined;
    hideThinking = settings?.getHideThinkingBlock?.() === true;
    const pad = settings?.getOutputPad?.();
    if (typeof pad === "number") outputPad = pad;
    const label = settings?.getHiddenThinkingLabel?.();
    if (typeof label === "string") hiddenThinkingLabel = label;
  } catch { /* Defaults match Pi's. */ }
  const defs = new Map<string, unknown>();
  return {
    Assistant, Tool, User, Compaction: fn("CompactionSummaryMessageComponent"), markdownTheme, hideThinking, hiddenThinkingLabel, outputPad,
    builtIn(name, dir) {
      const key = `${dir}\0${name}`;
      if (!defs.has(key)) {
        const make = BUILT_IN[name] ? exports[BUILT_IN[name]!] : undefined;
        try { defs.set(key, typeof make === "function" ? (make as (cwd: string) => unknown)(dir) : undefined); } catch { defs.set(key, undefined); }
      }
      return defs.get(key);
    },
  };
}

// CSI, OSC (BEL or ST), DCS/SOS/PM/APC strings and two-byte escapes; then any remaining controls.
const ESCAPES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[PX^_][^\u001b]*(?:\u001b\\)?|[ -/]*[0-~])/g;
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g;
/** Agent output with terminal escape and control sequences removed; newlines and tabs stay. */
export function clean(text: string): string {
  return text.replace(ESCAPES, "").replace(/\r\n?/g, "\n").replace(CONTROLS, "");
}
/** A sanitized deep copy of a message: every string goes through {@link clean}. */
export function sanitize<T>(value: T, depth = 0): T {
  if (typeof value === "string") return clean(value) as T;
  if (!value || typeof value !== "object" || depth > 12) return value;
  if (Array.isArray(value)) return value.map(item => sanitize(item, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = key === "data" && typeof item === "string" ? item : sanitize(item, depth + 1);
  return out as T;
}

interface Block {
  key: string;
  component: Component & Record<string, any>;
  kind: "user" | "assistant" | "tool" | "compaction" | "text";
  lines?: readonly string[];
  width: number;
  dirty: boolean;
  /** Re-rendered every frame: a running tool may animate or time itself. */
  running?: boolean;
  /** Final content applied (file or message_end); later copies are ignored. */
  final?: boolean;
  /** Tool result applied. */
  ended?: boolean;
  /** Coalesced streaming input, applied once at the next render. */
  pending?: { message?: Message; partial?: Message };
}

function userText(message: Message): string {
  const content = message.content;
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.filter(part => part?.type === "text" && typeof part.text === "string").map(part => part.text).join("\n") : "";
}

/** Plain-text stand-in for a block Pi cannot draw here. */
class TextBlock implements Component {
  private cache?: { width: number; lines: string[] };
  constructor(private readonly text: string) {}
  invalidate(): void { this.cache = undefined; }
  render(width: number): readonly string[] {
    if (this.cache?.width !== width) this.cache = { width, lines: wrapTextWithAnsi(conversationText(this.text), Math.max(1, width)) };
    return this.cache.lines;
  }
}

/**
 * Keyed Pi components for one conversation page plus the live tail of an in-process session.
 * Rendered lines are cached per block and the flattened view is rebuilt only when a block changed,
 * so scrolling never re-renders; streaming deltas are coalesced to one update per frame.
 */
export class ChatLog {
  private blocks: Block[] = [];
  private readonly byKey = new Map<string, Block>();
  /** Keys created by live events that the transcript page does not hold yet, in arrival order. */
  private liveKeys: string[] = [];
  private fileKeys: string[] = [];
  private flat?: { width: number; lines: string[] };
  private expanded = false;
  private unsubscribe?: () => void;
  private readonly ui: TUI;
  private readonly kit: ChatKit;
  private readonly cwd: string;
  private session?: LiveSession;
  /** Called on a live change; the view requests a frame. */
  onChange?: () => void;

  constructor(kit: ChatKit, tui: TUI, cwd: string) {
    this.kit = kit; this.cwd = cwd;
    // Components that finish work asynchronously (diff previews, images) ask for a frame: that block is stale.
    this.ui = new Proxy(tui, {
      get: (target, prop) => {
        if (prop === "requestRender") return (force?: boolean) => { this.staleAll(); target.requestRender(force); };
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  /** Follow an in-process session's streaming messages and running tools; undefined stops. */
  follow(session: LiveSession | undefined): void {
    if (session === this.session) return;
    this.unsubscribe?.(); this.unsubscribe = undefined; this.session = session;
    if (!session) { this.liveKeys = []; this.order(); return; }
    try {
      this.unsubscribe = session.subscribe(event => {
        try { if (this.event(event)) this.onChange?.(); } catch { /* A viewer never breaks the session. */ }
      });
    } catch { this.session = undefined; }
  }
  dispose(): void { this.follow(undefined); }

  /** Messages and summaries shown (tool rows excluded), for the "new messages" count. */
  count(): number { return this.blocks.reduce((n, block) => n + (block.kind === "tool" ? 0 : 1), 0); }
  isExpanded(): boolean { return this.expanded; }
  setExpanded(expanded: boolean): void {
    if (expanded === this.expanded) return;
    this.expanded = expanded;
    for (const block of this.blocks) {
      if (typeof block.component.setExpanded === "function") { try { block.component.setExpanded(expanded); } catch { /* Fallback keeps last lines. */ } block.dirty = true; }
    }
  }
  invalidate(): void {
    for (const block of this.blocks) { try { block.component.invalidate(); } catch { /* As above. */ } block.dirty = true; }
    this.flat = undefined;
  }

  /** Replace the transcript page; components are reused by key, so unchanged messages keep their lines. */
  sync(entries: readonly ConversationEntry[], live = true): void {
    const keys: string[] = [];
    for (const { offset, message } of entries) {
      const role = message.role;
      if (role === "user") {
        const text = userText(message);
        if (text.trim()) keys.push(this.ensure(`u:${offset}`, "user", () => new this.kit.User(clean(text), this.kit.markdownTheme, this.kit.outputPad), text).key);
      } else if (role === "assistant") {
        const key = `a:${message.timestamp ?? offset}`;
        const block = this.ensure(key, "assistant", () => this.assistant(undefined, false), assistantSummary(message));
        if (!block.final) this.finishAssistant(block, message);
        keys.push(key);
        for (const part of Array.isArray(message.content) ? message.content : []) {
          if (part?.type !== "toolCall" || typeof part.id !== "string") continue;
          const tool = this.tool(part.id, String(part.name ?? "tool"), part.arguments);
          if (!tool.final) { tool.final = true; if (message.stopReason === "aborted" || message.stopReason === "error") this.fail(tool, message); }
          keys.push(tool.key);
        }
      } else if (role === "toolResult" && typeof message.toolCallId === "string") {
        const tool = this.byKey.get(`t:${message.toolCallId}`);
        if (tool && !tool.ended) this.result(tool, sanitize(message) as Message, false);
      } else if (role === "compactionSummary") {
        const Compaction = this.kit.Compaction;
        keys.push(this.ensure(`c:${offset}`, "compaction", () => {
          if (!Compaction) throw new Error("no compaction component");
          const component = new Compaction(sanitize(message), this.kit.markdownTheme, this.kit.outputPad);
          component.setExpanded?.(this.expanded);
          return component;
        }, `Compacted context\n${String(message.summary ?? "")}`).key);
      }
    }
    this.fileKeys = keys;
    if (!live) this.follow(undefined);
    this.order();
  }

  /** The conversation as terminal lines at this width; the same array until something changes. */
  render(width: number): readonly string[] {
    let changed = !this.flat || this.flat.width !== width;
    // Pending deltas first: they may add tool rows, which reorders the blocks.
    for (const block of [...this.blocks]) if (block.pending) this.applyPending(block);
    for (const block of this.blocks) {
      if (!block.dirty && !block.running && block.width === width && block.lines) continue;
      let lines: readonly string[];
      try { lines = block.component.render(width); }
      catch { lines = new TextBlock(`[${block.kind} could not be drawn]`).render(width); }
      if (lines !== block.lines) changed = true;
      block.lines = lines; block.width = width; block.dirty = false;
    }
    if (!changed) return this.flat!.lines;
    const out: string[] = [];
    for (const block of this.blocks) {
      if ((block.kind === "user" || block.kind === "compaction") && out.length) out.push("");
      for (const line of block.lines ?? []) out.push(line);
    }
    this.flat = { width, lines: out };
    return out;
  }

  /**
   * A click on line `line` of the last render goes to the block drawn there, as Pi's chat does:
   * tool output, thinking, compaction and summaries toggle. True when a block handled it.
   */
  click(line: number, event: TuiMouseEvent): boolean {
    let start = 0;
    for (const block of this.blocks) {
      // the same blank row render() puts before a user or compaction block
      if ((block.kind === "user" || block.kind === "compaction") && start) start++;
      const height = block.lines?.length ?? 0;
      if (line >= start && line < start + height) {
        let result: { handled?: boolean } | undefined;
        try { result = block.component.handleMouse?.({ ...event, y: line - start, height }); }
        catch { return false; }
        if (!result?.handled) return false;
        block.dirty = true; this.flat = undefined;
        return true;
      }
      start += height;
    }
    return false;
  }

  private order(): void {
    const inFile = new Set(this.fileKeys);
    this.liveKeys = this.liveKeys.filter(key => !inFile.has(key) && this.byKey.has(key));
    const keys = [...this.fileKeys, ...this.liveKeys];
    const keep = new Set(keys);
    for (const key of [...this.byKey.keys()]) if (!keep.has(key)) this.byKey.delete(key);
    this.blocks = keys.map(key => this.byKey.get(key)!).filter(Boolean);
    this.flat = undefined;
  }
  private staleAll(): void { for (const block of this.blocks) if (!block.final || block.kind === "tool") block.dirty = true; }

  private ensure(key: string, kind: Block["kind"], make: () => Component, fallback: string): Block {
    let block = this.byKey.get(key);
    if (block) return block;
    let component: Component;
    try { component = make(); } catch { component = new TextBlock(fallback); kind = "text"; }
    block = { key, kind, component: component as Block["component"], width: 0, dirty: true };
    this.byKey.set(key, block);
    return block;
  }
  private assistant(message: Message | undefined, streaming: boolean): Component {
    const k = this.kit;
    const component = new k.Assistant(undefined, k.hideThinking, k.markdownTheme, k.hiddenThinkingLabel, k.outputPad);
    if (message) component.updateContent(sanitize(message), streaming);
    return component;
  }
  private finishAssistant(block: Block, message: Message): void {
    block.final = true; block.pending = undefined; block.dirty = true;
    if (block.kind !== "assistant") return;
    try { block.component.updateContent(sanitize(message), false); } catch { /* Keeps the last good lines. */ }
  }
  private tool(id: string, name: string, args: unknown): Block {
    return this.ensure(`t:${id}`, "tool", () => {
      let definition: unknown;
      try { definition = this.session?.getToolDefinition?.(name); } catch { definition = undefined; }
      definition ??= this.kit.builtIn(name, this.cwd);
      const component = new this.kit.Tool(name, id, sanitize(args ?? {}), { outputPad: this.kit.outputPad, showImages: false }, definition, this.ui, this.cwd);
      component.setExpanded?.(this.expanded);
      return component;
    }, `Tool · ${name}\n${JSON.stringify(args ?? {})}`);
  }
  private result(block: Block, result: Message, partial: boolean): void {
    block.dirty = true;
    if (!partial) { block.ended = true; block.running = false; block.pending = undefined; }
    if (block.kind !== "tool") return;
    try { block.component.updateResult({ content: Array.isArray(result.content) ? result.content : [], details: result.details, isError: result.isError === true, ...(typeof result.durationMs === "number" ? { durationMs: result.durationMs } : {}) }, partial); }
    catch { /* Keeps the last good lines. */ }
  }
  private fail(block: Block, message: Message): void {
    if (block.ended) return;
    this.result(block, { content: [{ type: "text", text: message.stopReason === "aborted" ? "Operation aborted" : String(message.errorMessage || "Error") }], isError: true }, false);
  }

  /** One live session event; true when the view changed. */
  private event(event: { type: string; [key: string]: unknown }): boolean {
    const message = event.message as Message | undefined;
    switch (event.type) {
      case "message_start":
      case "message_update":
      case "message_end": {
        if (message?.role !== "assistant") return false;
        const key = `a:${message.timestamp}`;
        let block = this.byKey.get(key);
        if (!block) {
          block = this.ensure(key, "assistant", () => this.assistant(undefined, true), "");
          this.liveKeys.push(key); this.order();
        }
        if (block.final) return false;
        if (event.type === "message_end") {
          this.finishAssistant(block, message);
          this.toolCalls(message, true);
        } else { block.pending = { message }; block.dirty = true; }
        return true;
      }
      case "tool_execution_start": {
        if (event.parentToolCallId) return false;
        const block = this.tool(String(event.toolCallId), String(event.toolName), event.args);
        if (!this.liveKeys.includes(block.key) && !this.fileKeys.includes(block.key)) { this.liveKeys.push(block.key); this.order(); }
        block.running = true; block.dirty = true;
        try { block.component.markExecutionStarted?.(); } catch { /* As above. */ }
        return true;
      }
      case "tool_execution_update": {
        const block = this.byKey.get(`t:${event.toolCallId}`);
        if (!block || block.ended) return false;
        block.pending = { partial: event.partialResult as Message }; block.dirty = true;
        return true;
      }
      case "tool_execution_end": {
        const block = this.byKey.get(`t:${event.toolCallId}`);
        if (!block || block.ended) return false;
        this.result(block, sanitize({ ...(event.result as Message), isError: event.isError, durationMs: event.durationMs }), false);
        return true;
      }
      default: return false;
    }
  }
  /** Tool rows of a streaming or finished assistant message, in call order. */
  private toolCalls(message: Message, complete: boolean): void {
    let added = false;
    for (const part of Array.isArray(message.content) ? message.content : []) {
      if (part?.type !== "toolCall" || typeof part.id !== "string") continue;
      const existed = this.byKey.has(`t:${part.id}`);
      const block = this.tool(part.id, String(part.name ?? "tool"), part.arguments);
      if (!existed) { if (!this.fileKeys.includes(block.key)) { this.liveKeys.push(block.key); added = true; } }
      else if (!block.final) { try { block.component.updateArgs?.(sanitize(part.arguments ?? {})); } catch { /* As above. */ } block.dirty = true; }
      if (complete && !block.final) {
        if (message.stopReason === "aborted" || message.stopReason === "error") this.fail(block, message);
        else { try { block.component.setArgsComplete?.(); } catch { /* As above. */ } }
        block.final = true; block.dirty = true;
      }
    }
    if (added) this.order();
  }
  private applyPending(block: Block): void {
    const pending = block.pending!;
    block.pending = undefined;
    if (pending.message && block.kind === "assistant") {
      try { block.component.updateContent(sanitize(pending.message), true); } catch { /* As above. */ }
      this.toolCalls(pending.message, false);
    }
    if (pending.partial) this.result(block, sanitize(pending.partial), true);
  }
}

function assistantSummary(message: Message): string {
  const parts = Array.isArray(message.content) ? message.content : [];
  return parts.map((part: Message) => part?.type === "text" ? String(part.text ?? "") : "").filter(Boolean).join("\n");
}
