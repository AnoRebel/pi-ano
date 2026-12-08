import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GATE_CONFIG, saveGateConfig } from "../src/config";
import { createOwnerRegistry, OWNER_REGISTER_EVENT } from "@anorebel/pi-ano-settings/owners";
import { DEFAULT_GATE_CONFIG } from "../src/config";
import automode from "../src/index";
import { createAutomodeOwner } from "../src/settings";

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
    "automode:mode",
    "automode:classifier",
    "automode:rules",
    "automode:protected",
    "automode:audit",
  ]);
  expect(rows[0]?.value).toBe("strict");
  expect(rows[2]?.value).toBe("1");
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
