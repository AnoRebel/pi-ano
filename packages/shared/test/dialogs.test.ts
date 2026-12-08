import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dialogConfig, dialogPlacement } from "../src/dialogs";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-dialogs-"));
  process.env.PI_CODING_AGENT_DIR = dir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("dialog placement", () => {
  test("defaults to inline, with the settings hub centered", () => {
    expect(dialogPlacement()).toBe("inline");
    expect(dialogPlacement("ask")).toBe("inline");
    expect(dialogPlacement("permissions")).toBe("inline");
    expect(dialogPlacement("subagent")).toBe("inline");
    expect(dialogPlacement("settings")).toBe("centered");
  });

  test("per-dialog overrides win over the default", () => {
    mkdirSync(join(dir, "pi-ano"), { recursive: true });
    writeFileSync(
      join(dir, "pi-ano", "dialogs.json"),
      JSON.stringify({ default: "centered", perDialog: { ask: "auto", permissions: "inline" } }),
    );
    expect(dialogPlacement("settings")).toBe("centered");
    expect(dialogPlacement("ask")).toBe("auto");
    expect(dialogPlacement("permissions")).toBe("inline");
    expect(dialogPlacement("subagent")).toBe("centered");
  });

  test("ignores unknown dialog ids so a newer config still loads", () => {
    mkdirSync(join(dir, "pi-ano"), { recursive: true });
    writeFileSync(join(dir, "pi-ano", "dialogs.json"), JSON.stringify({ perDialog: { future: "centered" } }));
    expect(dialogConfig().perDialog).not.toHaveProperty("future");
  });

  test("rejects an invalid placement value", () => {
    mkdirSync(join(dir, "pi-ano"), { recursive: true });
    writeFileSync(join(dir, "pi-ano", "dialogs.json"), JSON.stringify({ default: "floating" }));
    expect(() => dialogConfig()).toThrow(/dialogs/);
  });
});
