import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { updateState } from "../../src/prompt-stash/lib/store";
import { tmpdir } from "node:os";
import { join } from "node:path";
import promptStash from "../../src/prompt-stash/index";

let dir: string | undefined;

function fakePi() {
  const handlers = new Map<string, Function>();
  const commands = new Map<string, Function>();
  const shortcuts: string[] = [];
  const pi: any = {
    events: { emit() {}, on() {} },
    on(name: string, handler: Function) {
      handlers.set(name, handler);
    },
    registerShortcut(key: string) {
      shortcuts.push(key);
    },
    registerCommand(name: string, options: { handler: Function }) {
      commands.set(name, options.handler);
    },
  };
  const handler = (name: string) => {
    const found = handlers.get(name);
    if (!found) throw new Error(`no ${name} handler registered`);
    return found;
  };
  const command = (name: string) => {
    const found = commands.get(name);
    if (!found) throw new Error(`no /${name} command registered`);
    return found;
  };
  return { pi, handlers, commands, shortcuts, handler, command };
}

function fakeCtx() {
  const statuses: (string | undefined)[] = [];
  const notices: string[] = [];
  const ctx: any = {
    mode: "tui",
    hasUI: true,
    isIdle: () => true,
    ui: {
      setStatus: (_key: string, value: string | undefined) => statuses.push(value),
      notify: (message: string) => notices.push(message),
      editor: async () => "typed prompt",
    },
  };
  return { ctx, statuses, notices };
}

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
  delete process.env.PI_CODING_AGENT_DIR;
});

test("registers the stash command and the default shortcut", () => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-stash-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  const { pi, commands, shortcuts } = fakePi();
  promptStash(pi);
  expect([...commands.keys()]).toEqual(["stash"]);
  expect(shortcuts).toHaveLength(1);
});

test("adds a prompt through the command and persists it", async () => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-stash-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  const { pi, handler, command } = fakePi();
  const { ctx, statuses } = fakeCtx();
  promptStash(pi);
  handler("session_start")({}, ctx);

  await command("stash")("add hello world", ctx);

  const stored = JSON.parse(readFileSync(join(dir, "prompt-stash.json"), "utf8"));
  expect(stored.stashes).toHaveLength(1);
  expect(stored.stashes[0].text).toBe("hello world");
  expect(statuses.at(-1)).toContain("Stash 1");
});

test("a malformed file is reported and not overwritten", async () => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-stash-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dir, "prompt-stash.json"), "{broken");
  const { pi, command } = fakePi();
  const { ctx, notices } = fakeCtx();
  promptStash(pi);

  await command("stash")("add nope", ctx);
  expect(notices.join(" ")).toContain("Nothing was changed");
  expect(existsSync(join(dir, "prompt-stash.json"))).toBe(true);
  expect(readFileSync(join(dir, "prompt-stash.json"), "utf8")).toBe("{broken");
});

test("a stale lock left by a crashed save is reclaimed; a fresh one still fails closed", () => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-stash-"));
  const file = join(dir, "prompt-stash.json");
  writeFileSync(file + ".lock", "");
  expect(() => updateState(file, (state) => state)).toThrow();
  const old = new Date(Date.now() - 60_000);
  utimesSync(file + ".lock", old, old);
  expect(updateState(file, (state) => ({ ...state, nextId: 2 })).nextId).toBe(2);
  expect(existsSync(file + ".lock")).toBe(false);
});

test("the shortcut change survives the runtime being invalidated by reload", async () => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-stash-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  const { pi, command } = fakePi();
  let invalidated = false;
  pi.events.emit = () => { if (invalidated) throw new Error("This extension runtime is stale"); };
  const { ctx } = fakeCtx();
  ctx.ui.custom = async () => "ctrl+alt+y";
  ctx.reload = async () => { invalidated = true; };
  promptStash(pi);
  await expect(command("stash")("shortcut", ctx)).resolves.toBeUndefined();
  expect(invalidated).toBe(true);
});

test("the picker fits inside its overlay so the footer and border stay visible", async () => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-stash-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  writeFileSync(join(dir, "prompt-stash.json"), JSON.stringify({ stashes: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, text: `prompt ${i}\n${"detail line\n".repeat(60)}`, timestamp: 1 })), nextId: 31 }));
  const { pi, command } = fakePi();
  const { ctx } = fakeCtx();
  const theme = { fg: (_c: string, text: string) => text, bold: (text: string) => text };
  let lines: string[] = [];
  let maxHeight = "";
  ctx.ui.custom = async (factory: any, options: any) => {
    maxHeight = (typeof options.overlayOptions === "function" ? options.overlayOptions() : options.overlayOptions).maxHeight;
    lines = factory({ terminal: { rows: 40 }, requestRender() {} }, theme, {}, () => {}).render(60);
    return undefined;
  };
  promptStash(pi);
  await command("stash")("", ctx);
  expect(maxHeight).toBe("90%");
  expect(lines.length).toBeGreaterThan(20);
  expect(lines.length).toBeLessThanOrEqual(36);
  expect(lines.at(-1)).toMatch(/^─+$/);
});

test("beside the pi-ano sidebar the picker centers in the main column", async () => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-stash-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  writeFileSync(join(dir, "prompt-stash.json"), JSON.stringify({ stashes: [{ id: 1, text: "a", timestamp: 1 }], nextId: 2 }));
  const { pi, command } = fakePi();
  const { ctx } = fakeCtx();
  let options: any;
  ctx.ui.custom = async (_factory: any, given: any) => { options = given; return undefined; };
  promptStash(pi);
  await command("stash")("", ctx);
  const lease = Symbol.for("pi-ano.column-lease.v1");
  const columns = process.stdout.columns;
  (globalThis as any)[lease] = { side: "right", columns: () => 40 };
  Object.defineProperty(process.stdout, "columns", { value: 120, configurable: true });
  try {
    expect(options.overlayOptions()).toMatchObject({ width: 78, offsetX: -20, maxHeight: "90%" });
  } finally {
    delete (globalThis as any)[lease];
    Object.defineProperty(process.stdout, "columns", { value: columns, configurable: true });
  }
  expect(options.overlayOptions()).toMatchObject({ width: 100 });
  expect(options.overlayOptions().offsetX).toBeUndefined();
});
