import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { SettingsOwner } from "@anorebel/pi-ano-shared";

interface FoundServer {
  name: string;
  source: string;
  detail: string;
}

/** Origin + path only: query strings, fragments and userinfo often carry API keys. */
const safeUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "invalid url";
  }
};

const parseServers = (path: string): FoundServer[] => {
  if (!existsSync(path)) return [];
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as { mcpServers?: Record<string, unknown> };
    const servers = value.mcpServers;
    if (!servers || typeof servers !== "object") return [];
    return Object.entries(servers).map(([name, config]) => {
      const entry = (config ?? {}) as Record<string, unknown>;
      const detail = typeof entry.url === "string"
        ? `http · ${safeUrl(entry.url)}`
        : typeof entry.command === "string"
          ? `stdio · ${entry.command}`
          : "configured";
      return { name, source: path, detail };
    });
  } catch {
    return [];
  }
};

/** Lists MCP servers from Pi, shared and project configs; /mcp owns edits and sign-in. */
const CACHE_MS = 2000;

export function createMcpOwner(pi: Pick<ExtensionAPI, "getCommands">, cwd: string): SettingsOwner {
  let cache: { at: number; servers: FoundServer[] } | undefined;
  return {
    id: "mcp",
    title: "MCP",
    tabs: ["mcp"],
    rows: () => {
      // ponytail: rows() runs on every render; a short TTL makes one read per hub open. Use mtimes if edits land mid-open.
      if (!cache || Date.now() - cache.at > CACHE_MS) {
        const files = [
          join(getAgentDir(), "mcp.json"),
          join(cwd, ".pi", "mcp.json"),
          join(cwd, ".mcp.json"),
          join(homedir(), ".config", "mcp", "mcp.json"),
        ];
        cache = { at: Date.now(), servers: files.flatMap(parseServers) };
      }
      const servers = cache.servers;
      const hasMcp = pi.getCommands().some((command) => command.name === "mcp");
      const rows = [
        {
          id: "mcp:summary",
          label: "Servers",
          group: "MCP",
          scope: "Owner" as const,
          kind: "readonly" as const,
          value: `${servers.length} configured`,
          help: "Discovered from Pi, project and shared MCP config files.",
        },
        ...servers.map((server) => ({
          id: `mcp:${server.source}:${server.name}`,
          label: server.name,
          group: server.source.includes("/.pi/") ? "Project" : "Global",
          scope: "Owner" as const,
          kind: "readonly" as const,
          value: server.detail,
          help: server.source,
        })),
        {
          id: "mcp:manage",
          label: hasMcp ? "Add, sign in or remove servers" : "MCP adapter not active",
          group: "Actions",
          scope: "Owner" as const,
          kind: hasMcp ? ("handoff" as const) : ("readonly" as const),
          value: hasMcp ? "/mcp" : "unavailable",
          help: hasMcp
            ? "Opens the MCP panel; closes the hub and prepares an empty editor, you press Enter."
            : "Install or enable pi-mcp-adapter; no fallback MCP store is created.",
          ...(hasMcp ? { command: "/mcp" } : { unavailable: "pi-mcp-adapter is not loaded" }),
        },
      ];
      return rows;
    },
  };
}
