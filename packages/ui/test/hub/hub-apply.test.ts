import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { registerOwner, type SettingsOwner } from "@anorebel/pi-ano-shared";
import settingsHub from "../../src/hub/index";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-hub-apply-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});
afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Opens /settings-hub on a fake host and keeps its component for keys and renders. */
async function openHub(owner: SettingsOwner) {
  const listeners = new Map<string, Function[]>();
  const commands = new Map<string, any>();
  let component: any;
  let close: () => void = () => {};
  const pi: any = {
    events: {
      on(name: string, handler: Function) {
        listeners.set(name, [...(listeners.get(name) ?? []), handler]);
        return () => {};
      },
      emit: (name: string, payload: unknown) => listeners.get(name)?.forEach((handler) => handler(payload)),
    },
    on() {
      return () => {};
    },
    registerCommand: (name: string, options: any) => commands.set(name, options),
    getCommands: () => [],
    getThinkingLevel: () => "medium",
  };
  const ctx: any = {
    mode: "tui", hasUI: true, cwd: dir, model: undefined,
    isIdle: () => true, hasPendingMessages: () => false, isProjectTrusted: () => false,
    sessionManager: { getSessionId: () => "session-1" },
    ui: {
      theme, notify() {}, getEditorText: () => "", setEditorText() {},
      custom(factory: any) {
        return new Promise((resolve) => {
          close = () => resolve(undefined);
          const tui = { terminal: { rows: 40, columns: 120 }, requestRender() {}, hasOverlay: () => false, getFocusedComponent: () => null };
          component = factory(tui, theme, { matches: () => false, getKeys: () => [] }, resolve);
        });
      },
    },
  };
  settingsHub(pi);
  registerOwner(pi, "session-1", owner);
  const running = commands.get("settings-hub").handler("", ctx);
  await tick();
  const screen = () => stripTerminalSequences(component.render(120).join("\n"));
  const keys = (...input: string[]) => input.forEach((data) => component.handleInput(data));
  return { screen, keys, done: async () => { close(); await running; } };
}

test("a relaxing change waits for the owner's confirmation; Undo reverts the last change through the owner", async () => {
  const calls: [string, unknown][] = [];
  let value = false;
  const owner: SettingsOwner = {
    id: "ask", title: "Ask", tabs: ["ask"],
    rows: () => [{ id: "ask:risky", label: "Risky thing", group: "Ask", scope: "Owner", kind: "toggle", value, help: "Turning it on asks." }],
    confirm: (_id, next) => (next === true ? { title: "Allow the risky thing?", message: "It runs without asking." } : undefined),
    set(id, next) {
      calls.push([id, next]);
      value = next as boolean;
    },
  };
  const hub = await openHub(owner);
  hub.keys("\x1b[Z"); // Shift+Tab wraps to the last tab, Ask
  expect(hub.screen()).toContain("Changes apply immediately");
  hub.keys("\r");
  expect(hub.screen()).toContain("Allow the risky thing?");
  hub.keys("\r"); // Cancel is preselected
  await tick();
  expect(calls).toEqual([]);
  expect(hub.screen()).toContain("Risky thing unchanged.");

  hub.keys("\r", "\x1b[B", "\r"); // Confirm
  await tick();
  expect(calls).toEqual([["ask:risky", true]]);
  expect(hub.screen()).toContain("✓ Risky thing: On");

  hub.keys("\x1b[F", "\x1b[A", "\r"); // End → Close, ↑ → Undo
  await tick();
  expect(calls.at(-1)).toEqual(["ask:risky", false]);
  expect(hub.screen()).toContain("(undone)");
  await hub.done();
});

test("an owner error is shown on the confirmation line and nothing is recorded for Undo", async () => {
  const owner: SettingsOwner = {
    id: "ask", title: "Ask", tabs: ["ask"],
    rows: () => [{ id: "ask:x", label: "Broken", group: "Ask", scope: "Owner", kind: "toggle", value: false, help: "" }],
    set() {
      throw new Error("disk full");
    },
  };
  const hub = await openHub(owner);
  hub.keys("\x1b[Z", "\r");
  await tick();
  expect(hub.screen()).toContain("✗ Broken: disk full");
  hub.keys("\x1b[F", "\x1b[A", "\r");
  expect(hub.screen()).toContain("Nothing to undo yet.");
  await hub.done();
});
