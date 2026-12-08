import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { SettingsOwner, SettingsRow } from "@anorebel/pi-ano-shared";
import { MCP_TOGGLE } from "../providers.js";

interface FoundServer {
  name: string;
  source: string;
  detail: string;
  disabled: boolean;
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
      return { name, source: path, detail, disabled: entry.disabled === true };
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
      const commands = pi.getCommands();
      const hasMcp = commands.some((command) => command.name === "mcp");
      const hasAdapter = commands.some((command) => command.name === "mcp-adapter");
      const rows: SettingsRow[] = [
        {
          id: "mcp:summary",
          label: "Servers",
          group: "MCP",
          scope: "Owner" as const,
          kind: "readonly" as const,
          value: servers.length ? `${servers.length} configured` : "none configured",
          help: "Discovered from Pi, project and shared MCP config files.",
          changeHint: hasMcp ? "Add or remove servers with /mcp (the last row)." : "Add servers to an MCP config file; pi-mcp-adapter loads them.",
        },
        // The hub never writes MCP config: pi-mcp-adapter owns it. Enable/disable is prepared as its command.
        ...servers.map((server): SettingsRow => {
          const command = `/mcp-adapter ${server.disabled ? "enable" : "disable"} ${server.name}`;
          const base = {
            id: `mcp:${server.source}:${server.name}`,
            label: `${server.name}${server.disabled ? " (disabled)" : ""}`,
            group: server.source.includes("/.pi/") ? "Project" : "Global",
            scope: "Owner" as const,
            value: server.detail,
          };
          return hasAdapter && MCP_TOGGLE.test(command)
            ? { ...base, kind: "handoff", command, help: `${server.source}. Enter prepares ${command} (pi-mcp-adapter writes the change; /reload applies it).` }
            : { ...base, kind: "readonly", help: server.source,
                changeHint: hasAdapter ? `Run /mcp-adapter ${server.disabled ? "enable" : "disable"} with this server's name, or edit ${server.source}.` : `pi-mcp-adapter owns this config and is not loaded; edit ${server.source} to change it.` };
        }),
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
          ...(hasMcp ? {} : { changeHint: "Install or enable pi-mcp-adapter to manage servers." }),
          ...(hasMcp ? { command: "/mcp" } : { unavailable: "pi-mcp-adapter is not loaded" }),
        },
      ];
      return rows;
    },
  };
}
