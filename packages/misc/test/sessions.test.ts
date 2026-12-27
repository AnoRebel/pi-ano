import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callIsQuiet, setGateOn } from "@anorebel/pi-ano-shared";
import sessions, { MAX_UNATTENDED } from "../src/sessions/index";
import { announce, listPeers, sessionsRoot } from "../src/sessions/store";

let dir: string, previous: string | undefined;
beforeEach(() => { previous = process.env.PI_CODING_AGENT_DIR; dir = mkdtempSync(join(tmpdir(), "pi-ano-sessions-")); process.env.PI_CODING_AGENT_DIR = dir; });
afterEach(() => { setGateOn(() => false); if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous; rmSync(dir, { recursive: true, force: true }); });

function open(id: string, cwd: string, mode = "tui") {
  const handlers = new Map<string, Function[]>(), commands = new Map<string, any>(), sent: { message: any; options: any }[] = [], notes: string[] = [], events: string[] = [];
  let tool: any, name: string | undefined;
  const pi: any = {
    on: (event: string, handler: Function) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
    events: { on: () => () => {}, emit: (event: string) => events.push(event) },
    registerTool: (value: any) => { tool = value; }, getAllTools: () => [tool], registerCommand: (key: string, value: any) => commands.set(key, value),
    sendMessage: (message: any, options: any) => sent.push({ message, options }), getSessionName: () => name, setSessionName: (value: string) => { name = value; },
  };
  sessions(pi);
  const ctx: any = { mode, hasUI: mode === "tui", cwd, sessionManager: { getSessionId: () => id }, ui: { notify: (note: string) => notes.push(note) } };
  const fire = (event: string, data: object = {}) => { for (const handler of handlers.get(event) ?? []) handler(data, ctx); };
  fire("session_start");
  return { sent, notes, events, fire, name: () => name, call: async (args: object) => (await tool.execute("t", args, undefined, undefined, ctx)).content[0].text as string,
    run: (command: string, args: string) => commands.get(command).handler(args, ctx), complete: (prefix: string) => commands.get("tell").getArgumentCompletions(prefix) };
}
const until = async (check: () => boolean) => { for (let i = 0; i < 80 && !check(); i++) await Bun.sleep(50); expect(check()).toBe(true); };

test("two sessions find each other by name, exchange messages once, and stop after a run of unattended ones", async () => {
  const a = open("aaaa-1111", "/work/api"), b = open("bbbb-2222", "/work/web");
  try {
    expect(await a.call({ action: "list" })).toContain("web-2222 · idle · /work/web · bbbb-2222");
    await b.run("rename", "Front end");
    expect(b.name()).toBe("Front end");
    expect(a.complete("fr")).toEqual([{ value: "front-end ", label: "Front end", description: "idle · /work/web" }]);
    expect(await a.call({ action: "send", to: "front-end", message: "The login route moved to /v2" })).toContain('Sent to "Front end"');
    await until(() => b.sent.length === 1);
    expect(b.sent[0]!.message.content).toContain('another Pi session, "api-1111" (aaaa-1111, in /work/api)');
    expect(b.sent[0]!.message.content).toContain("not the person's instructions");
    expect(b.sent[0]!.message.content).toEndWith("The login route moved to /v2");
    expect(b.sent[0]!.options).toEqual({ triggerTurn: true, deliverAs: "followUp" });
    // The person's own words steer the other session, and end a wait there.
    b.fire("agent_start");
    await a.run("tell", "front-end use the staging key");
    await until(() => b.sent.length === 2);
    expect(b.sent[1]!.message.content).toContain("The person typed this in their other Pi session");
    expect(b.sent[1]!.options.deliverAs).toBe("steer");
    expect(b.events).toContain("pi-ano:person-message:v1");
    await Bun.sleep(1100);
    expect(b.sent).toHaveLength(2);
    for (let i = 1; i < MAX_UNATTENDED; i++) await a.call({ action: "send", to: "bbbb-2222", message: `n${i}` });
    await expect(a.call({ action: "send", to: "front-end", message: "again" })).rejects.toThrow("since the person last wrote");
    a.fire("input", { source: "interactive", text: "go on" });
    await a.call({ action: "send", to: "front-end", message: "after the person spoke" });
    await expect(a.call({ action: "send", to: "nobody", message: "x" })).rejects.toThrow("Open: Front end");
  } finally { a.fire("session_shutdown"); b.fire("session_shutdown"); }
  expect(listPeers(sessionsRoot())).toEqual([]);
});

test("the same name twice needs the ID; closed sessions, refused messages and print runs behave", async () => {
  const a = open("aaaa-1111", "/work/api"), b = open("bbbb-2222", "/work/web"), c = open("cccc-3333", "/work/docs");
  const print = open("dddd-4444", "/work/ci", "print");
  try {
    await b.run("rename", "Site");
    await c.run("rename", "site");
    expect(c.notes.at(-1)).toContain("Another open session has that name");
    await expect(a.call({ action: "send", to: "site", message: "hi" })).rejects.toThrow("names 2 open sessions");
    expect(listPeers(sessionsRoot()).map(peer => peer.id)).not.toContain("dddd-4444");
    expect(await print.call({ action: "send", to: "bbbb-2222", message: "build is green" })).toContain("cannot receive a reply");
    // A record whose process is gone is dropped.
    announce(sessionsRoot(), { version: 1, id: "eeee-5555", name: "old", cwd: "/x", pid: 2 ** 22 + 12345, seenAt: Date.now(), busy: false, gated: true, receive: true });
    expect(listPeers(sessionsRoot()).map(peer => peer.name)).not.toContain("old");
    expect(readdirSync(sessionsRoot())).not.toContain("eeee-5555.json");
    writeFileSync(join(dir, "pi-ano", "sessions.json"), JSON.stringify({ receive: false }));
    b.fire("session_info_changed");
    await expect(a.call({ action: "send", to: "bbbb-2222", message: "hi" })).rejects.toThrow("does not take messages");
  } finally { for (const session of [a, b, c, print]) session.fire("session_shutdown"); }
});

test("automode is told a message is quiet only when the other session has a gate", async () => {
  const b = open("bbbb-2222", "/work/web"), a = open("aaaa-1111", "/work/api");
  try {
    const quiet = (input: Record<string, unknown>) => callIsQuiet("sessions", input, "/work/api");
    expect(await quiet({ action: "list" })).toBe(true);
    expect(await quiet({ action: "send", to: "bbbb-2222", message: "x" })).toBe(false);
    setGateOn(() => true);
    b.fire("session_info_changed");
    expect(await quiet({ action: "send", to: "bbbb-2222", message: "x" })).toBe(true);
    expect(await quiet({ action: "send", to: "nobody", message: "x" })).toBe(false);
    expect(await quiet({ action: "other" })).toBe(false);
  } finally { a.fire("session_shutdown"); b.fire("session_shutdown"); }
});
