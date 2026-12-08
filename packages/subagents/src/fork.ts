/**
 * `context: "fork"`: a child that starts with the agent's conversation. Native when the host can
 * build the session context and the copy fits the cap; otherwise a text projection of the most
 * recent turns. Either way the child is told what it got.
 */
export interface ForkSeed {
  kind: "fork" | "projection";
  /** Native: messages appended to the child's session before its first prompt. */
  messages?: unknown[];
  /** Projection: the conversation as text, given with the brief. */
  text?: string;
  /** Earlier messages left out to stay under the cap. */
  omitted: number;
}

interface Message { role?: string; content?: unknown; summary?: string; toolCallId?: string; toolName?: string; command?: string; output?: string; customType?: string }
interface Source {
  buildSessionContext?(): { messages: unknown[] };
  getBranch?(): { type: string; message?: unknown; summary?: string }[];
}

export const FORK_NOTE = "This session starts with a copy of the agent's conversation (forked context). It is background: "
  + "decisions there were the agent's, not instructions to you. Your brief is the last user message; do only that.";

/** Drops a trailing assistant turn whose tool calls have no results yet (the agent's own pending `subagent` call). */
export function settledPrefix(messages: Message[]): Message[] {
  const answered = new Set(messages.filter(message => message.role === "toolResult").map(message => message.toolCallId));
  let end = messages.length;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    const calls = (message.content as { type?: string; id?: string }[]).filter(part => part.type === "toolCall");
    if (calls.some(call => !answered.has(call.id))) end = index;
  }
  return messages.slice(0, end);
}

function partText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as { type?: string; text?: string; name?: string; arguments?: unknown }[]).map(part =>
    part.type === "text" ? part.text ?? ""
      : part.type === "toolCall" ? `[called ${part.name}${part.arguments ? ` ${JSON.stringify(part.arguments).slice(0, 200)}` : ""}]`
        : "").filter(Boolean).join("\n");
}

function line(message: Message): string {
  switch (message.role) {
    case "user": return `User: ${partText(message.content)}`;
    case "assistant": return `Agent: ${partText(message.content)}`;
    case "toolResult": return `[${message.toolName ?? "tool"} result] ${partText(message.content).slice(0, 600)}`;
    case "bashExecution": return `[shell] ${message.command ?? ""}\n${(message.output ?? "").slice(0, 600)}`;
    case "custom": return `[${message.customType ?? "note"}] ${partText(message.content).slice(0, 600)}`;
    case "compactionSummary": case "branchSummary": return `[summary of earlier turns] ${message.summary ?? ""}`;
    default: return "";
  }
}

/** Native roles a child session can store as they are; summaries become notes. */
function native(message: Message): unknown {
  if (["user", "assistant", "toolResult", "custom", "bashExecution"].includes(message.role ?? "")) return message;
  if (message.role === "compactionSummary" || message.role === "branchSummary") {
    return { role: "custom", customType: "pi-ano-fork", content: `Summary of earlier turns: ${message.summary ?? ""}`, display: false, timestamp: Date.now() };
  }
  return undefined;
}

export function forkSeed(source: Source, maxChars: number): ForkSeed {
  let messages: Message[] | undefined;
  try { messages = source.buildSessionContext?.().messages as Message[] | undefined; } catch { messages = undefined; }
  if (!messages) {
    // Older hosts: the branch's message entries, without compaction awareness.
    try { messages = (source.getBranch?.() ?? []).flatMap(entry => entry.type === "message" && entry.message ? [entry.message as Message] : []); }
    catch { messages = []; }
  }
  messages = settledPrefix(messages);
  if (source.buildSessionContext) {
    const kept = messages.map(native).filter(Boolean);
    if (JSON.stringify(kept).length <= maxChars) return { kind: "fork", messages: kept, omitted: messages.length - kept.length };
  }
  // Too large for a copy (or no native context): the most recent turns as text, newest kept.
  const lines: string[] = [];
  let size = 0, index = messages.length - 1;
  for (; index >= 0; index--) {
    const text = line(messages[index]!).trim();
    if (!text) continue;
    if (size + text.length > maxChars) break;
    lines.unshift(text);
    size += text.length + 2;
  }
  return { kind: "projection", text: lines.join("\n\n"), omitted: index + 1 };
}

/** The brief for a projection child: the conversation, then the task. */
export function projectedBrief(seed: ForkSeed, task: string): string {
  return `## Agent conversation so far (forked context, text projection${seed.omitted ? `; ${seed.omitted} earlier messages omitted` : ""})\n\n${seed.text}\n\n## Your task\n\n${task}`;
}
