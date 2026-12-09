// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Thinking fold: Pi folds thinking runs itself (Ctrl+T, or a click on a run); this names a folded run
 * "Thought" instead of Pi's "Thinking..." once it is in the transcript, and while a run streams the
 * working row reads "Thinking · 12s". Both go through public UI calls (`setHiddenThinkingLabel`,
 * `setWorkingMessage`) and change nothing sent to the model.
 *
 * pi-slate also paints "Thought for 12s" on each folded row by walking Pi's chat components; that
 * reaches into host internals and is not ported.
 */

export const HIDDEN_THINKING_LABEL = "Thought";

export function formatLiveThinking(elapsedMs: number): string {
  return elapsedMs >= 1000 ? `Thinking · ${Math.floor(elapsedMs / 1000)}s` : "Thinking";
}

type ThinkingUi = {
  setHiddenThinkingLabel?: (label?: string) => void;
  setWorkingMessage?: (message?: string) => void;
};

type ScheduleTick = (tick: () => void) => () => void;

function scheduleTick(tick: () => void): () => void {
  const timer = setInterval(tick, 1000);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Times observed thinking_start/end pairs. A text or tool-call event also ends the live clock: some
 * adapters (OpenAI Chat Completions) send thinking_end only after the text. An adjacent thinking block
 * continues the run, so the clock does not restart between blocks.
 */
export class ThinkingFold {
  private ui: ThinkingUi | undefined;
  private labelSet = false;
  private enabled = false;
  private runStartedAt: number | null = null;
  private live = false;
  private lastIndex: number | null = null;
  private messageSet = false;
  private cancelTick?: () => void;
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
    if (!enabled) this.stop();
    if (!ui || typeof ui.setHiddenThinkingLabel !== "function" || this.labelSet === enabled) return;
    try {
      ui.setHiddenThinkingLabel(enabled ? HIDDEN_THINKING_LABEL : undefined);
      this.labelSet = enabled;
    } catch { /* Optional presentation hook. */ }
  }

  detach(): void {
    this.stop();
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

  /** Feed `message_update`'s `assistantMessageEvent`. */
  observe(event: unknown): void {
    const { type, contentIndex } = (event ?? {}) as { type?: unknown; contentIndex?: unknown };
    if (!this.enabled) return;
    if (type === "thinking_start") {
      const continues = this.runStartedAt !== null && typeof contentIndex === "number" && this.lastIndex !== null
        && contentIndex === this.lastIndex + 1;
      if (!continues) this.runStartedAt = this.now();
      this.lastIndex = typeof contentIndex === "number" ? contentIndex : null;
      if (!this.live) {
        this.live = true;
        this.cancelTick = this.schedule(() => this.paint());
      }
      this.paint();
    } else if (type === "thinking_delta") {
      if (typeof contentIndex === "number") this.lastIndex = contentIndex;
    } else if (type === "thinking_end") {
      this.pause();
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
  }

  private pause(): void {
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
