import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { registerOwner } from "@anorebel/pi-ano-shared";
import { buildHubRows, createGeneralBackend, CUSTOM_EDITOR, editorWarning, validateEditorCommand } from "../../src/hub/providers";
import settingsHub from "../../src/hub/index";

let dir: string, bin: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-editor-"));
  bin = join(dir, "bin"); mkdirSync(bin);
  for (const name of ["nvim", "code", "my-editor"]) { writeFileSync(join(bin, name), "#!/bin/sh\n"); chmodSync(join(bin, name), 0o755); }
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const general = (externalEditor: string) => ({ general: { quietStartup: false as const, collapseChangelog: true, externalEditor } });
const rows = (externalEditor: string, env: NodeJS.ProcessEnv) => buildHubRows({ tab: "general", snapshot: general(externalEditor), commands: [], env });

test("Ctrl+G rows offer Default (resolved from $VISUAL/$EDITOR), editors on PATH and Custom…, marked ↻", () => {
  const env = { PATH: bin, EDITOR: "micro" };
  const [choice, text] = rows("", env).filter(row => row.group === "Editor");
  expect(choice!.reload).toBe(true); expect(text!.reload).toBe(true);
  expect(choice!.choices!.map(entry => entry.label)).toEqual(["Default ($VISUAL/$EDITOR → micro)", "nvim", "code --wait", "Custom…"]);
  expect(choice!.value).toBe("");
  expect(choice!.help).toContain("Ctrl+G runs: micro");
  expect(rows("", { PATH: bin, VISUAL: "hx", EDITOR: "micro" })[2]!.choices![0]!.label).toBe("Default ($VISUAL/$EDITOR → hx)");
  expect(rows("", { PATH: bin })[2]!.choices![0]!.label).toContain("→ nano");
  // A preset shows as itself; anything else is Custom… with the command in the text row.
  expect(rows("code --wait", env)[2]!.value).toBe("code --wait");
  const custom = rows("my-editor --flag", env);
  expect(custom[2]!.value).toBe(CUSTOM_EDITOR); expect(custom[3]!.value).toBe("my-editor --flag");
  // Not on PATH: a warning in the help, not a block.
  expect(rows("nope -x", env)[2]!.help).toContain("nope is not on PATH");
});

test("custom commands are validated; missing programs and quotes only warn", () => {
  expect(validateEditorCommand("")).toBeDefined();
  expect(validateEditorCommand("   ")).toBeDefined();
  expect(validateEditorCommand("vim\nrm")).toBeDefined();
  expect(validateEditorCommand("vim\0")).toBeDefined();
  expect(validateEditorCommand("code --wait")).toBeUndefined();
  const env = { PATH: bin };
  expect(editorWarning("nvim", env)).toBeUndefined();
  expect(editorWarning("ghost --wait", env)).toContain("ghost is not on PATH");
  expect(editorWarning("nvim -c 'set ft=markdown'", env)).toContain("quotes");
});

test("Save writes presets and custom commands, Default removes the key, other keys and a symlink survive", async () => {
  const user = join(dir, "dotfiles-settings.json"), file = join(dir, "settings.json");
  writeFileSync(user, JSON.stringify({ theme: "dark", packages: ["a"], quietStartup: true }, null, 2));
  require("node:fs").symlinkSync(user, file);
  const env = { PATH: bin, EDITOR: "micro" };
  const backend = createGeneralBackend(SettingsManager.create(dir, dir, { projectTrusted: false }), { settingsPath: file, env });
  expect(backend.read().values.externalEditor).toBe("");
  expect(backend.read().effective.externalEditor).toBe("micro"); expect(backend.read().sources.externalEditor).toBe("Environment");
  const draft = { quietStartup: true as const, collapseChangelog: false, externalEditor: "nvim" };

  await backend.save(draft);
  expect(JSON.parse(readFileSync(user, "utf8"))).toEqual({ theme: "dark", packages: ["a"], quietStartup: true, collapseChangelog: false, externalEditor: "nvim" });
  expect(backend.read().effective.externalEditor).toBe("nvim"); expect(backend.read().sources.externalEditor).toBe("User");

  await backend.save({ ...draft, externalEditor: "my-editor --wait" });
  expect(JSON.parse(readFileSync(file, "utf8")).externalEditor).toBe("my-editor --wait");
  expect(require("node:fs").lstatSync(file).isSymbolicLink()).toBe(true);

  await backend.save({ ...draft, externalEditor: "" });
  const saved = JSON.parse(readFileSync(user, "utf8"));
  expect("externalEditor" in saved).toBe(false); expect(saved.theme).toBe("dark"); expect(saved.packages).toEqual(["a"]);
  expect(backend.read().effective.externalEditor).toBe("micro");

  await expect(backend.save({ ...draft, externalEditor: "vim\nrm -rf" })).rejects.toThrow("Invalid General settings");
  await expect(backend.save({ ...draft, externalEditor: "  vim  " })).rejects.toThrow("Invalid General settings");
  expect("externalEditor" in JSON.parse(readFileSync(user, "utf8"))).toBe(false);
});

test("a Project externalEditor wins over the User value, as in Pi", () => {
  const user = join(dir, "user"), project = join(dir, "project");
  mkdirSync(user); mkdirSync(join(project, ".pi"), { recursive: true });
  writeFileSync(join(user, "settings.json"), JSON.stringify({ externalEditor: "nvim" }));
  writeFileSync(join(project, ".pi", "settings.json"), JSON.stringify({ externalEditor: "code --wait" }));
  const backend = createGeneralBackend(SettingsManager.create(project, user, { projectTrusted: true }), { env: { PATH: bin } });
  expect(backend.read().values.externalEditor).toBe("nvim");
  expect(backend.read().effective.externalEditor).toBe("code --wait"); expect(backend.read().sources.externalEditor).toBe("Project");
});

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test("the hub drafts a custom Ctrl+G command, saves it to settings.json and then offers Ctrl+R", async () => {
  process.env.PI_CODING_AGENT_DIR = dir;
  try {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ theme: "dark" }));
    const listeners = new Map<string, Function[]>(), commands = new Map<string, any>();
    let component: any, close = () => {};
    const pi: any = {
      events: { on: (name: string, handler: Function) => { listeners.set(name, [...(listeners.get(name) ?? []), handler]); return () => {}; },
        emit: (name: string, payload: unknown) => listeners.get(name)?.forEach(handler => handler(payload)) },
      on: () => () => {}, registerCommand: (name: string, options: any) => commands.set(name, options), getCommands: () => [], getThinkingLevel: () => "medium",
    };
    const ctx: any = {
      mode: "tui", hasUI: true, cwd: dir, model: undefined, isIdle: () => true, hasPendingMessages: () => false, isProjectTrusted: () => false,
      sessionManager: { getSessionId: () => "s" },
      ui: { theme, notify() {}, getEditorText: () => "", setEditorText() {},
        custom: (factory: any) => new Promise(resolve => {
          close = () => resolve(undefined);
          component = factory({ terminal: { rows: 40, columns: 120 }, requestRender() {}, hasOverlay: () => false, getFocusedComponent: () => null }, theme, {}, resolve);
        }) },
    };
    settingsHub(pi);
    registerOwner(pi, "s", { id: "x", title: "X", tabs: ["ask"], rows: () => [] });
    const running = commands.get("settings-hub").handler("", ctx);
    await tick();
    const screen = () => stripTerminalSequences(component.render(120).join("\n"));
    const keys = (...input: string[]) => input.forEach(data => component.handleInput(data));
    expect(screen()).toContain("Ctrl+G editor ↻");
    // Picking Custom… moves to the command row instead of changing anything.
    keys("\x1b[B", "\x1b[B", "\r", ..."Custom", "\r");
    expect(screen()).toContain("Custom editor: press Enter on Ctrl+G command");
    keys("\r", ..."my-editor --wait", "\r");
    expect(screen()).toContain("Ctrl+G command: my-editor --wait · unsaved");
    expect(screen()).not.toContain("Reload needed");
    keys("\x1b[F", "\x1b[A", "\x1b[A", "\x1b[A", "\r"); // End → Close; ↑ Default, Undo, Save
    await tick(); await tick();
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"))).toEqual({ theme: "dark", quietStartup: false, collapseChangelog: false, externalEditor: "my-editor --wait" });
    expect(screen()).toContain("↻ Reload needed · Ctrl+R");
    close(); await running;
  } finally { delete process.env.PI_CODING_AGENT_DIR; }
});
