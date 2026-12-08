import { afterEach, beforeEach, expect, test } from "bun:test";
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
