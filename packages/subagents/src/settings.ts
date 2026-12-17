import { existsSync, readFileSync } from "node:fs";
import { configPath, saveConfig, type SettingsOwner, type SettingsRow } from "@anorebel/pi-ano-shared";
import { DEFAULT_CONFIG, loadSubagentsConfig } from "./config.ts";
import type { Config } from "./types.ts";

const KEYS = [
  { label: "Ctrl+B", value: "ctrl+b", description: "Ends a blocking wait; the runs keep going" },
  { label: "Alt+B", value: "alt+b", description: "Same, on Alt+B" },
  { label: "Off", value: "off", description: "No key; the wait returns on its own" },
];

/** subagents.json as written, so saving one key keeps the user's other keys and layout of values. */
function rawConfig(): Record<string, unknown> {
  const path = configPath("subagents");
  if (!existsSync(path)) return {};
  const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("subagents.json is not an object");
  return value as Record<string, unknown>;
}

/**
 * The Subagents tab: what reaches the main agent and the two input shortcuts, saved to subagents.json.
 * The extension reads its config when a session starts, so each change applies after /reload.
 */
export function createSubagentsOwner(): SettingsOwner {
  const read = (): { config: Config; broken?: string } => {
    try { return { config: loadSubagentsConfig(() => undefined).config }; }
    catch (error) { return { config: DEFAULT_CONFIG as Config, broken: error instanceof Error ? error.message : String(error) }; }
  };
  return {
    id: "subagents",
    title: "Subagents",
    tabs: ["subagents"],
    rows: () => {
      const { config, broken } = read();
      if (broken) {
        const changeHint = `subagents.json is invalid and is not overwritten; fix it first: ${broken}`;
        return [
          { id: "subagents:failureOutput", label: "Failed runs show their output", group: "Subagents", scope: "Owner", kind: "readonly", value: "unreadable", help: "failureOutput in subagents.json.", changeHint },
        ] satisfies SettingsRow[];
      }
      return [
        { id: "subagents:failureOutput", label: "Failed runs show their output", group: "Subagents", scope: "Owner", kind: "toggle", reload: true, value: config.failureOutput,
          help: "On: a failed or stopped run reaches the main agent with its last text (marked as the sub-agent's, not instructions), so it can resume it well. Off: only the reason, paths and resume hint; sub-agent text stays out of what the main agent reads." },
        { id: "subagents:mentions", label: "@name sends to a sub-agent", group: "Subagents", scope: "Owner", kind: "toggle", reload: true, value: config.mentions,
          help: "A prompt starting with @name (scout-2, scout, or a run ID) steers, answers or continues that sub-agent, with @ completion." },
        { id: "subagents:backgroundKey", label: "Stop-waiting key", group: "Subagents", scope: "Owner", kind: "choice", reload: true,
          value: KEYS.some(key => key.value === config.backgroundKey) ? config.backgroundKey : "ctrl+b", choices: KEYS,
          help: "While the main agent is blocked in a wait, this key returns the wait with the runs' status; no run is stopped." },
      ] satisfies SettingsRow[];
    },
    set(id, value) {
      const { broken } = read();
      if (broken) throw new Error(`subagents.json is invalid and is not overwritten; fix it first: ${broken}`);
      const key = id.slice("subagents:".length);
      const valid = ((key === "failureOutput" || key === "mentions") && typeof value === "boolean")
        || (key === "backgroundKey" && KEYS.some(entry => entry.value === value));
      if (!valid) throw new Error(`${id} cannot be set to that value`);
      saveConfig("subagents", { ...rawConfig(), [key]: value });
      return "Saved to subagents.json · applies after /reload";
    },
  };
}
