import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpOwner } from "../src/owners/mcp";

let dir: string;
let cwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-mcp-agent-"));
  cwd = mkdtempSync(join(tmpdir(), "pi-ano-mcp-cwd-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { globalone: { command: "npx", args: ["x"] } } }));
  mkdirSync(join(cwd, ".pi"));
  writeFileSync(join(cwd, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { projectone: { url: "https://mcp.test" } } }));
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

const pi = (commands: string[]) => ({ getCommands: () => commands.map((name) => ({ name })) });

test("MCP servers are listed from Pi and project configs", () => {
  const rows = createMcpOwner(pi(["mcp"]) as never, cwd).rows();
  expect(rows.map((row) => row.label)).toEqual(expect.arrayContaining(["globalone", "projectone"]));
  expect(rows[0]?.value).toBe("2 configured");
  const manage = rows.find((row) => row.id === "mcp:manage");
  expect(manage?.kind).toBe("handoff");
  expect(manage?.command).toBe("/mcp");
});

test("without the adapter the manage row is unavailable, not a dead redirect", () => {
  const rows = createMcpOwner(pi([]) as never, cwd).rows();
  expect(rows.find((row) => row.id === "mcp:manage")?.unavailable).toBeDefined();
});

test("an unreadable config does not break the tab", () => {
  writeFileSync(join(dir, "mcp.json"), "{broken");
  expect(() => createMcpOwner(pi(["mcp"]) as never, cwd).rows()).not.toThrow();
});

test("http servers show only origin and path, never query secrets", () => {
  writeFileSync(join(cwd, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { keyed: { url: "https://user:pw@mcp.example/v1/sse?api_key=SECRET#frag" } } }));
  const row = createMcpOwner(pi([]) as never, cwd).rows().find((entry) => entry.label === "keyed");
  expect(row?.value).toBe("http · https://mcp.example/v1/sse");
  expect(JSON.stringify(row)).not.toContain("SECRET");
  expect(JSON.stringify(row)).not.toContain("pw@");
});

test("an unparseable url is not echoed", () => {
  writeFileSync(join(cwd, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { odd: { url: "not a url?token=SECRET" } } }));
  const row = createMcpOwner(pi([]) as never, cwd).rows().find((entry) => entry.label === "odd");
  expect(JSON.stringify(row)).not.toContain("SECRET");
});

test("config files are not re-read on every render", () => {
  const owner = createMcpOwner(pi([]) as never, cwd);
  expect(owner.rows()[0]?.value).toBe("2 configured");
  writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: {} }));
  expect(owner.rows()[0]?.value).toBe("2 configured");
});

describe("servers as pi-mcp-adapter loads them", () => {
  let home: string;
  const realHome = process.env.HOME;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "pi-ano-mcp-home-"));
    process.env.HOME = home;
  });
  afterEach(() => {
    process.env.HOME = realHome;
    rmSync(home, { recursive: true, force: true });
  });

  test("servers imported from Claude Code are listed under their import", () => {
    writeFileSync(join(dir, "mcp-adapter.json"), JSON.stringify({ imports: ["claude-code"] }));
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { context7: { command: "npx" } } }));
    const row = createMcpOwner(pi([]) as never, cwd).rows().find((entry) => entry.label === "context7");
    expect(row?.group).toBe("Imported (claude-code)");
    expect(row?.value).toBe("stdio · npx");
  });

  test("Pi's enabled:false and a project override both disable a server", () => {
    writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: { globalone: { command: "npx" }, off: { command: "x", enabled: false } } }));
    writeFileSync(join(cwd, ".pi", "mcp-adapter.json"), JSON.stringify({ mcpServers: { globalone: { disabled: true } } }));
    const rows = createMcpOwner(pi([]) as never, cwd).rows();
    const globalone = rows.find((entry) => entry.id === "mcp:globalone");
    expect(globalone?.label).toBe("globalone (disabled)");
    expect(globalone?.group).toBe("Global"); // the override doesn't move it: its definition is global
    expect(globalone?.value).toBe("stdio · npx");
    expect(rows.find((entry) => entry.id === "mcp:off")?.label).toBe("off (disabled)");
  });

  test("the agent dir's mcp.json is Global even though its path contains /.pi/", () => {
    const rows = createMcpOwner(pi([]) as never, cwd).rows();
    expect(rows.find((entry) => entry.label === "globalone")?.group).toBe("Global");
    expect(rows.find((entry) => entry.label === "projectone")?.group).toBe("Project");
  });

  test("the adapter's live status replaces file guesses", () => {
    const rows = createMcpOwner(pi([]) as never, cwd, () => [{ name: "globalone", status: "connected", toolCount: 3 }, { name: "plugin", status: "cached", toolCount: 1, disabled: true }]).rows();
    expect(rows[0]?.value).toBe("2 configured · 1 disabled");
    expect(rows.find((entry) => entry.id === "mcp:globalone")?.value).toBe("connected · 3 tools · stdio · npx");
    expect(rows.find((entry) => entry.id === "mcp:plugin")?.label).toBe("plugin (disabled)");
    expect(rows.some((entry) => entry.label === "projectone")).toBe(false);
  });
});
