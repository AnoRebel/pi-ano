import { existsSync, readFileSync } from "node:fs";
import { configPath, saveConfig, type SettingsOwner, type SettingsRow } from "@anorebel/pi-ano-shared";
import { DEFAULT_CONFIG, loadSubagentsConfig } from "./config.ts";
import { THINKING_LEVELS, type Config } from "./types.ts";

/** /btw thinking: "" follows the main agent's level. */
const THINKING = [{ label: "Same as the agent", value: "", description: "The main agent's current level" },
  ...THINKING_LEVELS.map(level => ({ label: level, value: level }))];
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
        { id: "subagents:btw.model", label: "Side question (/btw) model", group: "Side questions", scope: "Owner", kind: "model", optional: true, value: config.btw.model ?? "",
          help: "The model /btw, /btw:ask and /btw:tangent use, and /btw:summarize. Off: the main agent's model. A cheaper model keeps side questions cheap." },
        { id: "subagents:btw.thinking", label: "Side question thinking", group: "Side questions", scope: "Owner", kind: "choice", value: config.btw.thinking ?? "", choices: THINKING,
          help: "Thinking level for side questions; a model without it uses its nearest level." },
      ] satisfies SettingsRow[];
    },
    set(id, value) {
      const { broken } = read();
      if (broken) throw new Error(`subagents.json is invalid and is not overwritten; fix it first: ${broken}`);
      const key = id.slice("subagents:".length);
      if (key === "btw.model" || key === "btw.thinking") {
        const field = key.slice(4);
        if (typeof value !== "string" || (field === "model" ? value !== "" && !/^[^/\s:]+\/[^\s:]+$/.test(value) : !THINKING.some(entry => entry.value === value))) throw new Error(`${id} cannot be set to that value`);
        const raw = rawConfig();
        const btw = { ...(raw.btw && typeof raw.btw === "object" && !Array.isArray(raw.btw) ? raw.btw as Record<string, unknown> : {}) };
        if (value) btw[field] = value; else delete btw[field];
        const { btw: _old, ...rest } = raw;
        saveConfig("subagents", Object.keys(btw).length ? { ...rest, btw } : rest);
        return "Saved to subagents.json · the next side question uses it";
      }
      const valid = ((key === "failureOutput" || key === "mentions") && typeof value === "boolean")
        || (key === "backgroundKey" && KEYS.some(entry => entry.value === value));
      if (!valid) throw new Error(`${id} cannot be set to that value`);
      saveConfig("subagents", { ...rawConfig(), [key]: value });
      return "Saved to subagents.json · applies after /reload";
    },
  };
}
