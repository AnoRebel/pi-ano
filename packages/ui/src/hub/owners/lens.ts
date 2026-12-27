import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { agentDir, backupFile, type SettingsOwner, type SettingsRow } from "@anorebel/pi-ano-shared";

/** pi-lens through its documented user config (docs/globalconfig.md); it reads the file once, when Pi starts. */
type Json = Record<string, unknown>;
interface Entry { key: string; label: string; group: string; help: string; default: boolean | string; choices?: { label: string; value: string }[] }
const MAIN = "pi-lens", CHECKS = "pi-lens checks";
const ENTRIES: Entry[] = [
  { key: "lens.enabled", label: "pi-lens", group: MAIN, default: true, help: "Off: every session starts without its checks, guards and box. /lens-toggle switches it for the open session only." },
  { key: "widget.visible", label: "Box by the input", group: MAIN, default: true, help: "Its error and warning rows. The sidebar's DIAGNOSTICS panel shows the same findings. /lens-widget-toggle switches it for the open session only." },
  { key: "widget.position", label: "Box position", group: MAIN, default: "belowEditor", choices: [{ label: "Below the input", value: "belowEditor" }, { label: "Above the input", value: "aboveEditor" }], help: "Where the box is drawn." },
  { key: "widget.hideWhenClean", label: "Hide the box when clean", group: MAIN, default: false, help: "Only while no file has a finding. A finding stays until pi-lens checks that file again." },
  { key: "startup.mode", label: "Startup", group: MAIN, default: "full", choices: [{ label: "Full", value: "full" }, { label: "Quick", value: "quick" }, { label: "Minimal", value: "minimal" }], help: "How much it prepares when a session starts." },
  { key: "startup.scans.enabled", label: "Scan the project at startup", group: MAIN, default: true, help: "Whole-project scans in the background when a session starts." },
  { key: "contextInjection.enabled", label: "Tell the agent about findings", group: MAIN, default: true, help: "Adds findings to the agent's next turn. Off: the agent asks for them with its tools." },
  { key: "readGuard.enabled", label: "Read before edit", group: MAIN, default: true, help: "Refuses an edit to lines the agent has not read." },
  { key: "format.enabled", label: "Format files after edits", group: MAIN, default: true, help: "Runs the project's formatter on edited files." },
  { key: "autofix.enabled", label: "Apply automatic fixes", group: MAIN, default: true, help: "Lets linters fix what they can in edited files." },
  { key: "tests.enabled", label: "Run tests after edits", group: MAIN, default: true, help: "Runs the tests that belong to an edited file." },
  { key: "lsp.enabled", label: "Language servers", group: CHECKS, default: true, help: "Type errors and warnings from language servers. Off: per-language checkers instead." },
  ...([["astGrep", "ast-grep rules"], ["opengrep", "Opengrep security rules"], ["gitleaks", "Leaked secrets (gitleaks)"], ["govulncheck", "Go vulnerabilities"], ["typos", "Typos"], ["zizmor", "GitHub Actions (zizmor)"],
    ["knip", "Unused code (knip)"], ["deadCode", "Dead code"], ["jscpd", "Copied code (jscpd)"], ["madge", "Import cycles (madge)"], ["complexity", "Complexity"]] as const)
    .map(([key, label]) => ({ key: `${key}.enabled`, label, group: CHECKS, default: true, help: "Fewer checks make pi-lens lighter." })),
];

export function lensConfigPath(): string {
  const chosen = process.env.PI_LENS_CONFIG_PATH?.trim();
  if (chosen) return chosen.startsWith("~/") ? join(homedir(), chosen.slice(2)) : chosen;
  const canonical = join(homedir(), ".pi-lens", "config.json"), host = join(agentDir(), "extensions", "pi-lens.json");
  return !existsSync(canonical) && process.env.PI_CODING_AGENT_DIR && existsSync(host) ? host : canonical;
}
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
function read(path: string): Json {
  if (!existsSync(path)) return {};
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isObject(value)) throw new Error("not a JSON object");
  return value;
}
const get = (config: Json, key: string): unknown => key.split(".").reduce<unknown>((at, part) => (isObject(at) ? at[part] : undefined), config);
function put(config: Json, [part, ...rest]: string[], value: unknown): Json {
  return { ...config, [part!]: rest.length ? put(isObject(config[part!]) ? config[part!] as Json : {}, rest, value) : value };
}

/** Rows only when pi-lens is in Pi's packages. */
export function createLensOwner(): SettingsOwner {
  return {
    id: "pi-lens", title: "pi-lens", tabs: ["tools"],
    rows(): SettingsRow[] {
      const path = lensConfigPath();
      const location = (value: string, changeHint: string): SettingsRow => ({ id: "lens:location", label: "Settings file", group: MAIN, scope: "User", kind: "readonly", value, help: "pi-lens' own settings. A project's .pi-lens.json can override some of them.", changeHint });
      let config: Json;
      try { config = read(path); } catch { return [location("unreadable", `${path} is not valid JSON and is not overwritten; fix it first.`)]; }
      return [...ENTRIES.map((entry): SettingsRow => {
        const saved = get(config, entry.key), valid = entry.choices ? entry.choices.some(choice => choice.value === saved) : typeof saved === "boolean";
        return { id: `lens:${entry.key}`, label: entry.label, group: entry.group, scope: "User", kind: entry.choices ? "choice" : "toggle",
          value: valid ? saved as boolean | string : entry.default, ...(entry.choices ? { choices: entry.choices } : {}), help: `${entry.help} Applies when Pi restarts.` };
      }), location(path, `Other keys: edit ${path}.`)];
    },
    set(id, value) {
      const entry = ENTRIES.find(item => `lens:${item.key}` === id);
      if (!entry || !(entry.choices ? entry.choices.some(choice => choice.value === value) : typeof value === "boolean")) throw new Error("Invalid pi-lens setting");
      const path = lensConfigPath(), next = put(read(path), entry.key.split("."), value);
      mkdirSync(dirname(path), { recursive: true });
      if (existsSync(path)) backupFile(path);
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`);
      renameSync(temporary, path);
      return "Saved to pi-lens' settings · applies when Pi restarts";
    },
  };
}
