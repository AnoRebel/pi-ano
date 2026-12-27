// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { attestedMark } from "./attest.ts";
import type { ExtensionContext, Theme, ThemeBg } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, getKeybindings, matchesKey, type KeyId, truncateToWidth, visibleWidth, type Component, type Focusable, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { isLive, type RunRecord } from "./types.ts";
import { HumanState, safeText, stateLabel, taskTitle } from "./presentation.ts";
import { compact, measuredUsage } from "./usage.ts";
export const plain = safeText;

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return total % 60 ? `${minutes}m ${total % 60}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}
export function mark(run: RunRecord): string {
  if (run.question) return "ask";
  if (run.notificationError) return "!";
  if (run.state === "starting") return "…";
  if (run.state === "cancelling" || run.state === "cleanup_unknown") return "stop";
  return "";
}
export function formatContext(run: RunRecord): string {
  const usage = run.contextUsage, window = usage?.contextWindow;
  const validWindow = window != null && Number.isFinite(window) && window > 0;
  const tokens = usage?.tokens, percent = usage?.percent;
  const known = validWindow && tokens != null && Number.isFinite(tokens) && tokens >= 0 && percent != null && Number.isFinite(percent) && percent >= 0;
  const compact = (value: number) => value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : value >= 1000 ? `${Number((value / 1000).toFixed(1))}K` : String(value);
  const percentage = known ? percent > 100 ? Math.max(100.1, Number(percent.toFixed(1))) : Math.round(percent) : "?";
  return `${percentage}%/${validWindow ? compact(window) : "?"}`;
}
/** Wall-clock age of a run: live runs count up at render time, settled ones stop at endedAt. */
export function runElapsed(run: RunRecord, now = Date.now()): number {
  const ms = (run.endedAt ? Date.parse(run.endedAt) : now) - Date.parse(run.startedAt);
  return Number.isFinite(ms) ? Math.max(0, ms) : run.elapsedMs;
}
/** Billed input plus output tokens, or undefined while nothing is measured. */
export function runTokens(run: RunRecord): number | undefined {
  const usage = measuredUsage(run.usage);
  return usage ? usage.input + usage.output : undefined;
}
/** Roster row: name and task on the left, `[status · ]elapsed · ↓ tokens` right-aligned. */
export function rowText(run: RunRecord, width = Infinity, peers: RunRecord[] = [], state = new HumanState(), now = Date.now()): string {
  state.remember(peers);
  const name = state.name(run), status = stateLabel(run), tokens = runTokens(run);
  const right = [status === "Running" ? "" : status, formatElapsed(runElapsed(run, now)), tokens === undefined ? "" : `↓ ${compact(tokens)}`].filter(Boolean).join(" · ");
  const left = `${name}  ${taskTitle(run.task)}`;
  if (!Number.isFinite(width)) return `${left}  ${right}`;
  const limit = Math.max(1, width), room = limit - visibleWidth(right) - 2;
  if (room < visibleWidth(name) + 8) return truncateToWidth(`${name} · ${right}`, limit); // Too narrow for a readable task.
  const shown = truncateToWidth(left, room);
  return shown + " ".repeat(Math.max(2, limit - visibleWidth(shown) - visibleWidth(right))) + right;
}

const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
type CardTheme = Pick<Theme, "fg" | "bold">;
/** What a run is doing now, for the card's `⎿` line. */
export function activityText(run: RunRecord): string {
  if (run.question) return `Needs reply: ${taskTitle(run.question.message)}`;
  if (run.watchdog && !isLive(run.state)) return `Stopped by run guard: ${plain(run.watchdog, 120)}`;
  switch (run.state) {
    case "starting": return "Starting…";
    case "running": return run.currentTool ? `Running ${plain(run.currentTool, 60)}…` : "Thinking…";
    case "cancelling": return "Stopping…";
    case "completed": return [run.notificationError ? "Done · delivery warning" : "Done", attestedMark(run.attestation)].filter(Boolean).join(" · ");
    case "failed": return run.error ? taskTitle(run.error) : stateLabel(run);
    default: return stateLabel(run);
  }
}
/** Card background: pending while live, success when finished, error otherwise. */
export function cardTint(run: RunRecord): ThemeBg {
  return isLive(run.state) ? "toolPendingBg" : run.state === "completed" ? "toolSuccessBg" : "toolErrorBg";
}
/** One sub-agent card, three lines, each at most `width` wide (no background). */
export function cardLines(run: RunRecord, name: string, width: number, theme: CardTheme, now = Date.now()): string[] {
  const live = isLive(run.state), tokens = runTokens(run), uses = run.toolUses ?? 0;
  const glyph = run.question ? theme.fg("warning", "?") : live ? theme.fg("accent", SPINNER[Math.floor(now / 1000) % SPINNER.length]!)
    : run.state === "completed" ? theme.fg("success", "✓") : theme.fg("error", "✗");
  const meta = [plain(run.model.split("/").pop() ?? run.model, 48), `thinking: ${run.thinking}`, ...(run.turns ? [`↻${run.turns}`] : []),
    `${uses} tool use${uses === 1 ? "" : "s"}`, ...(tokens === undefined ? [] : [`${compact(tokens)} token${tokens === 1 ? "" : "s"}`]), formatElapsed(runElapsed(run, now))].join(" · ");
  const tone = run.question ? "warning" : live || run.state === "completed" ? "muted" : "error";
  return [
    `${theme.fg("accent", "▸")} ${theme.bold(name)}  ${taskTitle(run.task)}`,
    `${glyph} ${theme.fg("dim", meta)}`,
    `${theme.fg("dim", "  ⎿  ")}${theme.fg(tone, activityText(run))}`,
  ].map(line => truncateToWidth(line, Math.max(1, width)));
}
/** Pads lines to `width` with `pad` columns each side plus blank rows, then paints each row. */
export function frameLines(lines: readonly string[], width: number, pad: number, paint: (text: string) => string, top = 0, bottom = 0): string[] {
  const inner = Math.max(1, width - 2 * pad);
  return [...Array<string>(top).fill(""), ...lines, ...Array<string>(bottom).fill("")].map(line => {
    const body = truncateToWidth(line, inner);
    return paint(" ".repeat(pad) + body + " ".repeat(Math.max(0, width - pad - visibleWidth(body))));
  });
}
/** Theme background, or none on a host whose theme lacks the role. */
export function painter(theme: Theme, tint: ThemeBg): (text: string) => string {
  return text => { try { return typeof theme.bg === "function" ? theme.bg(tint, text) : text; } catch { return text; } };
}
/** Renderer state shared by the call and result slots of one `subagent` tool row. */
export interface CardState { cards?: boolean; result?: boolean }
export interface Frame { pad: number; paint: (text: string) => string }
/**
 * The frame for a self-rendered tool row, or undefined on a host that gives renderers no `outputPad`
 * (it predates `renderShell: "self"`, so it draws its own shell and wants plain lines).
 */
export function selfFrame(theme: Theme, context?: { outputPad?: number; isPartial?: boolean; isError?: boolean; state?: unknown }): Frame | undefined {
  if (typeof context?.outputPad !== "number" || !context.state || typeof context.state !== "object") return undefined;
  return { pad: Math.max(0, context.outputPad), paint: painter(theme, context.isPartial ? "toolPendingBg" : context.isError ? "toolErrorBg" : "toolSuccessBg") };
}
const MAX_CARDS = 8;
/**
 * Live cards for the given runs. Records are read at render time, so the owner's one-second clock
 * (which redraws while runs are live) keeps them current without a timer of their own.
 */
export function runCards(ids: string[], lookup: (id: string) => RunRecord | undefined, name: (run: RunRecord) => string, theme: Theme, frame: Frame, owns: (id: string) => boolean = () => true): Component {
  // ponytail: a settled card is cached per width; a later resume of the same run gets its own card instead of repainting this one.
  const settled = new Map<string, { width: number; lines: string[] }>();
  return {
    invalidate() { settled.clear(); },
    render(width: number): string[] {
      const now = Date.now(), inner = Math.max(1, width - 2 * frame.pad), out: string[] = [];
      ids.slice(0, MAX_CARDS).forEach((id, index) => {
        if (!owns(id)) {
          const run = lookup(id);
          out.push(...frameLines([theme.fg("dim", `▸ ${run ? `${name(run)} · ${taskTitle(run.task)}` : "Sub-agent"} · shown below`)], width, frame.pad, frame.paint));
          return;
        }
        if (index) out.push("");
        const cached = settled.get(id);
        if (cached?.width === width) { out.push(...cached.lines); return; }
        const run = lookup(id);
        const lines = run ? frameLines(cardLines(run, name(run), inner, theme, now), width, frame.pad, painter(theme, cardTint(run)), 1, 1)
          : frameLines([theme.fg("dim", "Sub-agent · saved evidence (open expanded details for exact IDs)")], width, frame.pad, frame.paint, 1, 1);
        if (run && !isLive(run.state)) settled.set(id, { width, lines });
        out.push(...lines);
      });
      if (ids.length > MAX_CARDS) out.push(theme.fg("dim", truncateToWidth(`  +${ids.length - MAX_CARDS} more`, Math.max(1, width))));
      return out;
    },
  };
}
/**
 * Takes `key` from the terminal while `focused()` holds (interactive mode only), calling `onPress`;
 * every other key, and this one when not focused, goes on to Pi. Returns the release, or undefined
 * when the key is off or the host offers no terminal input hook.
 */
export function holdKey(ui: { onTerminalInput?: (handler: (data: string) => { consume?: boolean } | undefined) => () => void }, key: string, focused: () => boolean, onPress: () => void): (() => void) | undefined {
  if (key === "off" || typeof ui.onTerminalInput !== "function") return undefined;
  try {
    return ui.onTerminalInput(data => {
      try { if (!matchesKey(data, key as KeyId) || !focused()) return undefined; } catch { return undefined; }
      onPress();
      return { consume: true };
    });
  } catch { return undefined; }
}
/** Shows a dim hint below `inner` once `since` is `after` ms old (e.g. "(ctrl+b to stop waiting)"). */
export function withHint(inner: Component, hint: string, since: number, theme: Pick<Theme, "fg">, pad: number, after = 2000): Component {
  return {
    invalidate() { inner.invalidate(); },
    render(width: number): string[] {
      const lines = inner.render(width);
      return Date.now() - since < after ? [...lines] : [...lines, truncateToWidth(" ".repeat(pad) + theme.fg("dim", hint), Math.max(1, width))];
    },
  };
}
/**
 * Cards for a detached runner's runs, read from what the runner persists (at most once a second);
 * `fallback` draws until the runner has reported its runs, or when it cannot be read.
 */
export function runnerCards(read: () => RunRecord[] | undefined, name: (run: RunRecord) => string, theme: Theme, frame: Frame, fallback: Component, owns?: (id: string) => boolean): Component & { live(): boolean } {
  let at = 0, runs: RunRecord[] | undefined;
  const current = () => {
    if (Date.now() - at >= 1000) { at = Date.now(); try { runs = read(); } catch { runs = undefined; } }
    return runs;
  };
  return {
    live: () => { const known = current(); return !known || known.some(run => isLive(run.state)); },
    invalidate() { at = 0; fallback.invalidate(); },
    render(width: number): string[] {
      const known = current();
      if (!known?.length) return [...fallback.render(width)];
      const byId = new Map(known.map(run => [run.id, run]));
      return [...runCards([...byId.keys()], id => byId.get(id), name, theme, frame, owns).render(width)];
    },
  };
}
function keyMatches(data: string, binding: "tui.editor.cursorDown" | "tui.editor.cursorUp" | "tui.select.down" | "tui.select.up" | "tui.select.pageDown" | "tui.select.pageUp" | "tui.select.confirm" | "tui.select.cancel"): boolean {
  try { return getKeybindings().matches(data, binding); } catch { return false; }
}
function rosterAction(data: string): "up" | "down" | "pageUp" | "pageDown" | "activate" | "cancel" | undefined {
  if (matchesKey(data, "escape") || keyMatches(data, "tui.select.cancel")) return "cancel";
  if (matchesKey(data, "enter") || matchesKey(data, "space") || keyMatches(data, "tui.select.confirm")) return "activate";
  if (matchesKey(data, "pageDown") || keyMatches(data, "tui.select.pageDown")) return "pageDown";
  if (matchesKey(data, "pageUp") || keyMatches(data, "tui.select.pageUp")) return "pageUp";
  if (matchesKey(data, "down") || keyMatches(data, "tui.select.down") || keyMatches(data, "tui.editor.cursorDown")) return "down";
  if (matchesKey(data, "up") || keyMatches(data, "tui.select.up") || keyMatches(data, "tui.editor.cursorUp")) return "up";
}
export interface NavigationHost {
  version: 1;
  isActive?(): boolean;
  focusEditor(data?: string): void;
  bindDown(handler: () => void): () => void;
}
export interface WidgetSlot { instance?: SubagentWidget; state?: HumanState; navigation?: NavigationHost }
export function syncWidget(ctx: ExtensionContext, runs: RunRecord[], blocked: boolean, onOpen: (id: string) => void, slot: WidgetSlot): void {
  if (ctx.mode !== "tui") return;
  slot.state ??= new HumanState();
  slot.state.remember(runs);
  const restore = (data?: string) => {
    if (slot.navigation && slot.navigation.isActive?.() !== false) slot.navigation.focusEditor(data);
    else slot.instance?.restoreOrigin(data);
  };
  const live = runs.some(run => isLive(run.state) || run.id === slot.state!.keep);
  if (!live && !blocked) {
    if (slot.instance) {
      if (slot.instance.focused) restore();
      ctx.ui.setWidget("pi-ano-subagents", undefined); slot.instance = undefined;
    }
    return;
  }
  if (slot.instance) { slot.instance.update(runs, blocked, onOpen); return; }
  ctx.ui.setWidget("pi-ano-subagents", (tui, theme) => {
    slot.instance = new SubagentWidget(tui, theme, onOpen, slot.state, restore, Boolean(slot.navigation) || typeof (tui as TUI & { getFocusedComponent?: unknown }).getFocusedComponent === "function");
    slot.instance.update(runs, blocked, onOpen);
    return slot.instance;
  }, { placement: "belowEditor" });
}

/** Roster row for the main conversation; run IDs are UUIDs, so it never collides. */
export const MAIN = "main";
/** Real focusable rows: navigation never activates a conversation. */
export class SubagentWidget implements Component, Focusable {
  private hasFocus = false;
  get focused(): boolean { return this.hasFocus; }
  set focused(value: boolean) { this.hasFocus = value; this.state.selected = value && this.selectedId !== MAIN ? this.selectedId : undefined; }
  private runs: RunRecord[] = [];
  private blocked = false;
  private selectedId?: string;
  private recentOpen = false;
  private mouseRows: Array<string | "recent"> = [];
  private readonly tui: TUI;
  private readonly theme: Theme;
  private onOpen: (id: string) => void;
  readonly state: HumanState;
  private readonly restoreEditor?: (data?: string) => void;
  private origin?: Component;
  private readonly canFocus: boolean;
  constructor(tui: TUI, theme: Theme, onOpen: (id: string) => void,
    state = new HumanState(), restoreEditor?: (data?: string) => void, canFocus = true) {
    this.tui = tui; this.theme = theme; this.onOpen = onOpen;
    this.state = state; this.restoreEditor = restoreEditor; this.canFocus = canFocus;
  }
  update(runs: RunRecord[], blocked: boolean, onOpen?: (id: string) => void): void {
    this.runs = runs; this.blocked = blocked; this.state.remember(runs);
    if (onOpen) this.onOpen = onOpen;
    const entries = this.entries();
    if (this.selectedId && !entries.includes(this.selectedId)) {
      this.selectedId = this.focused ? entries[1] : undefined;
      this.state.selected = this.focused ? this.selectedId : undefined;
      if (this.focused && !this.selectedId) { this.leave(); return; }
    }
    this.tui.requestRender();
  }
  focusRoster(id?: string): void {
    const previous = (this.tui as TUI & { getFocusedComponent?(): Component | null }).getFocusedComponent?.();
    if (previous && previous !== this) this.origin = previous;
    const entries = this.entries();
    this.selectedId = id ?? this.selectedId ?? entries[1];
    if (!this.selectedId || !entries.includes(this.selectedId)) this.selectedId = entries[1];
    if (!this.selectedId) { this.leave(); return; }
    if (!this.canFocus && !this.restoreEditor) return;
    this.focused = true; this.tui.setFocus(this); this.tui.requestRender();
  }
  /** False when the TUI says something other than an editor has focus (a dialog, an overlay, this roster). */
  editorFocused(): boolean {
    if (this.focused) return false;
    const focused = (this.tui as TUI & { getFocusedComponent?(): Component | null }).getFocusedComponent?.();
    return focused === undefined || typeof (focused as { getText?: unknown } | null)?.getText === "function";
  }
  restoreOrigin(data?: string): void { if (this.origin) this.focusMain(this.origin, data); }
  focusMain(editor: Component, data?: string): void {
    this.focused = false; this.tui.setFocus(editor);
    if (data) editor.handleInput?.(data);
    this.tui.requestRender();
  }
  invalidate(): void {}
  handleInput(data: string): void {
    const entries = this.entries(), index = entries.indexOf(this.selectedId ?? "");
    const action = rosterAction(data);
    if (action === "cancel" || ((action === "up" || action === "pageUp") && index <= 0)) { this.leave(); return; }
    if (action === "up" || action === "down" || action === "pageUp" || action === "pageDown") {
      const delta = (action === "down" || action === "pageDown" ? 1 : -1) * (action === "pageUp" || action === "pageDown" ? 8 : 1);
      this.selectedId = entries[Math.max(0, Math.min(entries.length - 1, (index < 0 ? 0 : index) + delta))];
      this.state.selected = this.selectedId === MAIN ? undefined : this.selectedId; this.tui.requestRender(); return;
    }
    if (action === "activate") {
      if (this.selectedId === MAIN) { this.leave(); return; }
      if (this.selectedId && entries.includes(this.selectedId)) this.onOpen(this.selectedId);
      return;
    }
    this.leave(data); // Typing returns to the real editor without discarding that key.
  }
  render(width: number): string[] {
    const inner = Math.max(1, width), entries = this.entries(), capacity = 8, now = Date.now();
    const liveIds = this.runs.filter(run => isLive(run.state)).map(run => run.id);
    let start = 0, shown: string[];
    if (this.focused) {
      const index = Math.max(0, entries.indexOf(this.selectedId ?? ""));
      start = entries.length > capacity ? Math.max(0, Math.min(index - 3, entries.length - capacity)) : 0;
      shown = entries.slice(start, start + capacity);
    } else {
      const pinned = new Set(entries.filter(id => id === MAIN || liveIds.includes(id) || id === this.selectedId || id === this.state.open));
      const extra = new Set<string>();
      for (const id of entries) {
        if (pinned.has(id) || extra.size >= Math.max(0, capacity - pinned.size)) continue;
        extra.add(id);
      }
      const keep = new Set([...pinned, ...extra]);
      shown = entries.filter(id => keep.has(id));
    }
    this.mouseRows = shown;
    const hidden = Math.max(0, entries.length - shown.length);
    const summary = `${liveIds.length} live`;
    const keys = this.focused ? "↑↓ move · enter open · esc back" : "↓ or ← select · enter open";
    const heading = this.blocked ? `Sub-agents · cleanup unknown — launches blocked · ${summary}`
      : `Sub-agents · ${summary}${hidden ? ` · ${hidden} hidden` : ""} · ${keys}`;
    const lines = [this.theme.fg(this.blocked ? "error" : "dim", truncateToWidth(heading, inner))];
    for (const id of shown) {
      const selected = this.focused && this.selectedId === id;
      const run = this.runs.find(item => item.id === id);
      const label = id === MAIN ? "● main" : id === "recent" ? `${this.recentOpen ? "▾" : "▸"} Recent (${this.state.recent(this.runs).length})`
        : run ? rowText(run, Math.max(1, inner - 2), this.runs, this.state, now) : "Unavailable";
      const prefix = selected ? `${CURSOR_MARKER}› ` : "  ";
      lines.push(this.theme.fg(selected ? "accent" : run?.question ? "warning" : id === MAIN ? "muted" : "dim", truncateToWidth(prefix + label, inner)));
    }
    if (hidden) {
      const above = this.focused ? start : 0;
      const below = this.focused ? Math.max(0, entries.length - start - shown.length) : hidden;
      const cue = this.focused && (above || below)
        ? `${above ? `▴ ${above} above` : ""}${above && below ? " · " : ""}${below ? `▾ ${below} below` : ""}`
        : `▾ ${hidden} more · focus to page`;
      lines.push(this.theme.fg("dim", truncateToWidth(`  ${cue}`, inner)));
    }
    return lines;
  }
  handleMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left") return;
    const id = this.mouseRows[event.y - 1];
    if (!id) return;
    this.focusRoster(id);
    if ((event.clickCount ?? 1) >= 2) this.handleInput("\r");
    return { handled: true as const, focus: this.focused };
  }
  private entries(): string[] {
    const ids = this.state.visible(this.runs).map(run => run.id);
    return ids.length ? [MAIN, ...ids] : [];
  }
  private leave(data?: string): void {
    this.focused = false;
    if (this.restoreEditor) this.restoreEditor(data); else this.restoreOrigin(data);
    this.tui.requestRender();
  }
}
