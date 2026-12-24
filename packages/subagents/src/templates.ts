// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { existsSync, readFileSync, statSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as pi from "@earendil-works/pi-coding-agent";
import type { Config, Profile, Task } from "./types.ts";
import { keys, modelName, object, text, thinkingLevel } from "./validation.ts";
import { acpName, parseLimits, parseTools } from "./config.ts";

/** Starter for agent-authored templates. It is a guide to copy, never a launchable role. */
export const STARTER = fileURLToPath(new URL("../skills/subagents/template.md", import.meta.url));
/** Built-in agents (scout, planner, worker, reviewer, oracle, delegate); any user or project template of the same name wins. */
export const BUILTIN = fileURLToPath(new URL("../agents", import.meta.url));
const WRITE_TOOLS = ["bash", "edit", "write"];
export const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_TEMPLATE_BYTES = 32768;

export interface TemplateFolders { global: string; project?: string }
export interface SkippedTemplate { source: string; error: string }
export interface Templates {
  templates: Map<string, Profile>;
  /** Names whose highest-precedence file failed to load: never silently fall back to another file. */
  broken: Map<string, string>;
  skipped: SkippedTemplate[];
  folders: TemplateFolders;
  /** The project folder exists but could not be read, so no template name can be resolved safely. */
  unreadable?: string;
}

/**
 * Project templates become sub-agent system prompt text, so they need an explicit,
 * saved trust decision for the target directory (or an ancestor) in Pi's trust store.
 * The owning session's trust flag is not enough: Pi treats a project with no
 * trust-requiring resources as trusted without asking, and a task may target any cwd.
 * Fails closed when the host has no trust store API.
 */
export function projectTrusted(agentDir: string, cwd: string): boolean {
  const Store = (pi as { ProjectTrustStore?: new (dir: string) => { get(cwd: string): boolean | null } }).ProjectTrustStore;
  if (typeof Store !== "function") return false;
  try { return new Store(agentDir).get(cwd) === true; } catch { return false; }
}

/** `trusted` must be a positive trust decision for this exact target; see projectTrusted. */
export function templateFolders(agentDir: string, cwd: string, trusted: boolean): TemplateFolders {
  return {
    global: path.join(agentDir, "subagent-templates"),
    ...(trusted ? { project: path.join(cwd, ".pi", "subagent-templates") } : {}),
  };
}

export function parseTemplate(contents: string, source: string): Profile {
  if (Buffer.byteLength(contents) > MAX_TEMPLATE_BYTES) throw new Error(`Template too large: ${source}`);
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(contents);
  if (!match) throw new Error(`Missing YAML frontmatter: ${source}`);
  let raw: unknown;
  try {
    // Pi's own frontmatter parser (yaml underneath), so this package adds no dependency.
    raw = pi.parseFrontmatter(contents).frontmatter;
  } catch (error) {
    throw new Error(`Invalid YAML frontmatter: ${source}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const data = object(raw, source);
  keys(data, ["name", "description", "mode", "model", "thinking", "tools", "timeoutMs", "maxTurns", "maxTokens", "maxCostUsd", "skills", "preferredSkills", "extensions", "memory", "acp"], source);
  const name = text(data.name, "template name", 64);
  if (!NAME.test(name)) throw new Error(`Invalid template name: ${name}`);
  if (path.basename(source, ".md") !== name) throw new Error(`Template name must match filename: ${source}`);
  if (data.mode !== "inspect" && data.mode !== "edit") throw new Error(`Template '${name}' needs mode: inspect or edit`);
  const tools = data.tools === undefined ? undefined : parseTools(data.tools, `${name}.tools`);
  if (data.mode === "inspect" && tools?.some(tool => WRITE_TOOLS.includes(tool))) throw new Error(`Template '${name}': bash, edit and write need mode: edit`);
  const skills = data.skills === undefined ? undefined : paths(data.skills, `${name}.skills`, source);
  const preferredSkills = data.preferredSkills === undefined ? undefined : paths(data.preferredSkills, `${name}.preferredSkills`, source);
  if (preferredSkills?.some(skill => !NAME.test(skill))) throw new Error(`Template '${name}': preferredSkills are skill names`);
  const extensions = data.extensions === undefined ? undefined : paths(data.extensions, `${name}.extensions`, source);
  // Extension tools are not limited by mode, so only edit agents may load extra extensions.
  if (extensions?.length && data.mode !== "edit") throw new Error(`Template '${name}': extensions need mode: edit`);
  if (data.memory !== undefined && typeof data.memory !== "boolean") throw new Error(`Template '${name}': memory must be true or false`);
  return {
    name, description: text(data.description, "description", 512), mode: data.mode,
    model: data.model === undefined ? undefined : modelName(data.model),
    thinking: data.thinking === undefined ? undefined : thinkingLevel(data.thinking),
    ...(tools ? { tools } : {}), ...parseLimits(data, name),
    ...(skills ? { skills } : {}), ...(preferredSkills ? { preferredSkills } : {}), ...(extensions ? { extensions } : {}), ...(data.memory ? { memory: true } : {}),
    ...(data.acp === undefined ? {} : { acp: acpName(data.acp, `${name}.acp`) }),
    prompt: text(match[2], "role prompt", 30000).trim(), source,
  };
}

/** Skill or extension entries: names stay as they are; paths resolve against home (~) or the template's folder. */
function paths(value: unknown, label: string, source: string): string[] {
  if (!Array.isArray(value) || value.length > 16) throw new Error(`${label} must be a list of at most 16 entries`);
  return value.map(item => {
    const entry = text(item, label, 4096);
    if (entry.startsWith("~/")) return path.join(os.homedir(), entry.slice(2));
    if (entry.includes("/") || entry.includes("\\") || entry.startsWith(".")) return path.resolve(path.dirname(source), entry);
    if (!NAME.test(entry)) throw new Error(`${label}: '${entry}' is not a name or a path`);
    return entry;
  });
}

export interface LoadOptions {
  /** Include the built-in agents (lowest precedence). */
  builtin?: boolean;
  /** Agents registered by other extensions at runtime; above built-ins, below files. */
  runtime?: ReadonlyMap<string, Profile>;
}
/** Flat, regular Markdown files. Project templates override global ones, which override runtime and built-in agents, by name. */
export async function loadTemplates(agentDir: string, cwd: string, trusted: boolean, options: LoadOptions = {}): Promise<Templates> {
  const folders = templateFolders(agentDir, cwd, trusted);
  const templates = new Map<string, Profile>();
  const broken = new Map<string, string>();
  const skipped: SkippedTemplate[] = [];
  let unreadable: string | undefined;
  const roots = [...(options.builtin ? [BUILTIN] : []), "runtime", folders.global, ...(folders.project ? [folders.project] : [])];
  for (const root of roots) {
    if (root === "runtime") {
      for (const [name, profile] of options.runtime ?? []) { templates.set(name, profile); broken.delete(name); }
      continue;
    }
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      const message = errorMessage(error).slice(0, 512);
      skipped.push({ source: root, error: message });
      // An unchecked higher-precedence folder could hold an override for any name.
      if (root === folders.project) unreadable = message;
      continue;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const source = path.join(root, entry.name);
      try {
        if ((await stat(source)).size > MAX_TEMPLATE_BYTES) throw new Error(`Template too large: ${source}`);
        const template = parseTemplate(await readFile(source, "utf8"), source);
        templates.set(template.name, template);
        broken.delete(template.name);
      } catch (error) {
        // One broken file must not disable the others; list discloses what was skipped and why.
        // A broken override hides any lower-precedence file with that name instead of falling back to it.
        const message = errorMessage(error).slice(0, 512);
        skipped.push({ source, error: message });
        const name = entry.name.slice(0, -3);
        templates.delete(name);
        broken.set(name, message);
      }
    }
  }
  return { templates, broken, skipped, folders, ...(unreadable ? { unreadable } : {}) };
}

/** A task's effective role: an optional saved template plus optional inline instructions. */
export function resolveRole(task: Task, templates: ReadonlyMap<string, Profile>, broken: ReadonlyMap<string, string> = new Map(), unreadable?: string, profiles: Config["agents"] = {}): Profile {
  if (task.template !== undefined && unreadable) throw new Error(`Template '${task.template}' cannot be resolved: the project template folder is unreadable (${unreadable}). Inline roles still work.`);
  const failure = task.template === undefined ? undefined : broken.get(task.template);
  if (failure) throw new Error(`Template '${task.template}' failed to load: ${failure}`);
  const template = task.template === undefined ? undefined : templates.get(task.template);
  if (task.template !== undefined && !template) throw new Error(`Unknown template '${task.template}'. Use list to see saved templates, or pass inline role instructions.`);
  // No mode and no template: read-only. Edit is never assumed.
  const mode = task.mode ?? template?.mode ?? "inspect";
  const prompt = [template?.prompt, task.role].filter((part): part is string => Boolean(part)).join("\n\n");
  const name = task.name ?? template?.name ?? (mode === "edit" ? "worker" : "inspector");
  // A settings profile, keyed by template (else run) name, overrides the template's model, thinking, tools and limits.
  const override = profiles[template?.name ?? name];
  const { model, thinking, tools, timeoutMs, maxTurns, maxTokens, maxCostUsd, acp } = { ...template, ...(override ?? {}) };
  if (mode === "inspect" && tools?.some(tool => WRITE_TOOLS.includes(tool))) throw new Error(`Agent '${name}' lists bash, edit or write; run it in edit mode`);
  return {
    name, description: template?.description ?? "Inline role", mode, prompt,
    ...(model ? { model } : {}), ...(thinking ? { thinking } : {}), ...(tools ? { tools } : {}),
    ...(timeoutMs ? { timeoutMs } : {}), ...(maxTurns ? { maxTurns } : {}), ...(maxTokens ? { maxTokens } : {}), ...(maxCostUsd ? { maxCostUsd } : {}),
    // A profile's skills replace the template's skills and preferred skills (`[]` turns them off).
    ...(override?.skills ? { skills: override.skills } : {
      ...(template?.skills ? { skills: template.skills } : {}), ...(template?.preferredSkills ? { preferredSkills: template.preferredSkills } : {}),
    }),
    ...(template?.extensions ? { extensions: template.extensions } : {}),
    ...(template?.memory ? { memory: true } : {}),
    ...(task.acp ?? acp ? { acp: task.acp ?? acp } : {}),
    source: template?.source ?? "inline",
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Skill files a child loads: listed skills must exist (by path, or by a name this session has);
 * preferred skills are added when the session has them and skipped silently when it does not.
 */
export function childSkills(profile: Pick<Profile, "name" | "skills" | "preferredSkills">, known: ReadonlyMap<string, string> | undefined, exists: (file: string) => boolean = existsSync): string[] {
  const required = (profile.skills ?? []).map(skill => {
    const found = path.isAbsolute(skill) ? skill : known?.get(skill);
    if (!found || !exists(found)) throw new Error(`Agent '${profile.name}': skill '${skill}' not found${path.isAbsolute(skill) ? "" : " among this session's skills"}`);
    return found;
  });
  const preferred = (profile.preferredSkills ?? []).map(skill => known?.get(skill)).filter((file): file is string => !!file && exists(file));
  return [...new Set([...required, ...preferred])];
}

/** Pi's skills header in the system prompt, once per child that has any skill. */
const LISTING_HEADER = 300;
/**
 * Which of an agent's preferred skills this session has, and about how many tokens their listing adds to
 * each child's system prompt: Pi lists name, description and location; bodies are read on demand.
 */
export function skillListing(names: readonly string[], known: ReadonlyMap<string, string>): { found: string[]; missing: string[]; tokens: number } {
  const found: string[] = [], missing: string[] = [];
  let chars = 0;
  for (const name of names) {
    const file = known.get(name);
    if (!file || !existsSync(file)) { missing.push(name); continue; }
    found.push(name);
    let description = "";
    try {
      const skill = statSync(file).isDirectory() ? path.join(file, "SKILL.md") : file;
      const data = pi.parseFrontmatter(readFileSync(skill, "utf8")).frontmatter as { description?: unknown };
      if (typeof data.description === "string") description = data.description;
    } catch { /* Counted without its description. */ }
    chars += 80 + name.length + description.length + file.length;
  }
  return { found, missing, tokens: found.length ? Math.ceil((LISTING_HEADER + chars) / 4) : 0 };
}

/** For planners: the person's own agents (template files and runtime ones), which a plan may use besides the built-in ones. */
export async function customAgentsNote(agentDir: string, cwd: string, runtime?: ReadonlyMap<string, Profile>): Promise<string> {
  const { templates } = await loadTemplates(agentDir, cwd, projectTrusted(agentDir, cwd), { builtin: true, runtime });
  const own = [...templates.values()].filter(({ source }) => !source.startsWith(BUILTIN)).slice(0, 24);
  if (!own.length) return "";
  return "\n\nThe person's own agents, usable as template too; prefer one whose description fits the task:\n"
    + own.map(({ name, mode, description }) => `- ${name} (${mode}): ${description.replace(/\s+/g, " ").slice(0, 200)}`).join("\n");
}
