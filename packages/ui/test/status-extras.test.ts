import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { estimateAssistantTokens, TokenRateTracker } from "../src/token-rate";
import { McpActivity, mcpCall, mcpServer } from "../src/mcp-activity";
import { createImageTokens, findEditor, patchEditor, type TokenEditor } from "../src/input/image-tokens";
import { DEFAULT_UI_CONFIG, parseUiConfig } from "../src/config";
import { createUiOwner } from "../src/settings";
import ui from "../src/extension";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-ui-extras-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

test("token rate counts streamed characters over active time", () => {
  let now = 0;
  const rate = new TokenRateTracker(() => now);
  rate.startMessage();
  now = 1000;
  rate.observePartial(estimateAssistantTokens({ content: [{ type: "text", text: "x".repeat(200) }] }));
  now = 2000;
  rate.observePartial(estimateAssistantTokens({ content: [{ type: "text", text: "x".repeat(400) }] }));
  // 100 tokens (400 chars / 4) over the 1 s between samples
  expect(Math.round(rate.rate())).toBe(100);
  rate.endMessage();
  expect(rate.rate()).toBeGreaterThan(0);
});

test("MCP tools resolve to their server; the label lists running calls", () => {
  const tools = () => [{ name: "mcp__gh__search_issues", namespace: { name: "mcp__gh", aliases: ["github"] } }] as never;
  expect(mcpServer("mcp__gh__search_issues", tools)).toBe("github");
  expect(mcpServer("mcp__linear__list", () => [])).toBe("linear");
  expect(mcpServer("read", tools)).toBeUndefined();
  const activity = new McpActivity();
  activity.start("1", "github", "search_issues");
  activity.start("2", "linear", "list");
  expect(activity.label()).toBe("MCP github·search_issues +1");
  activity.end("1");
  activity.end("2");
  expect(activity.label()).toBe("");
});

test("calls through pi-mcp-adapter's proxies name the server and tool; cache lookups don't count", () => {
  expect(mcpCall("mcp", { tool: "chrome_devtools_take_screenshot", server: "chrome-devtools" }, () => [])).toEqual({ server: "chrome-devtools", tool: "chrome_devtools_take_screenshot" });
  expect(mcpCall("mcp", { tool: "nuxt_search" }, () => [])).toEqual({ server: "mcp", tool: "nuxt_search" });
  expect(mcpCall("mcp", { search: "screenshot" }, () => [])).toBeUndefined();
  expect(mcpCall("mcp__nuxt", { tool: "search_docs", args: {} }, () => [])).toEqual({ server: "nuxt", tool: "search_docs" });
  expect(mcpCall("mcp__gh__search_issues", {}, () => [])).toEqual({ server: "gh", tool: "search_issues" });
  expect(mcpCall("read", { tool: "x" }, () => [])).toBeUndefined();
});

test("feature toggles default on and are validated", () => {
  expect(DEFAULT_UI_CONFIG).toMatchObject({ toolCards: true, imageTokens: true, tokenRate: true, mcpActivity: true });
  expect(parseUiConfig({ tokenRate: false }).tokenRate).toBe(false);
  expect(() => parseUiConfig({ mcpActivity: "yes" })).toThrow(/mcpActivity/);
  let written: any;
  const owner = createUiOwner(() => DEFAULT_UI_CONFIG, (next) => { written = next; });
  expect(owner.rows().find((row) => row.id === "ui:tokenRate")?.kind).toBe("toggle");
  owner.set?.("ui:tokenRate", false);
  expect(written).toMatchObject({ tokenRate: false, toolCards: true });
});

/** A one-line editor with Pi's method names. */
function fakeEditor(): TokenEditor & { text: string; col: number } {
  const editor = {
    text: "",
    col: 0,
    getText: () => editor.text,
    getCursor: () => ({ line: 0, col: editor.col }),
    setText(text: string) { editor.text = text; editor.col = text.length; },
    insertTextAtCursor(text: string) { editor.text = editor.text.slice(0, editor.col) + text + editor.text.slice(editor.col); editor.col += text.length; },
    handleInput(data: string) {
      if (data === "\x7f") { if (editor.col > 0) { editor.text = editor.text.slice(0, editor.col - 1) + editor.text.slice(editor.col); editor.col--; } }
      else if (data === "\x1b[D") editor.col = Math.max(0, editor.col - 1);
      else if (data === "\x1b[C") editor.col = Math.min(editor.text.length, editor.col + 1);
      else editor.insertTextAtCursor(data);
    },
  };
  return editor;
}

test("a pasted image path becomes [image-N], deletes as one unit and is attached on submit", () => {
  const png = join(dir, "shot.png");
  // 1×1 PNG header is enough for the size probe
  writeFileSync(png, Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex"));
  const editor = fakeEditor();
  let changes = 0;
  const tokens = createImageTokens(() => changes++);
  tokens.sync({ children: [{ children: [editor] }] });
  editor.insertTextAtCursor(`look ${png}`);
  expect(editor.text).toBe("look [image-1]");
  expect(tokens.peek()?.lines(40).join("\n")).toContain("[image-1]");
  expect(changes).toBeGreaterThan(0);

  const submitted = tokens.transform(editor.text, []);
  expect(submitted?.images).toHaveLength(1);
  expect(submitted?.images[0]?.mimeType).toBe("image/png");

  editor.handleInput("\x7f");
  expect(editor.text).toBe("look ");
  tokens.dispose();
  editor.insertTextAtCursor(png);
  expect(editor.text).toBe(`look ${png}`);
});

test("the patch is instance-only and restores the editor", () => {
  const editor = fakeEditor();
  const original = editor.handleInput;
  const restore = patchEditor(editor, new Map(), () => {});
  expect(editor.handleInput).not.toBe(original);
  restore();
  expect(editor.handleInput).toBe(original);
  expect(findEditor({ layoutRoot: { entries: [{ component: { target: editor } }] } })).toBe(editor);
});

test("the status line shows the running MCP call and the stream rate", async () => {
  const handlers = new Map<string, Function[]>();
  const statuses: (string | undefined)[] = [];
  const pi: any = {
    events: { on: () => () => {}, emit() {} },
    on: (name: string, handler: Function) => handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    registerCommand() {},
    getActiveTools: () => [],
    getAllTools: () => [{ name: "mcp__gh__search", namespace: { name: "mcp__gh", aliases: ["github"] } }],
  };
  const ctx: any = {
    mode: "tui",
    cwd: "/work",
    ui: { notify() {}, setWidget() {}, setStatus: (_key: string, value?: string) => statuses.push(value) },
    sessionManager: { getSessionId: () => "s" },
  };
  const fire = async (name: string, event: unknown) => { for (const handler of handlers.get(name) ?? []) await handler(event, ctx); };
  ui(pi);
  await fire("session_start", {});
  await fire("agent_start", {});
  await fire("tool_execution_start", { toolCallId: "t1", toolName: "mcp__gh__search" });
  expect(statuses.at(-1)).toContain("MCP github·search");
  await fire("tool_execution_end", { toolCallId: "t1", toolName: "mcp__gh__search" });
  expect(statuses.at(-1)).not.toContain("MCP");
  await fire("session_shutdown", {});
});
