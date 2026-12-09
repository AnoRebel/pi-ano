// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Thinking fold: Pi folds thinking runs itself (Ctrl+T, or a click on a run); this names a folded run
 * "Thought" instead of Pi's "Thinking..." once it is in the transcript, and while a run streams the
 * working row reads "Thinking · 12s". Both go through public UI calls (`setHiddenThinkingLabel`,
 * `setWorkingMessage`) and change nothing sent to the model.
 *
 * Runs timed live in this session then read "Thought for 12s": one wrapper around Pi's
 * `AssistantMessageComponent.prototype.render` rewrites only the rows Pi drew as the styled "Thought"
 * label. Every private field is feature-detected and any error returns Pi's rows, so a host where the
 * hook can't take effect keeps "Thought". Restored sessions keep "Thought": durations are never guessed.
 */
import { stripVTControlCharacters } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";

export const HIDDEN_THINKING_LABEL = "Thought";
export const STREAMING_THINKING_LABEL = "Thinking…";

export function formatLiveThinking(elapsedMs: number): string {
  return elapsedMs >= 1000 ? `Thinking · ${Math.floor(elapsedMs / 1000)}s` : "Thinking";
}

export function formatThought(elapsedMs: number): string {
  return `Thought for ${Math.max(1, Math.floor(elapsedMs / 1000))}s`;
}

type ThinkingUi = {
  setHiddenThinkingLabel?: (label?: string) => void;
  setWorkingMessage?: (message?: string) => void;
  /** Pi's AssistantMessageComponent class as the host renders it, for the per-run "Thought for 12s" rows. */
  assistantComponent?: () => unknown;
  /** Pi's theme, to find the styled label in rendered rows. */
  theme?: () => unknown;
};

type ScheduleTick = (tick: () => void) => () => void;

function scheduleTick(tick: () => void): () => void {
  const timer = setInterval(tick, 1000);
  timer.unref?.();
  return () => clearInterval(timer);
}

type Block = { type?: unknown; thinking?: unknown };
type Run = { start: number; end: number; text: string; hidden: boolean };

/** Mirror Pi's grouping: consecutive thinking blocks with non-empty text form one run. */
function thinkingRuns(content: readonly Block[], hideAll: boolean, overrides?: Map<number, boolean>): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < content.length; i++) {
    if (content[i]?.type !== "thinking") continue;
    const start = i;
    const blocks: string[] = [];
    for (; i < content.length && content[i]?.type === "thinking"; i++) {
      const text = content[i]!.thinking;
      if (typeof text === "string" && text.trim()) blocks.push(text.trim());
    }
    i--;
    if (blocks.length) runs.push({ start, end: i, text: blocks.join("\n\n"), hidden: overrides?.get(runs.length) ?? hideAll });
  }
  return runs;
}

/** Text of the run holding `index`: the key a folded row is matched by. */
export function runTextAt(content: unknown, index: number | null): string {
  if (!Array.isArray(content) || index === null) return "";
  return thinkingRuns(content, false).find((run) => index >= run.start && index <= run.end)?.text ?? "";
}

/** Durations of runs observed live, keyed by run text; LRU-bounded. */
export class ThinkingDurations {
  private readonly values = new Map<string, number>();
  revision = 0;
  constructor(private readonly limit = 256) {}

  record(text: string, elapsedMs: number): void {
    if (!text || !Number.isFinite(elapsedMs) || elapsedMs < 0) return;
    this.values.delete(text);
    this.values.set(text, elapsedMs);
    this.revision++;
    if (this.values.size > this.limit) this.values.delete(this.values.keys().next().value!);
  }

  get(text: string): number | undefined {
    return this.values.get(text);
  }

  get size(): number {
    return this.values.size;
  }
}

/** The private fields of Pi's AssistantMessageComponent this reads; each is checked before use. */
type View = {
  lastMessage?: { content?: unknown };
  hideThinkingBlock?: unknown;
  isStreaming?: unknown;
  hiddenThinkingLabel?: unknown;
  thinkingVisibilityOverrides?: unknown;
};
type Render = (this: View, width: number) => readonly string[];
export type ThoughtRowsState = { durations: ThinkingDurations; live: () => boolean; styled: () => string | undefined };
type Hook = { original: Render; wrapper: Render; state?: ThoughtRowsState };
const HOOK = Symbol.for("pi-ano.ui.thought-for");
const rowCache = new WeakMap<object, { rows: readonly string[]; key: string; out: readonly string[] }>();

/** Labels for the folded runs Pi drew, or undefined when every one stays "Thought". */
function runLabels(view: View, state: ThoughtRowsState): string[] | undefined {
  const content = view.lastMessage?.content;
  const overrides = view.thinkingVisibilityOverrides;
  if (view.hiddenThinkingLabel !== HIDDEN_THINKING_LABEL || !Array.isArray(content)
    || (overrides !== undefined && !(overrides instanceof Map))) return undefined;
  const streaming = view.isStreaming === true && state.live();
  let changed = false;
  const labels = thinkingRuns(content, view.hideThinkingBlock === true, overrides).filter((run) => run.hidden).map((run) => {
    const elapsed = state.durations.get(run.text);
    const label = streaming && run.end === content.length - 1 ? STREAMING_THINKING_LABEL
      : elapsed === undefined ? HIDDEN_THINKING_LABEL : formatThought(elapsed);
    changed ||= label !== HIDDEN_THINKING_LABEL;
    return label;
  });
  return changed ? labels : undefined;
}

/** Replace Pi's folded rows in order, keeping style, indent and width; a row that would overflow keeps "Thought". */
export function replaceThoughtRows(rows: readonly string[], labels: readonly string[], styledLabel: string): readonly string[] {
  let next = 0;
  let out: string[] | undefined;
  for (let y = 0; y < rows.length && next < labels.length; y++) {
    const row = rows[y]!;
    const at = row.indexOf(styledLabel);
    if (at < 0 || stripVTControlCharacters(row).trim() !== HIDDEN_THINKING_LABEL) continue;
    const label = labels[next++]!;
    if (label === HIDDEN_THINKING_LABEL) continue;
    const width = visibleWidth(row);
    let replaced = row.slice(0, at) + styledLabel.replace(HIDDEN_THINKING_LABEL, label) + row.slice(at + styledLabel.length).replace(/ +$/u, "");
    const pad = width - visibleWidth(replaced);
    if (pad < 0) continue;
    replaced += " ".repeat(pad);
    out ??= rows.slice();
    out[y] = replaced;
  }
  return out ?? rows;
}

/** Cached per component: unchanged rows, durations and live state reuse the last output. */
function decorate(view: View, rows: readonly string[], state: ThoughtRowsState): readonly string[] {
  const key = `${state.durations.revision}|${state.live()}`;
  const cached = rowCache.get(view);
  if (cached && cached.rows === rows && cached.key === key) return cached.out;
  const labels = runLabels(view, state);
  const styled = labels && state.styled();
  const out = labels && styled ? replaceThoughtRows(rows, labels, styled) : rows;
  rowCache.set(view, { rows, key, out });
  return out;
}

/**
 * Wrap the class's render once (one wrapper per prototype, shared across reloads through a global
 * symbol). Returns the uninstaller, or undefined when the class doesn't look like Pi's.
 */
export function installThoughtRows(component: unknown, state: ThoughtRowsState): (() => void) | undefined {
  const proto = (component as { prototype?: Record<PropertyKey, unknown> } | undefined)?.prototype;
  if (!proto || typeof proto.render !== "function" || typeof proto.updateContent !== "function") return undefined;
  let hook = proto[HOOK] as Hook | undefined;
  if (!hook) {
    const original = proto.render as Render;
    const created: Hook = {
      original,
      wrapper(this: View, width: number) {
        const rows = original.call(this, width);
        const active = created.state;
        if (!active || !Array.isArray(rows)) return rows;
        try { return decorate(this, rows, active); } catch { return rows; }
      },
    };
    hook = created;
    proto[HOOK] = hook;
    proto.render = hook.wrapper;
  }
  hook.state = state;
  const owned = hook;
  return () => {
    if (owned.state !== state) return;
    owned.state = undefined;
    // If something wrapped render after us, ours stays in its chain, inert.
    if (proto.render === owned.wrapper) {
      proto.render = owned.original;
      delete proto[HOOK];
    }
  };
}

/**
 * The class the host actually renders assistant messages with, found from a live instance in its
 * component tree. An extension's own `@earendil-works/pi-coding-agent` import can be a different copy
 * (a package with its own node_modules), so the imported class is not trusted.
 */
export function findAssistantClass(root: unknown, limit = 4000): unknown {
  const queue: unknown[] = [root];
  for (let i = 0; i < queue.length && i < limit; i++) {
    const node = queue[i] as (View & { children?: unknown; updateContent?: unknown; constructor?: unknown }) | null;
    if (!node || typeof node !== "object") continue;
    if (typeof node.updateContent === "function" && typeof node.hiddenThinkingLabel === "string"
      && node.thinkingVisibilityOverrides instanceof Map) return node.constructor;
    if (Array.isArray(node.children)) queue.push(...node.children);
  }
  return undefined;
}

function styledThought(theme: unknown): string | undefined {
  const { italic, fg } = (theme ?? {}) as { italic?: unknown; fg?: unknown };
  if (typeof italic !== "function" || typeof fg !== "function") return undefined;
  return italic.call(theme, fg.call(theme, "thinkingText", HIDDEN_THINKING_LABEL));
}

/**
 * Times observed thinking_start/end pairs. A text or tool-call event also ends the live clock: some
 * adapters (OpenAI Chat Completions) send thinking_end only after the text. An adjacent thinking block
 * continues the run, so the clock does not restart between blocks. When the clock ends, the run's
 * duration is kept for its folded row.
 */
export class ThinkingFold {
  readonly durations = new ThinkingDurations();
  private ui: ThinkingUi | undefined;
  private labelSet = false;
  private enabled = false;
  private runStartedAt: number | null = null;
  private live = false;
  private lastIndex: number | null = null;
  private content: unknown;
  private messageSet = false;
  private cancelTick?: () => void;
  private unhook?: () => void;
  private readonly now: () => number;
  private readonly schedule: ScheduleTick;

  constructor(options: { now?: () => number; schedule?: ScheduleTick } = {}) {
    this.now = options.now ?? Date.now;
    this.schedule = options.schedule ?? scheduleTick;
  }

  /** Apply or clear the folded-run label for this UI; only calls the host when it changes (a call rebuilds the transcript). */
  attach(ui: ThinkingUi | undefined, enabled: boolean): void {
    if (this.ui !== ui) this.detach();
    this.ui = ui;
    this.enabled = enabled;
    if (!enabled) {
      this.stop();
      this.unhookRows();
    } else this.hookRows();
    if (!ui || typeof ui.setHiddenThinkingLabel !== "function" || this.labelSet === enabled) return;
    try {
      ui.setHiddenThinkingLabel(enabled ? HIDDEN_THINKING_LABEL : undefined);
      this.labelSet = enabled;
    } catch { /* Optional presentation hook. */ }
  }

  detach(): void {
    this.stop();
    this.unhookRows();
    if (this.labelSet) {
      try { this.ui?.setHiddenThinkingLabel?.(undefined); } catch { /* Host already gone. */ }
    }
    this.labelSet = false;
    this.enabled = false;
    this.ui = undefined;
  }

  elapsedMs(): number | null {
    return this.live && this.runStartedAt !== null ? Math.max(0, this.now() - this.runStartedAt) : null;
  }

  /** Feed `message_update`'s `assistantMessageEvent` and its `message` (for the run's text). */
  observe(event: unknown, message?: { content?: unknown }): void {
    const { type, contentIndex } = (event ?? {}) as { type?: unknown; contentIndex?: unknown };
    if (!this.enabled) return;
    if (message) this.content = message.content;
    if (type === "thinking_start") {
      this.hookRows();
      const continues = this.runStartedAt !== null && typeof contentIndex === "number" && this.lastIndex !== null
        && contentIndex === this.lastIndex + 1;
      if (!continues) this.runStartedAt = this.now();
      this.lastIndex = typeof contentIndex === "number" ? contentIndex : null;
      if (!this.live) {
        this.live = true;
        this.cancelTick = this.schedule(() => this.paint());
      }
      this.paint();
    } else if (type === "thinking_delta" || type === "thinking_end") {
      if (typeof contentIndex === "number") this.lastIndex = contentIndex;
      if (type === "thinking_end") this.pause();
    } else if (typeof type === "string" && /^(?:text|toolcall)_/.test(type)) {
      this.pause();
      this.runStartedAt = null;
    }
  }

  /** Message, turn or session boundary: drop the run and restore Pi's working message. */
  stop(): void {
    this.pause();
    this.runStartedAt = null;
    this.lastIndex = null;
    this.content = undefined;
  }

  /** Until the host's assistant class is found (it needs a rendered message), retry at run starts and boundaries. */
  private hookRows(): void {
    const ui = this.ui;
    if (!this.enabled || this.unhook || typeof ui?.assistantComponent !== "function") return;
    try {
      this.unhook = installThoughtRows(ui.assistantComponent(), {
        durations: this.durations,
        live: () => this.live,
        styled: () => styledThought(ui.theme?.()),
      });
    } catch { /* Keep "Thought". */ }
  }

  private unhookRows(): void {
    this.unhook?.();
    this.unhook = undefined;
  }

  private pause(): void {
    if (this.live && this.runStartedAt !== null) {
      this.durations.record(runTextAt(this.content, this.lastIndex), this.now() - this.runStartedAt);
    }
    this.live = false;
    this.cancelTick?.();
    this.cancelTick = undefined;
    if (this.messageSet) {
      this.messageSet = false;
      try { this.ui?.setWorkingMessage?.(); } catch { /* Host already gone. */ }
    }
  }

  private paint(): void {
    const elapsed = this.elapsedMs();
    const ui = this.ui;
    if (elapsed === null || !this.enabled || !ui || typeof ui.setWorkingMessage !== "function") return;
    try {
      ui.setWorkingMessage(formatLiveThinking(elapsed));
      this.messageSet = true;
    } catch {
      this.stop();
    }
  }
}
