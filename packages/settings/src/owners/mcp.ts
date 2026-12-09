import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { SettingsOwner, SettingsRow } from "@anorebel/pi-ano-shared";
import { MCP_TOGGLE } from "../providers.js";

/** pi-mcp-adapter's versioned status channel (docs/extension-api.md, "Runtime status snapshots"). */
export const MCP_STATUS_EVENT = "pi-mcp-adapter/status/v1";

export interface McpStatusServer {
  name: string;
  status: string;
  toolCount?: number;
  disabled?: boolean;
}

interface FoundServer {
  name: string;
  source: string;
  group: string;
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

const readJson = (path: string): Record<string, unknown> | undefined => {
  if (!existsSync(path)) return undefined;
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

/** Host formats differ only in the key holding the servers: mcpServers, servers (VS Code), mcp (OpenCode). */
const serverMap = (file: Record<string, unknown>): Record<string, unknown> => {
  for (const key of ["mcpServers", "mcp-servers", "servers", "mcp"]) {
    const value = file[key];
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  }
  return {};
};

const describe = (entry: Record<string, unknown>): string | undefined => {
  if (typeof entry.url === "string") return `http · ${safeUrl(entry.url)}`;
  const command = Array.isArray(entry.command) ? entry.command[0] : entry.command;
  return typeof command === "string" ? `stdio · ${command}` : undefined;
};

/** The adapter's compatibility imports (config.ts IMPORT_PATHS); Codex TOML is not parsed here. */
const importPaths = (kind: string, cwd: string, home: string): string[] => {
  switch (kind) {
    case "claude-code": return [join(home, ".claude", "mcp.json"), join(home, ".claude.json"), join(home, ".claude", "claude_desktop_config.json")];
    case "claude-desktop": return [join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")];
    case "cursor": return [join(home, ".cursor", "mcp.json")];
    case "windsurf": return [join(home, ".windsurf", "mcp.json")];
    case "opencode": return [join(home, ".config", "opencode", "opencode.json"), join(cwd, "opencode.json")];
    case "vscode": return [join(cwd, ".vscode", "mcp.json")];
    default: return [];
  }
};

/**
 * Servers as pi-mcp-adapter would load them, lowest precedence first (docs/configuration.md):
 * imports, shared global files, Pi's mcp.json, the adapter's own files, then the project's.
 * A later file's entry merges over an earlier one, so a bare `{ "disabled": true }` override works.
 */
export function discoverServers(cwd: string, home = homedir()): FoundServer[] {
  const agentDir = getAgentDir();
  const layers: Array<{ path: string; group: string }> = [];
  const adapterFiles = [join(agentDir, "mcp-adapter.json"), join(cwd, ".pi", "mcp-adapter.json")];
  for (const file of adapterFiles) {
    const imports = readJson(file)?.imports;
    if (Array.isArray(imports)) {
      for (const kind of imports) if (typeof kind === "string") for (const path of importPaths(kind, cwd, home)) layers.push({ path, group: `Imported (${kind})` });
    }
  }
  layers.push(
    ...[join(home, ".config", "mcp", "mcp.json"), join(home, ".agents", "mcp.json"), join(home, ".agents", "mcp", "mcp.json"), join(agentDir, "mcp.json"), adapterFiles[0]!].map((path) => ({ path, group: "Global" })),
    ...[join(cwd, ".mcp.json"), join(cwd, ".pi", "mcp.json"), adapterFiles[1]!].map((path) => ({ path, group: "Project" })),
  );
  const found = new Map<string, FoundServer>();
  for (const layer of layers) {
    const file = readJson(layer.path);
    if (!file) continue;
    for (const [name, config] of Object.entries(serverMap(file))) {
      const entry = (config ?? {}) as Record<string, unknown>;
      const previous = found.get(name);
      const detail = describe(entry);
      const disabled = entry.disabled === true || entry.enabled === false;
      const reenabled = entry.disabled === false || entry.enabled === true;
      found.set(name, {
        name,
        source: detail || !previous ? layer.path : previous.source,
        group: detail || !previous ? layer.group : previous.group,
        detail: detail ?? previous?.detail ?? "configured",
        disabled: disabled || (!reenabled && (previous?.disabled ?? false)),
      });
    }
  }
  return [...found.values()];
}

/** Lists MCP servers; the adapter's live status wins over config files. /mcp owns edits and sign-in. */
const CACHE_MS = 2000;

export function createMcpOwner(pi: Pick<ExtensionAPI, "getCommands">, cwd: string, status: () => readonly McpStatusServer[] | undefined = () => undefined, home = homedir()): SettingsOwner {
  let cache: { at: number; servers: FoundServer[] } | undefined;
  return {
    id: "mcp",
    title: "MCP",
    tabs: ["mcp"],
    rows: () => {
      // ponytail: rows() runs on every render; a short TTL makes one read per hub open. Use mtimes if edits land mid-open.
      if (!cache || Date.now() - cache.at > CACHE_MS) cache = { at: Date.now(), servers: discoverServers(cwd, home) };
      const files = new Map(cache.servers.map((server) => [server.name, server]));
      const live = status();
      const servers: FoundServer[] = live?.length
        ? live.map((server) => {
            const file = files.get(server.name);
            const tools = typeof server.toolCount === "number" ? ` · ${server.toolCount} tool${server.toolCount === 1 ? "" : "s"}` : "";
            return {
              name: server.name,
              source: file?.source ?? "pi-mcp-adapter",
              group: file?.group ?? "Servers",
              detail: `${server.status}${tools}${file ? ` · ${file.detail}` : ""}`,
              disabled: server.disabled === true,
            };
          })
        : cache.servers;
      const commands = pi.getCommands();
      const hasMcp = commands.some((command) => command.name === "mcp");
      const hasAdapter = commands.some((command) => command.name === "mcp-adapter");
      const enabled = servers.filter((server) => !server.disabled).length;
      const rows: SettingsRow[] = [
        {
          id: "mcp:summary",
          label: "Servers",
          group: "MCP",
          scope: "Owner" as const,
          kind: "readonly" as const,
          value: servers.length ? `${servers.length} configured${enabled < servers.length ? ` · ${servers.length - enabled} disabled` : ""}` : "none configured",
          help: live?.length ? "Live status from pi-mcp-adapter; servers start on first use." : "Read from the config files pi-mcp-adapter loads, including its imports.",
          changeHint: hasMcp ? "Add or remove servers with /mcp (the last row)." : "Add servers to an MCP config file; pi-mcp-adapter loads them.",
        },
        // The hub never writes MCP config: pi-mcp-adapter owns it. Enable/disable is prepared as its command.
        ...servers.map((server): SettingsRow => {
          const command = `/mcp-adapter ${server.disabled ? "enable" : "disable"} ${server.name}`;
          const base = {
            id: `mcp:${server.name}`,
            label: `${server.name}${server.disabled ? " (disabled)" : ""}`,
            group: server.group,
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
