import { describe, expect, test } from "bun:test";
import type { HubRow } from "../src/contracts";
import { availableHubTabs, createOwnerRegistry, OWNER_REGISTER_EVENT, registerOwner, type SettingsOwner } from "../src/owners/v2";
import { ATELIER_SETTINGS_EVENT } from "../src/contracts";
import { discoverSettingsOwners } from "../src/providers";

const row = (id: string): HubRow => ({ id, label: id, group: "Test", scope: "User", kind: "toggle", value: false, help: "" });

const owner = (id: string, tabs: SettingsOwner["tabs"] = ["appearance"]): SettingsOwner => ({
  id,
  title: id,
  tabs,
  rows: () => [row(`${id}:one`)],
});

function fakeBus() {
  const handlers = new Map<string, Function[]>();
  return {
    events: {
      on(name: string, handler: Function) {
        handlers.set(name, [...(handlers.get(name) ?? []), handler]);
        return () => {
          handlers.set(name, (handlers.get(name) ?? []).filter((entry) => entry !== handler));
        };
      },
      emit(name: string, payload: unknown) {
        for (const handler of handlers.get(name) ?? []) handler(payload);
      },
    },
  };
}

describe("owner registry", () => {
  test("registers and lists owners per session", () => {
    const registry = createOwnerRegistry();
    expect(registry.register({ version: 1, sessionId: "a", owner: owner("ui") })).toMatchObject({ ok: true });
    registry.register({ version: 1, sessionId: "a", owner: owner("ask") });
    registry.register({ version: 1, sessionId: "b", owner: owner("search") });

    expect(registry.list("a").map((entry) => entry.id)).toEqual(["ui", "ask"]);
    expect(registry.list("b").map((entry) => entry.id)).toEqual(["search"]);
    expect(registry.list("missing")).toEqual([]);
  });

  test("refuses a duplicate owner id in the same session", () => {
    const registry = createOwnerRegistry();
    registry.register({ version: 1, sessionId: "a", owner: owner("ui") });
    const result = registry.register({ version: 1, sessionId: "a", owner: owner("ui") });
    expect(result?.ok).toBe(false);
    expect(result && !result.ok ? result.error.message : "").toContain("ui");
  });

  test("refuses an unsupported contract version", () => {
    const registry = createOwnerRegistry();
    const result = registry.register({ version: 2, sessionId: "a", owner: owner("ui") } as any);
    expect(result?.ok).toBe(false);
  });

  test("dispose removes only that owner", () => {
    const registry = createOwnerRegistry();
    registry.register({ version: 1, sessionId: "a", owner: owner("ui") });
    const registration = registry.register({ version: 1, sessionId: "a", owner: owner("ask") });
    registration?.ok && registration.dispose();
    expect(registry.list("a").map((entry) => entry.id)).toEqual(["ui"]);
  });

  test("rows are filtered by tab and concatenated in registration order", () => {
    const registry = createOwnerRegistry();
    registry.register({ version: 1, sessionId: "a", owner: owner("ui", ["appearance"]) });
    registry.register({ version: 1, sessionId: "a", owner: owner("ask", ["general", "tools"]) });
    expect(registry.rows("a", "appearance").map((entry) => entry.id)).toEqual(["ui:one"]);
    expect(registry.rows("a", "general").map((entry) => entry.id)).toEqual(["ask:one"]);
    expect(registry.rows("a", "models")).toEqual([]);
  });

  test("clear drops one session and leaves others", () => {
    const registry = createOwnerRegistry();
    registry.register({ version: 1, sessionId: "a", owner: owner("ui") });
    registry.register({ version: 1, sessionId: "b", owner: owner("ui") });
    registry.clear("a");
    expect(registry.list("a")).toEqual([]);
    expect(registry.list("b")).toHaveLength(1);
  });
});

describe("event registration", () => {
  test("registerOwner round-trips through the event bus", () => {
    const { events } = fakeBus();
    const registry = createOwnerRegistry();
    events.on(OWNER_REGISTER_EVENT, (request: any) => {
      request.result = registry.register(request);
    });

    const registration = registerOwner({ events } as any, "session-1", owner("ui"));
    expect(registry.list("session-1").map((entry) => entry.id)).toEqual(["ui"]);
    registration.dispose();
    expect(registry.list("session-1")).toEqual([]);
  });

  test("registerOwner fails loudly when no registry is listening", () => {
    const { events } = fakeBus();
    expect(() => registerOwner({ events } as any, "session-1", owner("ui"))).toThrow(/settings/);
  });
});

describe("legacy coexistence", () => {
  test("legacy appearance/helpers owners and v2 owners coexist on one bus", () => {
    const { events } = fakeBus();
    const registry = createOwnerRegistry();
    events.on(OWNER_REGISTER_EVENT, (request: any) => {
      request.result = registry.register(request);
    });
    const legacyAppearance = {
      isCurrent: () => true,
      read: () => ({}),
      defaults: () => ({}),
      beginPreview: () => ({ isCurrent: () => true, update() {}, save: async () => ({}), discard() {} }),
    };
    events.on(ATELIER_SETTINGS_EVENT, (query: any) => {
      query.result = legacyAppearance;
    });

    registerOwner({ events } as any, "s", owner("ui"));
    const discovered = discoverSettingsOwners(events as any, "s");
    expect(discovered.appearance).toBe(legacyAppearance);
    expect(registry.list("s").map((entry) => entry.id)).toEqual(["ui"]);
  });
});

test("unregistered sections are hidden and registered ones appear", () => {
  const registry = createOwnerRegistry();
  expect(availableHubTabs(registry, "s")).toEqual(["general", "models", "tools"]);
  registry.register({ version: 1, sessionId: "s", owner: owner("ui", ["appearance"]) });
  registry.register({ version: 1, sessionId: "s", owner: owner("search", ["search"]) });
  expect(availableHubTabs(registry, "s")).toEqual(["general", "models", "tools", "appearance", "search"]);
});
