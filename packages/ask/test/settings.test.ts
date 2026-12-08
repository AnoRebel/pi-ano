import { expect, test } from "bun:test";
import ask from "../src/index";
import { createAskOwner } from "../src/settings";
import { createOwnerRegistry, OWNER_REGISTER_EVENT, type SettingsOwner } from "@anorebel/pi-ano-settings/owners";

function fakeHost(tools: { name: string }[] = []) {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, any>();
  const listeners = new Map<string, Function[]>();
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
    registerTool() {},
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    getAllTools: () => tools,
    sendUserMessage() {},
  };
  const ctx: any = {
    hasUI: true,
    mode: "tui",
    ui: { notify: (message: string) => notices.push(message) },
    sessionManager: { getSessionId: () => "session-1" },
  };
  const handler = (name: string) => {
    const found = handlers.get(name)?.[0];
    if (!found) throw new Error(`no ${name} handler registered`);
    return found;
  };
  return { pi, handlers, handler, commands, notices, ctx };
}

test("the ask owner contributes placement, background and timeout rows", () => {
  const owner: SettingsOwner = createAskOwner();
  expect(owner.tabs).toEqual(["ask"]);
  expect(owner.rows().map((row) => row.id)).toEqual(["ask:placement", "ask:background", "ask:timeout"]);
  expect(owner.rows()[0]?.value).toBe("inline");
  // No command edits dialog placement; point at the file that does.
  expect(owner.rows()[0]?.help).not.toContain("/ui settings");
  expect(owner.rows()[0]?.help).toContain("dialogs.json");
});

test("session_start registers the owner and announces duplicates", async () => {
  const { pi, handlers, handler, ctx, notices } = fakeHost([
    { name: "ask_user_question" },
    { name: "ask_user_question" },
    { name: "ask_user" },
  ]);
  const registry = createOwnerRegistry();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });

  ask(pi);
  await handler("session_start")({}, ctx);

  expect(registry.list("session-1").map((owner) => owner.id)).toEqual(["ask"]);
  expect(notices.join(" ")).toContain("Duplicate tool ask_user_question");
  expect(handlers.has("session_shutdown")).toBe(true);
});

test("a missing settings hub does not break ask", async () => {
  const { pi, handler, ctx, notices } = fakeHost();
  ask(pi);
  await handler("session_start")({}, ctx);
  expect(notices).toEqual([]);
});

test("the ask-settings command reports the current values", async () => {
  const { pi, commands, ctx, notices } = fakeHost();
  ask(pi);
  const command = commands.get("ask-settings");
  expect(command).toBeDefined();
  await command.handler("", ctx);
  expect(notices.join(" ")).toContain("Placement: inline");
});
