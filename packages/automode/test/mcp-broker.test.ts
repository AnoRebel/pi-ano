import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GATE_CONFIG, saveGateConfig } from "../src/config";
import automode from "../src/index";
import { createMcpApprovals, MCP_TOOL_APPROVAL_REQUEST_EVENT, mcpTarget } from "../src/mcp-broker";

/** A request shaped like pi-mcp-adapter's; `answer` is what automode's claim returned, if it claimed. */
const request = (fields: Record<string, unknown>) => {
  const out: { claimed: boolean; answer?: unknown } = { claimed: false };
  return {
    out,
    req: {
      serverName: "nuxt", originalToolName: "search_docs", prefixedToolName: "nuxt_search_docs", args: { q: "x" }, origin: "proxy",
      claim(handler: () => unknown) {
        if (out.claimed) return false;
        out.claimed = true;
        out.answer = handler();
        return true;
      },
      ...fields,
    },
  };
};

test("only the mcp proxy is read as a proxy; every other tool is matched by its own name", () => {
  expect(mcpTarget("mcp", { tool: "nuxt_search_docs", args: { q: "x" }, server: "nuxt" })).toEqual({ via: "proxy", tool: "nuxt_search_docs", server: "nuxt", args: { q: "x" } });
  expect(mcpTarget("mcp", { tool: "t", args: '{"q":"x"}' })).toEqual({ via: "proxy", tool: "t", args: { q: "x" } });
  expect(mcpTarget("mcp", { tool: "t" })).toEqual({ via: "proxy", tool: "t", args: {} });
  expect(mcpTarget("mcp", { search: "x" })).toBeUndefined();
  expect(mcpTarget("mcp", { tool: "t", args: "not json" })).toBeUndefined();
  // a per-server proxy or a toolPrefix "mcp" direct tool: its arguments are never read as another tool's
  expect(mcpTarget("mcp__gw_invoke", { tool: "delete_db", args: { name: "prod" } })).toEqual({ via: "direct", tool: "mcp__gw_invoke", args: { tool: "delete_db", args: { name: "prod" } } });
  expect(mcpTarget("nuxt_search_docs", { q: "x" })).toEqual({ via: "direct", tool: "nuxt_search_docs", args: { q: "x" } });
});

test("one approval never answers a different tool or server (review findings)", () => {
  const approvals = createMcpApprovals();
  // an extension tool approved by name does not cover server "web"'s web_fetch
  approvals.approve("c1", "web_fetch", { url: "u" });
  expect(approvals.handle(request({ serverName: "web", originalToolName: "web_fetch", prefixedToolName: "web_web_fetch", args: { url: "u" }, origin: "direct" }).req)).toBe(false);
  // a per-server proxy call does not cover the same tool on another server
  approvals.approve("c2", "mcp__a", { tool: "delete", args: { id: 1 } });
  expect(approvals.handle(request({ serverName: "b", originalToolName: "delete", prefixedToolName: "b_delete", args: { id: 1 }, origin: "proxy" }).req)).toBe(false);
  // a direct tool's arguments shaped like a proxy call cover nothing
  approvals.approve("c3", "mcp__gw_invoke", { tool: "delete_db", args: { name: "prod" } });
  expect(approvals.handle(request({ serverName: "db", originalToolName: "delete_db", prefixedToolName: "db_delete_db", args: { name: "prod" }, origin: "proxy" }).req)).toBe(false);
  // a bare tool name through the proxy only counts with its server named, or as the unique prefixed name
  approvals.approve("c4", "mcp", { tool: "delete", args: { id: 1 } });
  expect(approvals.handle(request({ serverName: "b", originalToolName: "delete", prefixedToolName: "b_delete", args: { id: 1 } }).req)).toBe(false);
  approvals.approve("c5", "mcp", { tool: "delete", server: "b", args: { id: 1 } });
  expect(approvals.handle(request({ serverName: "a", originalToolName: "delete", prefixedToolName: "a_delete", args: { id: 1 } }).req)).toBe(false);
  expect(approvals.handle(request({ serverName: "b", originalToolName: "delete", prefixedToolName: "b_delete", args: { id: 1 } }).req)).toBe(true);
  // with toolPrefix "none" the prefixed name is bare, so it needs the server too
  approvals.approve("c6", "mcp", { tool: "drop", args: {} });
  expect(approvals.handle(request({ serverName: "b", originalToolName: "drop", prefixedToolName: "drop", args: {} }).req)).toBe(false);
  // a direct approval does not answer a proxy request, or the reverse
  approvals.approve("c7", "nuxt_search_docs", { q: "x" });
  expect(approvals.handle(request({ origin: "proxy" }).req)).toBe(false);
  expect(approvals.handle(request({ origin: "direct" }).req)).toBe(true);
});

test("only the exact call a person approved is answered, once", () => {
  const approvals = createMcpApprovals();
  approvals.approve("call-1", "mcp", { tool: "nuxt_search_docs", args: { q: "x", n: 1 } });
  // different arguments, a different tool, or a UI/script origin are left to the adapter
  for (const fields of [{ args: { q: "y", n: 1 } }, { prefixedToolName: "other", originalToolName: "other" }, { origin: "iframe", args: { n: 1, q: "x" } }, { origin: "script", args: { n: 1, q: "x" } }]) {
    const { out, req } = request(fields);
    expect(approvals.handle(req)).toBe(false);
    expect(out.claimed).toBe(false);
  }
  // key order does not matter; the approval is spent
  const first = request({ args: { n: 1, q: "x" } });
  expect(approvals.handle(first.req)).toBe(true);
  expect(first.out.answer).toBe("allow_once");
  const again = request({ args: { n: 1, q: "x" } });
  expect(approvals.handle(again.req)).toBe(false);
});

test("a named server must match, and finished or expired approvals are gone", () => {
  let now = 0;
  const approvals = createMcpApprovals(() => now);
  approvals.approve("call-1", "mcp", { tool: "search_docs", server: "github", args: { q: "x" } });

  expect(approvals.handle(request({}).req)).toBe(false);
  approvals.finish("call-1");
  expect(approvals.size()).toBe(0);
  approvals.approve("call-2", "nuxt_search_docs", { q: "x" });
  now = 2 * 60_000;
  expect(approvals.handle(request({ origin: "direct" }).req)).toBe(false);
  expect(approvals.size()).toBe(0);
});

test("a broker request that is malformed is ignored", () => {
  const approvals = createMcpApprovals();
  approvals.approve("call-1", "mcp", { tool: "t" });
  expect(approvals.handle(undefined as never)).toBe(false);
  expect(approvals.handle({ origin: "proxy", prefixedToolName: "t", args: {} })).toBe(false);
});

describe_through_automode();

function describe_through_automode() {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pi-ano-automode-mcp-"));
    process.env.PI_CODING_AGENT_DIR = dir;
  });
  afterEach(() => {
    delete process.env.PI_CODING_AGENT_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  const host = () => {
    const handlers = new Map<string, Function[]>();
    const listeners = new Map<string, Function[]>();
    const dialogs: ((value: unknown) => void)[] = [];
    const pi: any = {
      on: (name: string, handler: Function) => { handlers.set(name, [...(handlers.get(name) ?? []), handler]); return () => {}; },
      events: {
        on: (name: string, handler: Function) => { listeners.set(name, [...(listeners.get(name) ?? []), handler]); return () => {}; },
        emit: (name: string, data: unknown) => { for (const handler of listeners.get(name) ?? []) handler(data); },
      },
      registerCommand() {},
      registerShortcut() {},
    };
    const ctx: any = {
      hasUI: true, mode: "tui", cwd: "/work/project",
      ui: { notify() {}, confirm: async () => true, custom: () => new Promise((resolve) => dialogs.push(resolve)), setStatus() {} },
      sessionManager: { getSessionId: () => "session-1" },
      modelRegistry: { find: () => undefined },
    };
    return { pi, handlers, ctx, dialogs };
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("automode answers the adapter only after a person approved that call in its dialog", async () => {
    saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
    const { pi, handlers, ctx, dialogs } = host();
    automode(pi);
    await handlers.get("session_start")![0]!({}, ctx);
    const call = { toolCallId: "call-1", toolName: "mcp", input: { tool: "nuxt_search_docs", args: { q: "x" } } };

    // before any approval the adapter's own check decides
    const early = request({});
    pi.events.emit(MCP_TOOL_APPROVAL_REQUEST_EVENT, early.req);
    expect(early.out.claimed).toBe(false);

    const pending = handlers.get("tool_call")![0]!(call, ctx);
    await tick();
    dialogs[0]!({ allow: true });
    expect(await pending).toBeUndefined();
    const asked = request({});
    pi.events.emit(MCP_TOOL_APPROVAL_REQUEST_EVENT, asked.req);
    expect(asked.out.answer).toBe("allow_once");

    // a declined call never reaches the adapter, and leaves nothing to claim
    const declined = handlers.get("tool_call")![0]!({ ...call, toolCallId: "call-2" }, ctx);
    await tick();
    dialogs[1]!(undefined);
    expect(await declined).toMatchObject({ block: true });
    const after = request({});
    pi.events.emit(MCP_TOOL_APPROVAL_REQUEST_EVENT, after.req);
    expect(after.out.claimed).toBe(false);
  });

  test("calls automode allows without asking are still checked by the adapter", async () => {
    saveGateConfig({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" });
    const { pi, handlers, ctx, dialogs } = host();
    automode(pi);
    await handlers.get("session_start")![0]!({}, ctx);
    const call = { toolCallId: "call-1", toolName: "mcp", input: { tool: "nuxt_search_docs", args: { q: "x" } } };
    const pending = handlers.get("tool_call")![0]!(call, ctx);
    await tick();
    dialogs[0]!({ allow: true, remember: true });
    await pending;
    pi.events.emit(MCP_TOOL_APPROVAL_REQUEST_EVENT, request({}).req);
    await handlers.get("tool_execution_end")![0]!({ toolCallId: "call-1" });
    // the remembered grant lets the next identical call through automode without a dialog...
    expect(await handlers.get("tool_call")![0]!({ ...call, toolCallId: "call-2" }, ctx)).toBeUndefined();
    expect(dialogs).toHaveLength(1);
    // ...so no person approved it just now, and the adapter keeps its own say
    const next = request({});
    pi.events.emit(MCP_TOOL_APPROVAL_REQUEST_EVENT, next.req);
    expect(next.out.claimed).toBe(false);
  });
}

test("a __proto__ key cannot hide values from the approval dialog", async () => {
  const { freezeArgs } = await import("../src/freeze");
  const hidden = freezeArgs("some_tool", JSON.parse('{"opts":{"__proto__":{"recursive":true}}}'));
  expect(hidden.ok).toBe(false);
  expect(freezeArgs("some_tool", { opts: { recursive: true } }).ok).toBe(true);
});
