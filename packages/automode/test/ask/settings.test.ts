import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ask from "../../src/ask/index";
import { createAskOwner } from "../../src/ask/settings";
import { createOwnerRegistry, OWNER_REGISTER_EVENT, type SettingsOwner } from "@anorebel/pi-ano-shared";

let agentDir: string;
beforeEach(() => {
  agentDir = mkdtempSync(join(tmpdir(), "pi-ano-ask-settings-"));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(agentDir, { recursive: true, force: true });
});

function fakeHost(tools: { name: string }[] = []) {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, any>();
  const listeners = new Map<string, Function[]>();
  const registered: string[] = [];
  const notices: string[] = [];
  const pi: any = {
    events: {
      on(name: string, handler: Function) {
        listeners.set(name, [...(listeners.get(name) ?? []), handler]);
        return () => {};
      },
      emit(name: string, payload: unknown) {
        for (const handler of listeners.get(name) ?? []) handler(payload);
      },
    },
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => {};
    },
    registerTool(tool: { name: string }) {
      registered.push(tool.name);
    },
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    getAllTools: () => tools,
    sendUserMessage() {},
    sendMessage() {},
    appendEntry() {},
  };
  const ctx: any = {
    hasUI: true,
    mode: "tui",
    isIdle: () => true,
    ui: { notify: (message: string) => notices.push(message), setWidget() {}, theme: { fg: (_c: string, text: string) => text } },
    sessionManager: { getSessionId: () => "session-1", getBranch: () => [] },
  };
  const fire = async (name: string) => {
    const found = handlers.get(name);
    if (!found) throw new Error(`no ${name} handler registered`);
    for (const handler of found) await handler({}, ctx);
  };
  return { pi, handlers, fire, commands, notices, ctx, registered };
}

const writeConfig = (config: unknown) => {
  mkdirSync(join(agentDir, "pi-ano"), { recursive: true });
  writeFileSync(join(agentDir, "pi-ano", "ask.json"), JSON.stringify(config));
};

test("the ask owner contributes placement, legacy, notify, background and timeout rows", () => {
  const owner: SettingsOwner = createAskOwner();
  expect(owner.tabs).toEqual(["ask"]);
  expect(owner.rows().map((row) => row.id)).toEqual(["ask:placement", "ask:legacy", "ask:notify", "ask:background", "ask:timeout"]);
  expect(owner.rows()[0]?.value).toBe("inline");
  expect(owner.rows()[1]?.value).toBe("off");
  // No command edits dialog placement; point at the file that does.
  expect(owner.rows()[0]?.help).not.toContain("/ui settings");
  expect(owner.rows()[0]?.help).toContain("dialogs.json");
});

test("session_start registers the owner and announces duplicates", async () => {
  const { pi, handlers, fire, notices } = fakeHost([
    { name: "ask_user_question" },
    { name: "ask_user_question" },
    { name: "ask_user" },
  ]);
  const registry = createOwnerRegistry();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });

  ask(pi);
  await fire("session_start");

  expect(registry.list("session-1").map((owner) => owner.id)).toEqual(["ask"]);
  expect(notices.join(" ")).toContain("Duplicate tool ask_user_question");
  expect(handlers.has("session_shutdown")).toBe(true);
});

test("a missing settings hub does not break ask", async () => {
  const { pi, fire, notices } = fakeHost();
  ask(pi);
  await fire("session_start");
  expect(notices).toEqual([]);
});

test("the ask-settings command reports the current values", async () => {
  const { pi, commands, ctx, notices } = fakeHost();
  ask(pi);
  const command = commands.get("ask-settings");
  expect(command).toBeDefined();
  await command.handler("", ctx);
  expect(notices.join(" ")).toContain("Placement: inline");
  expect(notices.join(" ")).toContain("Legacy tool: off");
});

test("ask_user_question is opt-in through legacyTool", () => {
  const off = fakeHost();
  ask(off.pi);
  expect(off.registered).toEqual(["ask_user"]);

  writeConfig({ legacyTool: true });
  const on = fakeHost();
  ask(on.pi);
  expect(on.registered).toEqual(["ask_user_question", "ask_user"]);
});

test("the legacy permissions extension keeps providing ask_user_question itself", () => {
  writeConfig({ legacyTool: true });
  mkdirSync(join(agentDir, "extensions", "permissions"), { recursive: true });
  writeFileSync(join(agentDir, "extensions", "permissions", "index.ts"), "");
  const host = fakeHost();
  ask(host.pi);
  expect(host.registered).toEqual(["ask_user"]);
});

test("a broken config falls back to the defaults and says so", async () => {
  writeConfig({ legacyTool: "yes" });
  const { pi, fire, notices, registered } = fakeHost();
  ask(pi);
  await fire("session_start");
  expect(registered).toEqual(["ask_user"]);
  expect(notices.join(" ")).toContain("legacyTool must be true or false");
});

test("the hub edits placement (dialogs.json), legacyTool and notify (ask.json)", async () => {
  const { pi, fire } = fakeHost();
  const registry = createOwnerRegistry();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });
  ask(pi);
  await fire("session_start");
  const owner = registry.list("session-1")[0]!;
  const kinds = Object.fromEntries(owner.rows().map((row) => [row.id, row.kind]));
  expect(kinds).toMatchObject({ "ask:placement": "choice", "ask:legacy": "toggle", "ask:notify": "choice", "ask:background": "readonly" });
  // legacyTool decides the tools registered at load, so only it needs a reload (↻)
  expect(owner.rows().filter((row) => row.reload).map((row) => row.id)).toEqual(["ask:legacy"]);

  owner.set!("ask:placement", "centered");
  expect(JSON.parse(readFileSync(join(agentDir, "pi-ano", "dialogs.json"), "utf8")).perDialog.ask).toBe("centered");
  expect(owner.rows().find((row) => row.id === "ask:placement")?.value).toBe("centered");

  expect(owner.set!("ask:legacy", true)).toContain("/reload");
  owner.set!("ask:notify", "off");
  expect(JSON.parse(readFileSync(join(agentDir, "pi-ano", "ask.json"), "utf8"))).toEqual({ legacyTool: true, notify: "off" });
  expect(owner.rows().find((row) => row.id === "ask:notify")?.value).toBe("off");
  expect(() => owner.set!("ask:notify", "loud")).toThrow();
  expect(owner.rows().find((row) => row.id === "ask:background")?.changeHint).toContain("per question");
});

test("a broken ask.json keeps its rows read-only and is not overwritten", async () => {
  writeConfig({ legacyTool: "yes" });
  const { pi, fire } = fakeHost();
  const registry = createOwnerRegistry();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });
  ask(pi);
  await fire("session_start");
  const owner = registry.list("session-1")[0]!;
  expect(owner.rows().find((row) => row.id === "ask:legacy")?.kind).toBe("readonly");
  expect(() => owner.set!("ask:legacy", true)).toThrow(/invalid/);
  expect(readFileSync(join(agentDir, "pi-ano", "ask.json"), "utf8")).toContain('"yes"');
});

test("/answer and /ask-panel are registered", () => {
  const { pi, commands } = fakeHost();
  ask(pi);
  expect(commands.has("answer")).toBe(true);
  expect(commands.has("ask-panel")).toBe(true);
});

test("with tool switching, ask_user_question is always registered and the setting turns it on and off at once", async () => {
  const { pi, fire, registered } = fakeHost();
  let active = ["read", "ask_user", "ask_user_question"];
  pi.getActiveTools = () => [...active];
  pi.setActiveTools = (names: string[]) => { active = names; };
  const registry = createOwnerRegistry();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => { request.result = registry.register(request); });
  ask(pi);
  expect(registered).toEqual(["ask_user_question", "ask_user"]);
  await fire("session_start");
  expect(active).toEqual(["read", "ask_user"]);
  const owner = registry.list("session-1")[0]!;
  expect(owner.rows().find((row) => row.id === "ask:legacy")?.reload).toBeUndefined();
  expect(owner.set!("ask:legacy", true)).not.toContain("/reload");
  expect(active).toEqual(["read", "ask_user", "ask_user_question"]);
  owner.set!("ask:legacy", false);
  expect(active).toEqual(["read", "ask_user"]);
});
