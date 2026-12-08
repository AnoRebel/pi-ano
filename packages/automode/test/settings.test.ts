import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GATE_CONFIG, loadGateConfig, saveGateConfig } from "../src/config";
import { createOwnerRegistry, OWNER_REGISTER_EVENT } from "@anorebel/pi-ano-settings/owners";
import automode from "../src/index";
import { ALLOW_ALL_CONFIRM, createAutomodeOwner } from "../src/settings";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-automode-settings-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  saveGateConfig(DEFAULT_GATE_CONFIG);
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

function fakeHost() {
  const handlers = new Map<string, Function[]>();
  const commands = new Map<string, any>();
  const listeners = new Map<string, Function[]>();
  const statuses: (string | undefined)[] = [];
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
    registerShortcut() {},
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
  };
  const ctx: any = {
    hasUI: true,
    mode: "tui",
    ui: {
      setStatus: (key: string, value: string | undefined) => key === "permissions" && statuses.push(value),
      notify: (message: string) => notices.push(message),
    },
    sessionManager: { getSessionId: () => "session-1" },
  };
  return { pi, handlers, commands, statuses, notices, ctx };
}

test("the automode owner reports mode, classifier, rules and protections", () => {
  const owner = createAutomodeOwner(() => ({ ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict", rules: [{ kind: "allow", match: "command", pattern: "git status" }] }));
  expect(owner.tabs).toEqual(["automode"]);
  const rows = owner.rows();
  expect(rows.map((row) => row.id)).toEqual([
    "automode:enabled",
    "automode:mode",
    "automode:classifier",
    "automode:rules",
    "automode:protected",
    "automode:audit",
  ]);
  // Without a control (no running extension) the tab is read-only and says how to change it.
  expect(rows.every((row) => row.kind === "readonly" && row.changeHint)).toBe(true);
  expect(rows[1]?.value).toBe("strict");
  expect(rows[3]?.value).toBe("1");
});

test("session_start registers the owner and publishes the status key", () => {
  const { pi, handlers, ctx, statuses } = fakeHost();
  const registry = createOwnerRegistry();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });

  automode(pi);
  handlers.get("session_start")?.[0]?.({}, ctx);
  expect(registry.list("session-1").map((owner) => owner.id)).toEqual(["automode"]);
  expect(statuses.at(-1)).toBeUndefined();

  handlers.get("session_shutdown")?.[0]?.({}, ctx);
  expect(statuses.at(-1)).toBeUndefined();
});

test("the automode command reports the current state", async () => {
  const { pi, commands, ctx, notices } = fakeHost();
  automode(pi);
  await commands.get("automode")?.handler("", ctx);
  expect(notices.join(" ")).toContain("Automode: off");
});

async function hubOwner() {
  const host = fakeHost();
  const registry = createOwnerRegistry();
  host.pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    request.result = registry.register(request);
  });
  automode(host.pi);
  await host.handlers.get("session_start")?.[0]?.({}, host.ctx);
  const owner = registry.list("session-1")[0]!;
  const value = (id: string) => owner.rows().find((row) => row.id === id)?.value;
  return { ...host, owner, value };
}

test("the hub edits the gate, mode, classifier and threshold, saving like /automode", async () => {
  const { owner, value, statuses } = await hubOwner();
  expect(owner.rows().find((row) => row.id === "automode:enabled")?.kind).toBe("toggle");
  await owner.set!("automode:enabled", true);
  expect(loadGateConfig().enabled).toBe(true);
  expect(statuses.at(-1)).toBe("Ask risky");
  await owner.set!("automode:mode", "strict");
  expect(loadGateConfig().mode).toBe("strict");
  await owner.set!("automode:classifier", "openai/small");
  await owner.set!("automode:threshold", 0.8);
  expect(loadGateConfig()).toMatchObject({ classifierModel: "openai/small", threshold: 0.8 });
  await owner.set!("automode:classifier", "");
  expect(loadGateConfig().classifierModel).toBeUndefined();
  // Allow all is session state: confirmed in the hub, never saved.
  await owner.set!("automode:mode", "session-allow");
  expect(value("automode:mode")).toBe("session-allow");
  expect(loadGateConfig().mode).toBe("strict");
  expect(statuses.at(-1)).toBe("Allow all (session)");
  await expect(Promise.resolve().then(() => owner.set!("automode:threshold", 2))).rejects.toThrow();
});

test("changes that relax the gate ask for the same confirmation; tightening does not", async () => {
  const { owner } = await hubOwner();
  await owner.set!("automode:enabled", true);
  expect(owner.confirm!("automode:mode", "session-allow")).toEqual(ALLOW_ALL_CONFIRM);
  expect(owner.confirm!("automode:enabled", false)?.title).toContain("off");
  expect(owner.confirm!("automode:classifier", "openai/small")?.title).toContain("classifier");
  expect(owner.confirm!("automode:threshold", 0.1)?.title).toContain("Lower");
  expect(owner.confirm!("automode:threshold", 0.9)).toBeUndefined();
  expect(owner.confirm!("automode:mode", "strict")).toBeUndefined();
  expect(owner.confirm!("automode:classifier", "")).toBeUndefined();
});

test("an invalid config keeps every hub row read-only and refuses changes", async () => {
  writeFileSync(join(dir, "pi-ano", "automode.json"), "{broken");
  const { owner } = await hubOwner();
  expect(owner.rows().every((row) => row.kind === "readonly")).toBe(true);
  expect(owner.rows().find((row) => row.id === "automode:mode")?.changeHint).toContain("invalid");
  await expect(Promise.resolve().then(() => owner.set!("automode:enabled", false))).rejects.toThrow(/invalid/);
});
