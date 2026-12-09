// Adapted from pi-slate (MIT, Gagan Devagiri)
import type { ToolInfo } from "@earendil-works/pi-coding-agent";

/**
 * The MCP server behind a tool, or undefined for a non-MCP tool. Pi's MCP adapter puts its tools
 * in an `mcp__*` namespace whose first alias is the server name; without one, the
 * `mcp__<server>__<tool>` name is split instead.
 */
export function mcpServer(toolName: string, tools: () => readonly Pick<ToolInfo, "name" | "namespace">[]): string | undefined {
  if (!toolName.startsWith("mcp__")) return undefined;
  const namespace = tools().find((tool) => tool.name === toolName)?.namespace;
  const alias = namespace?.name.startsWith("mcp__") ? namespace.aliases?.[0] : undefined;
  return alias ?? toolName.split("__")[1] ?? undefined;
}

/**
 * The server and tool an MCP call reaches. pi-mcp-adapter routes most calls through its `mcp`
 * proxy (`{ tool, server? }`) or a per-server `mcp__<server>` proxy (`{ tool }`); search, list and
 * describe calls read its cache and are not server calls.
 */
export function mcpCall(toolName: string, args: unknown, tools: () => readonly Pick<ToolInfo, "name" | "namespace">[]): { server: string; tool: string } | undefined {
  const input = (args && typeof args === "object" ? args : {}) as { tool?: unknown; server?: unknown };
  const called = typeof input.tool === "string" ? input.tool : undefined;
  if (toolName === "mcp") return called ? { server: typeof input.server === "string" ? input.server : "mcp", tool: called } : undefined;
  const server = mcpServer(toolName, tools);
  if (!server) return undefined;
  return { server, tool: called ?? (toolName.split("__").slice(2).join("__") || toolName) };
}

/** Display-only text must never inject terminal sequences or extra rows. */
const clean = (value: string): string => value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim().slice(0, 64);

/** Running MCP calls, in start order, as `server·tool` labels. */
export class McpActivity {
  private readonly calls = new Map<string, string>();

  start(id: string, server: string, tool: string): void {
    this.calls.set(id, `${clean(server)}·${clean(tool)}`);
  }

  /** True when the id was a tracked MCP call. */
  end(id: string): boolean {
    return this.calls.delete(id);
  }

  running(): string[] {
    return [...this.calls.values()];
  }

  /** `MCP github·search_issues`, `MCP github·search_issues +2`, or "" when idle. */
  label(): string {
    const [first, ...rest] = this.running();
    if (!first) return "";
    return `MCP ${first}${rest.length ? ` +${rest.length}` : ""}`;
  }

  reset(): void {
    this.calls.clear();
  }
}
