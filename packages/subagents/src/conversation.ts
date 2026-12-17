// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { open } from "node:fs/promises";

const PAGE_BYTES = 65536;
export interface ConversationMessage { offset: number; label: string; text: string; tool: boolean }
/** A finalized SDK message as stored (unsanitized): the conversation viewer draws it with Pi's own components. */
export interface ConversationEntry { offset: number; message: Record<string, unknown> }
export interface ConversationPage { messages: ConversationMessage[]; entries: ConversationEntry[]; before?: number; omitted: boolean }

/**
 * In-process sub-agent sessions by transcript path, so a viewer can follow streaming messages and
 * running tools. Detached runs (another process) have none: the viewer reads the transcript only.
 */
export interface LiveSession {
  subscribe(listener: (event: { type: string; [key: string]: unknown }) => void): () => void;
  getToolDefinition?(name: string): unknown;
}
const live = new Map<string, LiveSession>();
export function registerLiveSession(file: string, session: LiveSession): () => void {
  live.set(file, session);
  return () => { if (live.get(file) === session) live.delete(file); };
}
export function liveSession(file: string | undefined): LiveSession | undefined { return file ? live.get(file) : undefined; }
export function conversationText(value: string, max = 16384): string {
  const safe = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
  return safe.length > max ? `${safe.slice(0, max)}\n[message clipped; original available in Details]` : safe;
}
/** On-demand bounded pages of finalized SDK messages, not execution authority. */
export async function readConversation(path: string, before?: number): Promise<ConversationPage> {
  const file = await open(path, "r");
  try {
    const size = (await file.stat()).size;
    const end = Math.min(size, before ?? size), start = Math.max(0, end - PAGE_BYTES);
    const bytes = Buffer.alloc(end - start);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, start);
    const data = bytes.subarray(0, bytesRead);
    let from = start ? data.indexOf(0x0a) + 1 : 0;
    if (start && from === 0) return { messages: [], entries: [], before: start, omitted: true };
    const cursor = start + from;
    const messages: ConversationMessage[] = [];
    const entries: ConversationEntry[] = [];
    let invalid = false;
    while (from < data.length) {
      const next = data.indexOf(0x0a, from);
      if (next < 0) break; // Incomplete writer tail is not a finalized message.
      const offset = start + from;
      try {
        const entry = JSON.parse(data.subarray(from, next).toString("utf8"));
        const message = entry.type === "message" ? entry.message : undefined;
        const role = message?.role;
        if (message && typeof message === "object") entries.push({ offset, message });
        else if (entry.type === "compaction" && typeof entry.summary === "string") {
          entries.push({ offset, message: { role: "compactionSummary", summary: entry.summary, tokensBefore: entry.tokensBefore ?? 0, timestamp: Date.parse(entry.timestamp) || 0 } });
        }
        if (["user", "assistant", "toolResult"].includes(role)) {
          const parts: string[] = [];
          for (const block of Array.isArray(message.content) ? message.content : [{ type: "text", text: message.content }]) {
            if (block?.type === "text" && typeof block.text === "string") parts.push(conversationText(block.text));
            else if (block?.type === "toolCall") parts.push(`Tool · ${conversationText(String(block.name), 80)}\n${conversationText(JSON.stringify(block.arguments ?? {}), 8192)}`);
          }
          if (parts.length) messages.push({ offset, label: role === "user" ? "Instruction" : role === "assistant" ? "Sub-agent" : `Tool output · ${conversationText(message.toolName ?? "tool", 80)}`,
            text: conversationText(parts.join("\n\n")), tool: role === "toolResult" || (Array.isArray(message.content) && message.content.some((block: { type?: string }) => block?.type === "toolCall")) });
        }
      } catch { invalid = true; /* Torn/invalid entries never become terminal controls. */ }
      from = next + 1;
    }
    if (!messages.length) {
      // Never advertise the window end as an older page; that loops the same empty slice.
      return { messages: [], entries: entries.slice(-256), ...(start > 0 ? { before: start } : {}), omitted: start > 0 || invalid || from < data.length };
    }
    const retained = messages.slice(-128);
    const previous = retained.length < messages.length ? retained[0]!.offset : cursor;
    return { messages: retained, entries: entries.filter(entry => entry.offset >= (retained[0]?.offset ?? 0)), ...(previous ? { before: previous } : {}), omitted: start > 0 || retained.length < messages.length || invalid || from < data.length };
  } finally { await file.close(); }
}
