import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { INVISIBLE, invocations, invocationTexts, parseShell, type Invocation } from "./shell.js";

export type GateAction = "allow" | "deny" | "ask";

export interface GateDecision {
  action: GateAction;
  reason: string;
  /** Only a human may settle this ask: no grant, routine allowance, classifier or allow-all. */
  human?: true;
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

const SENSITIVE_NAMES = new Set(["auth.json", "credentials.json", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", "id_xmss", ".netrc", ".npmrc", ".pgpass", ".git-credentials", ".pypirc", ".envrc", "authorized_keys"]);
const SENSITIVE_PREFIXES = [".env"];
const SENSITIVE_SUFFIXES = [".pem", ".key", ".p12", ".pfx"];
// every file under these directories is a secret (~/.ssh/config, ~/.aws/credentials, ~/.kube/config)
const SENSITIVE_DIRS = new Set([".ssh", ".aws", ".kube", ".gnupg", ".docker"]);
// writes anywhere under these are refused (nested repos, a parent's .git, ~/.pi)
const PROTECTED_DIRS = new Set([".git", ".pi"]);
// shell startup files run in every new shell: writing them is persistence, not project work
const STARTUP_FILES = new Set([".bashrc", ".bash_profile", ".bash_login", ".bash_logout", ".profile", ".zshrc", ".zshenv", ".zprofile", ".zlogin", ".zlogout", ".kshrc", ".cshrc", ".tcshrc"]);
const SYSTEM_STARTUP = ["/etc/profile", "/etc/profile.d", "/etc/environment", "/etc/bash.bashrc", "/etc/zsh", "/etc/zshrc", "/etc/zshenv", "/etc/sudoers", "/etc/sudoers.d", "/etc/cron.d", "/etc/crontab", "/etc/systemd", "/etc/ld.so.preload"];

/** Thrown for a path the gate can't read the way Pi's tools would: the call is denied. */
export class PathError extends Error {}

/**
 * Resolves a target the way Pi's file tools do (`~`, file:// URLs), then follows symlinks.
 * A leading `@` is kept, as Pi 1.11 does; `evaluate` also checks the stripped form Pi 1.10 used.
 */
export function canonicalPath(path: string, cwd: string): string {
  return realish(resolve(realish(resolve(cwd)), expandPath(path)));
}

/** `~` and file:// URLs, as Pi expands them; `..` stays as written. */
function expandPath(path: string): string {
  let target = path;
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
  return target;
}

/**
 * True when `..` follows a symlink and so names two files: Pi drops `link/..` as text, while Pi-Bolt
 * 1.7.2 (like the shell) goes to the folder above the link's target.
 */
function ambiguousParent(path: string, cwd: string): boolean {
  const target = expandPath(path);
  const parts = target.split(sep === "\\" ? /[\\/]/ : "/");
  if (!parts.includes("..")) return false;
  let walked = isAbsolute(target) ? parse(target).root : realish(resolve(cwd));
  for (const part of isAbsolute(target) ? target.slice(walked.length).split(sep === "\\" ? /[\\/]/ : "/") : parts) {
    walked = part === ".." ? dirname(realish(walked)) : join(walked, part);
  }
  return realish(walked) !== canonicalPath(path, cwd);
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

// NFKC and lower case (APFS, NTFS and SMB treat many spellings alike), invisible characters dropped,
// trailing dots/spaces removed as Windows does. Folding only ever protects more.
const INVISIBLE_ALL = new RegExp(INVISIBLE.source, "gu");
const foldName = (raw: string): string => {
  const part = raw.normalize("NFKC").toLowerCase().replace(INVISIBLE_ALL, "");
  return part.replace(/[. ]+$/, (tail) => (part === tail ? tail : ""));
};

function isSensitiveName(path: string): boolean {
  const name = foldName(basename(path));
  const dirs = path.split(sep).slice(0, -1).map(foldName);
  if (dirs.some((part) => SENSITIVE_DIRS.has(part))) return true;
  // `.env` used as a directory: what is under it is just as secret (.env/production, .env.d/x)
  if (dirs.some((part) => /^\.env(?:\..+)?$/.test(part))) return true;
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
  if (parts.includes(".circleci") || name === ".gitlab-ci.yml" || name === "jenkinsfile" || folded.includes(`${sep}.github${sep}workflows${sep}`)) {
    return { reason: `protected: CI configuration (${target})` };
  }
  if ((STARTUP_FILES.has(name) && inside(canonicalPath(homedir(), options.cwd), target)) || SYSTEM_STARTUP.some((root) => inside(root, folded))) {
    return { reason: `protected: shell or system startup file (${target})` };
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

interface CommandView {
  /** Whole command, whitespace collapsed: what rules matched before the shell parser existed. */
  raw: string;
  invocations: Invocation[];
  unverifiable: string[];
}

const views = new Map<string, CommandView>();
function commandView(command: string): CommandView {
  const cached = views.get(command);
  if (cached) return cached;
  const expanded = invocations(parseShell(command));
  const view = { raw: command.trim().replace(/\s+/g, " "), invocations: expanded.invocations, unverifiable: expanded.unverifiable };
  if (views.size > 256) views.clear();
  views.set(command, view);
  return view;
}

/** Could the rule match once the shell expands this invocation's dynamic words? Errs towards yes. */
function mayMatch(rule: Rule, invocation: Invocation): boolean {
  const ruleTokens = rule.pattern.trim().split(/\s+/);
  const tokens = [
    ...invocation.argv.map((word, index) => ({ text: index === 0 ? basename(word.text) : word.text, open: word.dynamic || word.glob || word.tilde })),
    ...invocation.redirects.flatMap((r) => [{ text: r.op.replace(/^\d+/, ""), open: false }, { text: r.target.text, open: r.target.dynamic || r.target.glob || r.target.tilde }]),
    // xargs and find -exec add arguments the gate never sees
    ...(invocation.wrappers.some((name) => name === "xargs" || name === "find") ? [{ text: "", open: true }] : []),
  ];
  if (!tokens.some((token) => token.open)) return false;
  for (let k = 0; ; k++) {
    const r = ruleTokens[k];
    const t = tokens[k];
    if (r === undefined) return t === undefined;
    if (/[*?[]/.test(r)) return true;
    if (t === undefined) return false;
    if (t.open) return true;
    if (r !== t.text) return false;
  }
}

const ROOT_TARGETS = new Set(["/", "/*", "~", "~/", "~/*", "$HOME", "$HOME/", "$HOME/*", "${HOME}", "${HOME}/", "${HOME}/*", "/.", "/..", "//", "/./"]);
const SYSTEM_ROOTS = new Set(["/bin", "/boot", "/dev", "/etc", "/home", "/lib", "/lib64", "/opt", "/proc", "/root", "/sbin", "/srv", "/sys", "/usr", "/var", "/System", "/Users", "/Library", "/Applications"]);
const BLOCK_DEVICE = /^\/dev\/(?:sd|hd|vd|xvd|nvme|mmcblk|disk|rdisk|md|dm-|mapper\/)/;

/**
 * Built-in blocks for catastrophic spellings (adapted from pi-automode's default blocklist): no rule,
 * mode or approval runs them. A selection, not a complete policy.
 */
export function builtinBlock(command: string): string | undefined {
  const view = commandView(command);
  if (view.raw.replace(/\s+/g, "").includes(":(){:|:&};:")) return "built-in block: fork bomb";
  for (const invocation of view.invocations) {
    const words = invocation.argv.map((word) => word.text);
    const name = basename(words[0] ?? "");
    const args = words.slice(1);
    const flags = args.filter((arg) => /^-[^-]/.test(arg)).join("");
    const long = new Set(args.filter((arg) => arg.startsWith("--")));
    const targets = args.filter((arg) => !arg.startsWith("-"));
    const rootish = (arg: string) => ROOT_TARGETS.has(arg) || SYSTEM_ROOTS.has(arg.replace(/\/+\*?$/, "") || "/");
    if (name === "rm" && (/[rR]/.test(flags) || long.has("--recursive")) && (targets.some(rootish) || long.has("--no-preserve-root"))) {
      return `built-in block: recursive delete of a system root (${targets.find(rootish) ?? "--no-preserve-root"})`;
    }
    if (/^(?:mkfs(?:\..+)?|mke2fs|mkswap|wipefs)$/.test(name)) return `built-in block: ${name} formats a disk`;
    if (name === "dd" && args.some((arg) => arg.startsWith("of=") && BLOCK_DEVICE.test(arg.slice(3)))) return "built-in block: dd onto a block device";
    if ((name === "chmod" || name === "chown" || name === "chgrp") && (/R/.test(flags) || long.has("--recursive")) && targets.some(rootish)) {
      return `built-in block: recursive ${name} of a system root`;
    }
    for (const redirect of invocation.redirects) {
      if (redirect.op.includes(">") && BLOCK_DEVICE.test(redirect.target.text)) return "built-in block: write onto a block device";
    }
  }
  return undefined;
}

/** A deny rule matches the whole text or any invocation (program without its directory, wrappers removed). */
function denyMatches(rule: Rule, command: string): boolean {
  const view = commandView(command);
  if (matcher(rule).test(view.raw)) return true;
  return view.invocations.some((invocation) => invocationTexts(invocation).some((text) => matcher(rule).test(text)));
}

/** Why the command can't be checked against the deny rules, if it can't. */
function denyUnverifiable(rules: readonly Rule[], command: string): string | undefined {
  const view = commandView(command);
  if (view.unverifiable.length) return view.unverifiable[0];
  for (const rule of rules) {
    if (rule.kind !== "deny" || rule.match !== "command") continue;
    const open = view.invocations.find((invocation) => mayMatch(rule, invocation));
    if (open) return `deny rule ${rule.pattern} could match once the shell expands ${open.argv.map((word) => word.text).join(" ").slice(0, 80)}`;
  }
  return undefined;
}

function matches(rule: Rule, call: ToolCall, options: GateOptions): boolean {
  if (rule.match === "command") {
    if (call.command === undefined) return false;
    // deny: any invocation matching blocks; allow: only a plain command, the whole of it
    if (rule.kind === "deny") return denyMatches(rule, call.command);
    if (SHELL_SYNTAX.test(call.command) || INVISIBLE.test(call.command)) return false;
    return matcher(rule).test(call.command.trim().replace(/\s+/g, " ").replace(/[\\'"]/g, ""));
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
  const one = (candidate: ToolCall): GateDecision => {
    try {
      if (candidate.path && ambiguousParent(candidate.path, options.cwd)) {
        throw new PathError(`".." after a symbolic link can mean two different files here; use the direct path: ${candidate.path}`);
      }
      return evaluatePaths(candidate, rules, options);
    } catch (error) {
      if (error instanceof PathError) return { action: "deny", reason: error.message };
      throw error;
    }
  };
  const decision = one(call);
  // Pi 1.11 takes `@x` literally, Pi 1.10 strips the `@`: a call must pass both readings
  if (!call.path?.startsWith("@")) return decision;
  const stripped = one({ ...call, path: call.path.slice(1) });
  return strictness(stripped) > strictness(decision) ? stripped : decision;
}

const strictness = (decision: GateDecision): number =>
  decision.action === "deny" ? 3 : decision.action === "ask" ? (decision.human ? 2 : 1) : 0;

function evaluatePaths(call: ToolCall, rules: readonly Rule[], options: GateOptions): GateDecision {
  for (const rule of rules) {
    if (rule.kind === "deny" && matches(rule, call, options)) return { action: "deny", reason: ruleReason(rule) };
  }
  if (call.command !== undefined) {
    const blocked = builtinBlock(call.command);
    if (blocked) return { action: "deny", reason: blocked };
    const unverifiable = denyUnverifiable(rules, call.command);
    if (unverifiable) return { action: "ask", reason: `unverifiable: ${unverifiable}`, human: true };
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
    if (sensitive) return { action: "ask", reason: sensitive.reason, human: true };
  }

  for (const rule of rules) {
    if (rule.kind === "allow" && matches(rule, call, options)) return { action: "allow", reason: ruleReason(rule) };
  }

  return { action: "ask", reason: "unresolved: no rule, classifier or approval" };
}
