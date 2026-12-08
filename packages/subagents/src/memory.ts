import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

/** Notes kept per agent and project; the newest are kept when the file outgrows this. */
const MAX_BYTES = 16384;
/** How much of it a child sees at start. */
const SHOWN = 8000;

export function memoryFile(agentDir: string, workspace: string, agent: string): string {
  const project = createHash("sha256").update(workspace).digest("hex").slice(0, 16);
  return path.join(agentDir, "pi-ano", "subagents", "memory", project, `${agent}.md`);
}

export async function readMemory(file: string): Promise<string> {
  const text = await readFile(file, "utf8").catch(() => "");
  return text.length > SHOWN ? text.slice(-SHOWN) : text;
}

/** System prompt text: what earlier runs of this agent noted, and how to add to it. */
export function memoryPrompt(notes: string): string {
  return `## Your memory\nNotes your earlier runs in this project kept (newest last). They may be stale: check before relying on them.\n\n${notes.trim() || "(none yet)"}\n\nUse \`remember\` for durable facts worth keeping for next time (conventions, pitfalls, where things are), not for progress.`;
}

export async function appendMemory(file: string, note: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const lines = (await readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean);
  lines.push(`- ${new Date().toISOString().slice(0, 10)} ${note.replace(/\s+/g, " ").trim()}`);
  while (lines.length > 1 && Buffer.byteLength(lines.join("\n")) > MAX_BYTES) lines.shift();
  await writeFile(file, `${lines.join("\n")}\n`, { mode: 0o600 });
}

const RememberParams = Type.Object({ text: Type.String({ minLength: 1, maxLength: 1000 }) }, { additionalProperties: false });
export function rememberTool(file: string): ToolDefinition<typeof RememberParams> {
  return {
    name: "remember", label: "Remember",
    description: "Keep a short durable note for your future runs in this project (conventions, pitfalls, locations). Not for progress or results.",
    parameters: RememberParams,
    async execute(_id, args) {
      await appendMemory(file, args.text);
      return { content: [{ type: "text", text: "Noted." }], details: undefined };
    },
  };
}
