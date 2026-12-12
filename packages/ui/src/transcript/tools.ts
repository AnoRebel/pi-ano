// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Rich tool cards for Pi's own read, edit and write tools, installed with Pi's
 * `registerToolRenderer`: the tools themselves (name, description, parameters, prompt text,
 * execute) are never re-registered or touched, so the model sees exactly what it sees without
 * pi-ano and an extension that overrides these tools keeps its own definition. Bash keeps Pi's card.
 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { createTwoFilesPatch } from "diff";
import type {
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Text, type Component } from "@earendil-works/pi-tui";
import { DIFF_MAX_BYTES, diffAppearance, diffText, type HostTheme } from "./diff-config.js";
import { DiffHighlighter } from "./diff-highlight.js";
import { DiffView } from "./diff-view.js";
import {
  isHiddenRead,
  readCallText,
  readItemFromArgs,
  ReadGrouper,
  readResultLines,
  replaySessionReads,
  sanitizeReadText,
} from "./read-group.js";

const hidden: Component = { render: () => [], invalidate() {} };

/** The palette diff cards use; read on every render so `/ui palette` applies at once. */
export type PaletteSource = () => string;

type Renderers<T extends (...args: never[]) => { renderShell?: unknown; renderCall?: unknown; renderResult?: unknown }> = Pick<ReturnType<T>, "renderShell" | "renderCall" | "renderResult">;
export type ReadRenderers = Renderers<typeof createReadToolDefinition>;
export type EditRenderers = Renderers<typeof createEditToolDefinition>;
export type WriteRenderers = Renderers<typeof createWriteToolDefinition>;

// ---------------------------------------------------------------- read

export function readRenderers(grouper: ReadGrouper): ReadRenderers {
  const read: ReadRenderers = {
    renderShell: "self",
    renderCall(args, theme, context) {
      grouper.bind(context.toolCallId, context.invalidate);
      const group = grouper.groupFor(context.toolCallId);
      if (!context.isError && isHiddenRead(group, context.toolCallId)) return hidden;
      const fallback = readItemFromArgs(context.toolCallId, args);
      const text = context.lastComponent instanceof Text ? context.lastComponent : new Text("", 0, 0);
      const label = readCallText(context.isError ? undefined : group, fallback);
      text.setText(theme.fg(context.isError ? "error" : "toolTitle", theme.bold("read")) + theme.fg("accent", label.slice(4)));
      return text;
    },
    renderResult(result, options, theme, context) {
      const group = grouper.groupFor(context.toolCallId);
      // Self-rendered cards have no host error shell. Never hide a failed follower.
      if (context.isError) {
        const output = result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
        const error = theme.fg("error", output.split("\n").map(sanitizeReadText).join("\n") || "Read failed");
        const paths = isHiddenRead(group, context.toolCallId) ? [] : readResultLines(group, options.expanded);
        return new Text([error, ...paths.map((line) => theme.fg("muted", line))].join("\n"), 0, 0);
      }
      if (isHiddenRead(group, context.toolCallId)) return hidden;
      const lines = readResultLines(group, options.expanded);
      if (lines.length === 0) return hidden;
      const text = context.lastComponent instanceof Text ? context.lastComponent : new Text("", 0, 0);
      text.setText(lines.map((line) => theme.fg("muted", line)).join("\n"));
      return text;
    },
  };
  return read;
}

function assistantId(message: { timestamp?: number }): string {
  return String(message.timestamp ?? "");
}

function messageHasText(message: { role?: string; content?: unknown }): boolean {
  if (message.role !== "assistant" || !Array.isArray(message.content)) return false;
  return message.content.some((part) => part?.type === "text" && typeof part.text === "string" && part.text.length > 0);
}

/** Keeps the read groups in step with the session: live events and branch replays. */
function trackReads(pi: ExtensionAPI, grouper: ReadGrouper): void {
  let current: string | undefined;
  const hydrate = (ctx: ExtensionContext): void => {
    current = undefined;
    replaySessionReads(grouper, ctx.sessionManager.getBranch());
  };
  pi.on("session_start", (_event, ctx) => hydrate(ctx));
  pi.on("session_tree", (_event, ctx) => hydrate(ctx));
  pi.on("session_shutdown", () => {
    grouper.reset();
    current = undefined;
  });
  pi.on("message_start", (event) => {
    if (event.message.role === "user") grouper.seeOther();
    if (event.message.role === "assistant") current = assistantId(event.message);
  });
  pi.on("message_update", (event) => {
    if (event.message.role !== "assistant") return;
    current = assistantId(event.message);
    if (messageHasText(event.message)) grouper.seeText(current);
  });
  pi.on("message_end", (event) => {
    if (event.message.role === "user") grouper.seeOther();
    if (event.message.role === "assistant" && messageHasText(event.message)) grouper.seeText(assistantId(event.message));
  });
  pi.on("tool_call", (event) => {
    if ((event as { parentToolCallId?: string }).parentToolCallId) return;
    if (event.toolName === "read") grouper.seeRead(readItemFromArgs(event.toolCallId, event.input), current);
    else grouper.seeOther();
  });
}

// ---------------------------------------------------------------- edit / write

/** Read only a bounded regular-file snapshot. A failed preview must never affect the write. */
export async function beforeWrite(path: string): Promise<string | undefined> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > DIFF_MAX_BYTES) return undefined;
      const buffer = Buffer.alloc(DIFF_MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > DIFF_MAX_BYTES) return undefined;
      const bytes = buffer.subarray(0, length);
      const text = bytes.toString("utf8");
      if (text.includes("\0") || !Buffer.from(text, "utf8").equals(bytes)) return undefined;
      return text;
    } finally {
      await file.close();
    }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "" : undefined;
  }
}

export type WriteDiff = { patch?: string; note?: string };

export function writeDiff(before: string | undefined, after: string): WriteDiff {
  if (before === undefined) return { note: "Diff preview unavailable: previous content was unreadable, binary, or larger than 256 KiB." };
  if (Buffer.byteLength(after) > DIFF_MAX_BYTES || Buffer.byteLength(before) > DIFF_MAX_BYTES || after.includes("\0")) {
    return { note: "Diff preview omitted: binary content or file exceeds 256 KiB." };
  }
  try {
    // Fixed headers avoid interpreting unusual filenames as patch metadata.
    const patch = createTwoFilesPatch("before", "after", before, after, undefined, undefined, {
      context: 3, timeout: 50, maxEditLength: 4000,
    });
    if (patch !== undefined && Buffer.byteLength(patch) <= DIFF_MAX_BYTES) return { patch };
  } catch {
    // The mutation already succeeded; presentation is best effort.
  }
  return { note: "Diff preview omitted: comparison exceeded its size or time limit." };
}

/** Pi's write path rules (`@` prefix, `~`), close enough for a display-only snapshot. */
function writePath(path: string, cwd: string): string {
  const bare = path.startsWith("@") ? path.slice(1) : path;
  const home = bare === "~" || bare.startsWith("~/") ? homedir() + bare.slice(1) : bare;
  return isAbsolute(home) ? home : resolve(cwd, home);
}

/**
 * Snapshots taken before a write runs, keyed by tool call. The write tool's own `execute` stays
 * Pi's; the snapshot is read from the blocking `tool_call` hook instead.
 */
export class WriteSnapshots {
  private readonly before = new Map<string, string | undefined>();
  async take(id: string, path: string, cwd: string): Promise<void> {
    this.before.set(id, await beforeWrite(writePath(path, cwd)));
  }
  /** One-shot: the diff is computed once and kept in the card's render state. */
  claim(id: string): { found: boolean; before: string | undefined } {
    const found = this.before.has(id);
    const before = this.before.get(id);
    this.before.delete(id);
    return { found, before };
  }
  clear(): void {
    this.before.clear();
  }
}

function diffCard(
  previous: Component | undefined,
  patch: string,
  path: string,
  kind: "edit" | "write",
  expanded: boolean,
  palette: string,
  hostTheme: HostTheme | undefined,
  highlighter: DiffHighlighter,
  invalidate: () => void,
): DiffView {
  // The appearance is in the key: Pi's `system` theme keeps its name when the terminal flips light/dark.
  const themeName = `${palette}/${hostTheme?.name ?? ""}/${hostTheme?.appearance ?? ""}`;
  // Reuse the cached card: a scroll or unrelated repaint must not re-parse or re-highlight.
  if (previous instanceof DiffView && previous.patch === patch && previous.path === path && previous.expanded === expanded && previous.themeName === themeName) return previous;
  return new DiffView(patch, path, kind, expanded, diffAppearance(palette, hostTheme), highlighter, invalidate, themeName);
}

export function diffRenderers(
  palette: PaletteSource,
  highlighter: DiffHighlighter,
  snapshots: WriteSnapshots,
): { edit: EditRenderers; write: WriteRenderers } {
  const edit: EditRenderers = {
    renderShell: "default",
    renderCall(args, theme) {
      return new Text(theme.fg("toolTitle", theme.bold("edit ")) + theme.fg("accent", diffText(args?.path ?? "")), 0, 0);
    },
    renderResult(result, options, theme, context) {
      if (options.isPartial) return new Text(theme.fg("muted", "Editing…"), 0, 0);
      const patch = result.details?.patch;
      if (!context.isError && typeof patch === "string") {
        return diffCard(context.lastComponent, patch, context.args?.path ?? "", "edit", options.expanded, palette(), theme as HostTheme, highlighter, context.invalidate);
      }
      const text = result.content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
      const fallback = !context.isError && result.details?.diff ? result.details.diff : text;
      return new Text(theme.fg(context.isError ? "error" : "toolOutput", fallback.split("\n").map(diffText).join("\n")), 0, 0);
    },
  };
  const write: WriteRenderers = {
    renderShell: "default",
    renderCall(args, theme) {
      return new Text(theme.fg("toolTitle", theme.bold("write ")) + theme.fg("accent", diffText(args?.path ?? "")), 0, 0);
    },
    renderResult(result, options, theme, context) {
      if (options.isPartial) return new Text(theme.fg("muted", "Writing…"), 0, 0);
      const state = (context.state ?? {}) as { preview?: WriteDiff };
      if (!state.preview) {
        const snapshot = snapshots.claim(context.toolCallId);
        if (!context.isError && snapshot.found && typeof context.args?.content === "string") state.preview = writeDiff(snapshot.before, context.args.content);
      }
      const preview = state.preview;
      if (!context.isError && typeof preview?.patch === "string") {
        return diffCard(context.lastComponent, preview.patch, context.args?.path ?? "", "write", options.expanded, palette(), theme as HostTheme, highlighter, context.invalidate);
      }
      let text = result.content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
      if (!context.isError && preview?.note) text += `\n${preview.note}`;
      return new Text(theme.fg(context.isError ? "error" : "toolOutput", text.split("\n").map(diffText).join("\n")), 0, 0);
    },
  };
  return { edit, write };
}

// ---------------------------------------------------------------- install

/**
 * Installs the read/edit/write cards as renderers. `enabled` is read whenever Pi builds a tool
 * row, so the toggle applies to new cards at once. Hosts without `registerToolRenderer`
 * (before Pi 1.8) keep Pi's cards: re-registering the tools there could clash with another
 * extension that overrides them.
 */
export function installToolCards(pi: ExtensionAPI, palette: PaletteSource, enabled: () => boolean = () => true): boolean {
  if (typeof pi.registerToolRenderer !== "function") return false;
  const grouper = new ReadGrouper();
  const highlighter = new DiffHighlighter();
  const snapshots = new WriteSnapshots();
  const cards: Record<string, object> = { read: readRenderers(grouper), ...diffRenderers(palette, highlighter, snapshots) };
  pi.registerToolRenderer((name, next) => (enabled() && Object.hasOwn(cards, name) ? (cards[name] as ReturnType<typeof next>) : next()));
  trackReads(pi, grouper);
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "write" || ctx.mode !== "tui" || !enabled()) return;
    const path = (event.input as { path?: unknown }).path;
    if (typeof path === "string") await snapshots.take(event.toolCallId, path, ctx.cwd);
  });
  pi.on("session_shutdown", () => {
    snapshots.clear();
    highlighter.dispose();
  });
  return true;
}
