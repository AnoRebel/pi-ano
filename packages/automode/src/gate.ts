import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export type GateAction = "allow" | "deny" | "ask";

export interface GateDecision {
  action: GateAction;
  reason: string;
}

export interface Rule {
  kind: "allow" | "deny";
  match: "command" | "path";
  pattern: string;
}

export interface ToolCall {
  tool: string;
  command?: string;
  path?: string;
}

export interface GateOptions {
  cwd: string;
  agentDir: string;
  toolkitRoot?: string;
  protectedExtra?: readonly string[];
}

export class RuleError extends Error {
  constructor(message: string) {
    super(`invalid rule: ${message}`);
    this.name = "RuleError";
  }
}

const SENSITIVE_NAMES = new Set(["auth.json", "credentials.json", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", ".netrc", ".npmrc", ".pgpass", ".git-credentials", ".pypirc"]);
const SENSITIVE_PREFIXES = [".env"];
const SENSITIVE_SUFFIXES = [".pem", ".key", ".p12", ".pfx"];
// every file under these directories is a secret (~/.ssh/config, ~/.aws/credentials, ~/.kube/config)
const SENSITIVE_DIRS = new Set([".ssh", ".aws", ".kube", ".gnupg", ".docker"]);
// writes anywhere under these are refused (nested repos, a parent's .git, ~/.pi)
const PROTECTED_DIRS = new Set([".git", ".pi"]);

/** Thrown for a path the gate can't read the way Pi's tools would: the call is denied. */
export class PathError extends Error {}

/** Resolves a target the way Pi's file tools do (`@` prefix, `~`, file:// URLs), then follows symlinks. */
export function canonicalPath(path: string, cwd: string): string {
  let target = path.startsWith("@") ? path.slice(1) : path;
  // like Pi: only file:// is a URL; `file:/x` is a relative path
  if (target.startsWith("file://")) {
    try {
      target = fileURLToPath(target);
    } catch {
      throw new PathError(`unreadable file URL: ${path}`);
    }
  }
  if (target === "~") target = homedir();
  else if (target.startsWith("~/")) target = join(homedir(), target.slice(2));
  return realish(resolve(realish(resolve(cwd)), target));
}

/** realpath of the nearest existing ancestor, with the missing tail appended. */
function realish(path: string): string {
  let head = path;
  const tail: string[] = [];
  while (!existsSync(head)) {
    const parent = dirname(head);
    if (parent === head) return path;
    tail.unshift(basename(head));
    head = parent;
  }
  try {
    return join(realpathSync(head), ...tail);
  } catch {
    return path;
  }
}

/** Throws a RuleError for a pattern the gate can't compile; config loading reports it early. */
export function checkPattern(pattern: string): void {
  globToRegExp(pattern);
}

function globToRegExp(pattern: string): RegExp {
  if (!pattern.trim()) throw new RuleError("empty pattern");
  const opens = pattern.split("[").length - 1;
  const closes = pattern.split("]").length - 1;
  if (opens !== closes) throw new RuleError(`unbalanced bracket in ${pattern}`);
  let source = "^";
  for (const char of pattern) {
    if (char === "*") source += ".*";
    else if (char === "?") source += ".";
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${source}$`);
}

const compiled = new WeakMap<Rule, RegExp>();
function matcher(rule: Rule): RegExp {
  const existing = compiled.get(rule);
  if (existing) return existing;
  const regex = globToRegExp(rule.pattern);
  compiled.set(rule, regex);
  return regex;
}

function prepare(rules: readonly Rule[]): void {
  for (const rule of rules) {
    if (rule.match !== "command" && rule.match !== "path") throw new RuleError(`unknown match ${String(rule.match)}`);
    if (rule.kind !== "allow" && rule.kind !== "deny") throw new RuleError(`unknown kind ${String(rule.kind)}`);
    matcher(rule);
  }
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

const foldName = (part: string): string => part.toLowerCase().replace(/[. ]+$/, (tail) => (part === tail ? tail : ""));

function isSensitiveName(path: string): boolean {
  const name = foldName(basename(path));
  if (path.split(sep).slice(0, -1).some((part) => SENSITIVE_DIRS.has(foldName(part)))) return true;
  return (
    SENSITIVE_NAMES.has(name) ||
    SENSITIVE_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
    SENSITIVE_SUFFIXES.some((suffix) => name.endsWith(suffix))
  );
}

export interface ProtectedMatch {
  reason: string;
}

/** Writes here are refused regardless of rules, classifier or approval. */
export function protectedWrite(path: string, options: GateOptions): ProtectedMatch | undefined {
  const target = canonicalPath(path, options.cwd);
  const cwd = canonicalPath(".", options.cwd);
  // lower-cased (and trailing dots/spaces dropped, as Windows does): case-insensitive filesystems
  // reach .git through .GIT; on case-sensitive ones this only protects a little more
  const parts = target.split(sep).map(foldName);
  const folded = parts.join(sep);
  if (inside(canonicalPath(options.agentDir, options.cwd), target)) return { reason: `protected: Pi agent directory (${target})` };
  if (parts.includes(".pi")) return { reason: `protected: .pi configuration (${target})` };
  if (parts.some((part) => PROTECTED_DIRS.has(part))) return { reason: `protected: Git metadata (${target})` };
  const name = parts.at(-1) ?? "";
  if (parts.includes(".circleci") || name === ".gitlab-ci.yml" || folded.includes(`${sep}.github${sep}workflows${sep}`)) {
    return { reason: `protected: CI configuration (${target})` };
  }
  if (options.toolkitRoot && inside(canonicalPath(options.toolkitRoot, options.cwd), target)) {
    return { reason: `protected: installed toolkit configuration (${target})` };
  }
  for (const extra of options.protectedExtra ?? []) {
    if (inside(canonicalPath(extra, cwd), target)) return { reason: `protected: ${extra} (${target})` };
  }
  if (isSensitiveName(target)) return { reason: `protected: secret file (${target})` };
  return undefined;
}

/** Reads here require a human decision. */
export function sensitiveRead(path: string, options: GateOptions): ProtectedMatch | undefined {
  const target = canonicalPath(path, options.cwd);
  if (inside(canonicalPath(options.agentDir, options.cwd), target)) return { reason: `sensitive: Pi agent directory (${target})` };
  if (isSensitiveName(target)) return { reason: `sensitive: secret file (${target})` };
  return undefined;
}

const relativePath = (path: string, cwd: string): string => {
  const target = canonicalPath(path, cwd);
  const rel = relative(canonicalPath(".", cwd), target);
  return (rel.startsWith("..") || isAbsolute(rel) ? target : rel).split("\\").join("/");
};

/** Shell syntax that can run more than the command an allow rule names. */
export const SHELL_SYNTAX = /[;&|<>`$(){}\n\r]/;

const WRAPPERS = /^(?:(?:sudo|command|builtin|exec|nohup|time|nice|env|xargs|then|else|do|if|while|until|!)\s+|[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/;

/**
 * The command and each sub-command between chaining and grouping operators, whitespace collapsed,
 * escapes and quotes dropped, and leading wrappers (sudo, env A=1, if/then, !) removed.
 * ponytail: deny rules are best-effort against an adversarial shell; the protected paths are the hard line.
 */
function commandParts(command: string): string[] {
  const clean = (part: string) => part.replace(/[\\'"]/g, "").trim().replace(/\s+/g, " ").replace(WRAPPERS, "");
  return [clean(command), ...command.split(/[;&|\n\r{}]+|\$\(|`|\(|\)/).map(clean)].filter(Boolean);
}

function matches(rule: Rule, call: ToolCall, options: GateOptions): boolean {
  if (rule.match === "command") {
    if (call.command === undefined) return false;
    // deny: any part matching blocks; allow: only a plain command, the whole of it
    if (rule.kind === "deny") return commandParts(call.command).some((part) => matcher(rule).test(part));
    return !SHELL_SYNTAX.test(call.command) && matcher(rule).test(commandParts(call.command)[0] ?? "");
  }
  if (call.path === undefined) return false;
  const candidates = [relativePath(call.path, options.cwd)];
  if (isAbsolute(rule.pattern)) candidates.push(canonicalPath(call.path, options.cwd));
  return candidates.some((candidate) => matcher(rule).test(candidate));
}

const ruleReason = (rule: Rule): string => `rule: ${rule.pattern}`;

/**
 * Deterministic gate: deny rules, then protected locations, then allow rules,
 * then ask. An invalid rule set throws instead of silently ignoring a rule.
 */
export function evaluate(call: ToolCall, rules: readonly Rule[], options: GateOptions): GateDecision {
  prepare(rules);
  try {
    return evaluatePaths(call, rules, options);
  } catch (error) {
    if (error instanceof PathError) return { action: "deny", reason: error.message };
    throw error;
  }
}

function evaluatePaths(call: ToolCall, rules: readonly Rule[], options: GateOptions): GateDecision {
  for (const rule of rules) {
    if (rule.kind === "deny" && matches(rule, call, options)) return { action: "deny", reason: ruleReason(rule) };
  }

  const pathCall = call.tool === "read" || call.tool === "write" || call.tool === "edit";
  if (call.tool === "write" || call.tool === "edit") {
    if (!call.path) return { action: "ask", reason: "unverified: no target path" };
    const protectedPath = protectedWrite(call.path, options);
    if (protectedPath) return { action: "deny", reason: protectedPath.reason };
    const target = canonicalPath(call.path, options.cwd);
    if (pathCall && !inside(canonicalPath(".", options.cwd), target)) {
      return { action: "ask", reason: `outside workspace: ${target}` };
    }
  }

  if (call.tool !== "write" && call.tool !== "edit" && call.path) {
    const sensitive = sensitiveRead(call.path, options);
    if (sensitive) return { action: "ask", reason: sensitive.reason };
  }

  for (const rule of rules) {
    if (rule.kind === "allow" && matches(rule, call, options)) return { action: "allow", reason: ruleReason(rule) };
  }

  return { action: "ask", reason: "unresolved: no rule, classifier or approval" };
}
