/**
 * Answers pi-mcp-adapter's approval broker (docs/tools.md, "Tool Approval") so one MCP call is not
 * approved twice: once in automode's dialog and again in the adapter's.
 *
 * Safety: automode answers "allow_once" only for the exact call (tool name and arguments) a person
 * just approved in automode's own dialog, and each approval is used once. Everything else (calls
 * automode allowed by itself, MCP UI and script calls, anything that doesn't match) is not claimed,
 * so the adapter's own approvals and `approveTools` setting decide as before.
 */
export const MCP_TOOL_APPROVAL_REQUEST_EVENT = "pi-mcp-adapter:tool-approval-request";

/** The fields of the adapter's request this module reads. */
export interface McpApprovalRequest {
  serverName?: unknown;
  originalToolName?: unknown;
  prefixedToolName?: unknown;
  args?: unknown;
  origin?: unknown;
  claim?: unknown;
}

interface Approved {
  toolCallId: string;
  /** "proxy": a call through the `mcp` tool; "direct": a tool the adapter registered under its own name. */
  via: "proxy" | "direct";
  tool: string;
  server?: string;
  args: string;
  expires: number;
}

/** JSON with sorted keys, so key order never decides a match. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner);

/** The adapter's normalizeToolArguments: missing or empty → {}, a JSON string → its object. */
const normalize = (value: unknown): Record<string, unknown> | undefined => {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value.trim()) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  }
  return typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
};

/**
 * The MCP tool and arguments a model tool call reaches, or undefined when it reaches none.
 * Only the `mcp` proxy is read as a proxy; any other name (including `mcp__…` names, which may be
 * per-server proxies or direct tools under `toolPrefix: "mcp"`) is matched as a direct tool by its exact
 * registered name, so its arguments are never reinterpreted as another tool's.
 */
export function mcpTarget(toolName: string, input: unknown): { via: "proxy" | "direct"; tool: string; server?: string; args: Record<string, unknown> } | undefined {
  const params = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (toolName === "mcp") {
    if (typeof params.tool !== "string") return undefined;
    const args = normalize(params.args);
    if (!args) return undefined;
    return { via: "proxy", tool: params.tool, ...(typeof params.server === "string" ? { server: params.server } : {}), args };
  }
  return { via: "direct", tool: toolName, args: params };
}

// The adapter asks while the approved call runs: right after the dialog, or once a lazy server has started.
const TTL_MS = 2 * 60_000;

export function createMcpApprovals(now: () => number = Date.now) {
  const approved: Approved[] = [];
  const prune = () => {
    const at = now();
    for (let index = approved.length - 1; index >= 0; index--) if (approved[index]!.expires <= at) approved.splice(index, 1);
  };
  return {
    /** Remembers a call a person approved in automode's dialog. */
    approve(toolCallId: string, toolName: string, input: unknown): void {
      const target = mcpTarget(toolName, input);
      if (!target) return;
      prune();
      approved.push({ toolCallId, via: target.via, tool: target.tool, ...(target.server ? { server: target.server } : {}), args: stable(target.args), expires: now() + TTL_MS });
    },
    /** The call finished (or was blocked): its approval can no longer be used. */
    finish(toolCallId: string): void {
      for (let index = approved.length - 1; index >= 0; index--) if (approved[index]!.toolCallId === toolCallId) approved.splice(index, 1);
    },
    clear(): void {
      approved.length = 0;
    },
    /** Claims the adapter's request when it is a call a person just approved; otherwise leaves it alone. */
    handle(request: McpApprovalRequest): boolean {
      if (!request || typeof request !== "object" || typeof request.claim !== "function") return false;
      // MCP UI windows and other extensions' scripts never went through automode's dialog
      if (request.origin !== "proxy" && request.origin !== "direct") return false;
      const prefixed = typeof request.prefixedToolName === "string" ? request.prefixedToolName : undefined;
      const original = typeof request.originalToolName === "string" ? request.originalToolName : undefined;
      const args = normalize(request.args);
      if (!prefixed || !args) return false;
      prune();
      const key = stable(args);
      const index = approved.findIndex((entry) => {
        if (entry.args !== key || entry.via !== request.origin) return false;
        // a direct tool is the registered Pi tool: its exact name already names the server
        if (entry.via === "direct") return entry.tool === prefixed;
        // through the proxy: the unique prefixed name, or the server's own tool name with that server named
        if (entry.server !== undefined && entry.server !== request.serverName) return false;
        // (with toolPrefix "none" the prefixed name is the bare tool name, so the server must be named)
        if (entry.server === undefined && prefixed === original) return false;
        return entry.tool === prefixed || (entry.server !== undefined && entry.tool === original);
      });
      if (index < 0) return false;
      const claimed = (request.claim as (handler: () => "allow_once") => boolean)(() => "allow_once");
      // used once, whether or not another broker claimed first
      approved.splice(index, 1);
      return claimed;
    },
    size: () => approved.length,
  };
}
