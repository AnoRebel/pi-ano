// Adapted from pi-web-search (MIT, Gagan Devagiri): providers/mcp.ts, providers/http.ts (SSE parsing).
import { record } from "./util.js";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
const MAX_REPLY_BYTES = 2 * 1024 * 1024;

/** Payloads of an SSE body in order; bare JSON lines count too (some servers skip `data:`). */
export function sseData(body: string): string[] {
  const payloads: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length) payloads.push(current.join("\n"));
    current = [];
  };
  for (const raw of body.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line) flush();
    else if (line.startsWith("data:")) current.push(line.slice(5).trimStart());
    else if (line.startsWith("{") || line.startsWith("[")) current.push(line);
  }
  flush();
  return payloads;
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export interface McpCallOptions {
  fetcher?: typeof fetch;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/**
 * One streamable-HTTP MCP session: initialize, call one tool, close. Returns the raw tool result.
 * A tool-level error (`isError`) throws with the tool's own text.
 */
export async function mcpCallTool(url: string, tool: string, args: Record<string, unknown>, options: McpCallOptions = {}): Promise<Record<string, unknown>> {
  const fetcher = options.fetcher ?? fetch;
  let session: string | undefined;
  let version: string | undefined;
  let nextId = 0;
  const headers = (): Record<string, string> => ({
    ...options.headers,
    ...(session ? { "mcp-session-id": session } : {}),
    ...(version ? { "mcp-protocol-version": version } : {}),
  });

  const post = async (method: string, params?: Record<string, unknown>, notify = false): Promise<Record<string, unknown> | undefined> => {
    const id = notify ? undefined : ++nextId;
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers() },
      body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, ...(params ? { params } : {}) }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`MCP ${method}: HTTP ${response.status}`);
    }
    session = response.headers.get("mcp-session-id") ?? session;
    if (notify) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
    const text = await response.text();
    if (text.length > MAX_REPLY_BYTES) throw new Error(`MCP ${method}: reply too large`);
    const messages = (response.headers.get("content-type") ?? "").includes("text/event-stream") ? sseData(text).map(parse) : [parse(text)];
    const reply = messages.map(record).find((message) => message?.jsonrpc === "2.0" && message.id === id);
    if (!reply) throw new Error(`MCP ${method}: no reply`);
    const error = record(reply.error);
    if (error) throw new Error(`MCP ${method} failed: ${typeof error.message === "string" ? error.message : "unknown error"}`);
    const result = record(reply.result);
    if (!result) throw new Error(`MCP ${method}: reply had no result`);
    return result;
  };

  try {
    const init = await post("initialize", { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "pi-ano-search", version: "1" } });
    if (typeof init?.protocolVersion === "string") version = init.protocolVersion;
    await post("notifications/initialized", undefined, true);
    const result = (await post("tools/call", { name: tool, arguments: args }))!;
    if (result.isError === true) throw new Error(`MCP tool ${tool} failed: ${textContent(result.content).slice(0, 300) || "no details"}`);
    return result;
  } finally {
    if (session) {
      // Best-effort cleanup that never holds up the answer.
      void fetcher(url, { method: "DELETE", headers: headers(), signal: AbortSignal.timeout(2000) })
        .then((response) => response.body?.cancel())
        .catch(() => {});
    }
  }
}

/** The text blocks of a tools/call content array, joined. */
export function textContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map(record)
    .flatMap((block) => (block?.type === "text" && typeof block.text === "string" ? [block.text] : []))
    .join("\n");
}
