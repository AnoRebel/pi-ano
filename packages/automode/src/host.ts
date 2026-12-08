import type { AuditLog } from "./audit.js";
import type { PermissionDecision } from "./bridge.js";
import { classifyCall, type Classify } from "./classifier.js";
import type { GateConfig } from "./config.js";
import { existsSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { canonicalPath, evaluate, sensitiveRead, type ToolCall } from "./gate.js";
import type { Request } from "./types.js";

export interface HostState {
  grants: Set<string>;
  allowAll: boolean;
}

export interface HostDialogResult extends PermissionDecision {
  remember?: boolean;
  allowAll?: boolean;
}

export interface HostDeps {
  config: GateConfig;
  cwd: string;
  agentDir: string;
  toolkitRoot?: string;
  interactive: boolean;
  dialog?: (request: Request) => Promise<HostDialogResult | undefined>;
  classify?: Classify;
  audit?: AuditLog;
  state?: HostState;
  now?: () => number;
}

export interface HostDecision {
  action: "allow" | "deny";
  reason: string;
}

const READ_ONLY = new Set(["pwd", "ls", "cat", "head", "tail", "wc", "file", "stat", "which", "whoami", "uname", "du", "df", "echo", "printf", "true", "false"]);
const GIT_READ = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files", "ls-tree", "blame"]);
// git flags that only shape output; anything else (--output, --no-index, --contents, -c, --ext-diff…) asks
const GIT_FLAGS = new Set(["--stat", "--shortstat", "--numstat", "--oneline", "--short", "--long", "--branch", "--name-only", "--name-status", "--cached", "--staged", "--porcelain", "--graph", "--decorate", "--all", "--patch", "--no-color", "--color", "--abbrev-commit", "--reverse", "-s", "-b", "-p", "-u"]);

// ponytail: allow-list over argv words, no shell parser. Anything with shell syntax (chaining, pipes,
// redirects, substitution, quotes, globs, ~) asks. Every operand and every --flag=value must stay inside
// the workspace without `..`. Package scripts, tests, rg (it can run helper programs) and git outside a
// real repository (a workspace-written config could run code) are never routine.
function routineCommand(command: string, cwd: string, agentDir: string): boolean {
  if (/[;&|<>`$(){}\\\n\r*?[\]~'"!#]/.test(command)) return false;
  const [cmd, ...args] = command.trim().split(/\s+/);
  if (!cmd) return false;
  const git = cmd === "git";
  if (git ? !GIT_READ.has(args[0] ?? "") || !existsSync(join(cwd, ".git")) : !READ_ONLY.has(cmd)) return false;
  const safePath = (path: string) =>
    !path.split(/[\\/]/).includes("..") && inWorkspace(path, cwd) && !sensitiveRead(path, { cwd, agentDir });
  return (git ? args.slice(1) : args).every((arg) => {
    if (git && arg.startsWith("-")) return GIT_FLAGS.has(arg) || /^-n?\d+$/.test(arg) || /^--(max-count|format|pretty|since|until|author)=[\w.:%-]*$/.test(arg);
    if (arg.startsWith("--")) return !arg.includes("=") || safePath(arg.slice(arg.indexOf("=") + 1));
    if (arg.startsWith("-")) return /^-[a-zA-Z0-9]+$/.test(arg);
    // git's <rev>:<path> reads that path's content
    return safePath(git && arg.includes(":") ? arg.slice(arg.indexOf(":") + 1) : arg);
  });
}

function inWorkspace(path: string, cwd: string): boolean {
  const rel = relative(canonicalPath(".", cwd), canonicalPath(path, cwd));
  return !rel.startsWith("..") && !isAbsolute(rel);
}

/** ask-risk skips the dialog for read-only commands and edits inside the workspace (protected paths are denied earlier). */
function routine(call: ToolCall, cwd: string, agentDir: string): boolean {
  if (call.tool === "bash") return call.command !== undefined && routineCommand(call.command, cwd, agentDir);
  if ((call.tool === "write" || call.tool === "edit") && call.path) return call.path !== "." && inWorkspace(call.path, cwd) && relative(canonicalPath(".", cwd), canonicalPath(call.path, cwd)) !== "";
  return false;
}

const KEY = "(?:authorization|bearer|token|secret|password|passwd|pwd|api[_-]?key|access[_-]?key|private[_-]?key|[a-z_]*_token|[a-z_]*_secret)";
const REDACTIONS: [RegExp, string][] = [
  // key = value, key: "value", "key":"value", --password=value, Authorization: Bearer value
  [new RegExp(`(${KEY}["']?\\s*[:=]\\s*(?:bearer\\s+)?)("[^"]*"|'[^']*'|[^\\s&'",}]+)`, "gi"), "$1[redacted]"],
  [new RegExp(`(${KEY}\\s+(?:bearer\\s+)?)("[^"]*"|'[^']*'|[^\\s&'",}]+)`, "gi"), "$1[redacted]"],
  [/(:\/\/[^/\s:@]+:)[^@\s]+@/g, "$1[redacted]@"],
  [/(\s-u\s+[^\s:]+:)\S+/g, "$1[redacted]"],
  [/(\s-p)(\S+)/g, "$1[redacted]"],
  [/\b(gh[pousr]_|sk-|xox[abp]-|AKIA)[A-Za-z0-9_-]{4,}/g, "$1[redacted]"],
];

/** Audit entries keep the shape of a command, never its credentials. */
export function redact(text: string): string {
  return REDACTIONS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text).slice(0, 2000);
}

// writes and edits are keyed by their content too: "remember" covers identical calls only
const fingerprint = (call: ToolCall, request: Request): string =>
  `${request.cwd}\0${call.tool}:${call.tool === "write" || call.tool === "edit" || (!call.command && !call.path) ? JSON.stringify(request.input) : (call.command ?? call.path)}`;

// these read file contents across a directory (Pi's grep searches hidden files): never left to the classifier
const CONTENT_SEARCH = new Set(["grep", "ast_grep_search"]);

/**
 * Resolves one tool call to allow or deny: deterministic rules first, then the
 * session grants, the optional classifier and the human dialog. Non-interactive
 * runs never wait for a human.
 */
export async function decide(call: ToolCall, request: Request, deps: HostDeps): Promise<HostDecision> {
  const state = deps.state ?? { grants: new Set<string>(), allowAll: false };
  const target = call.command ?? call.path;

  const finish = (action: "allow" | "deny", reason: string): HostDecision => {
    deps.audit?.append({
      at: (deps.now ?? Date.now)(),
      tool: call.tool,
      ...(target ? { target: redact(target) } : {}),
      action,
      reason: redact(reason),
    });
    return { action, reason };
  };

  if (!deps.config.enabled) return finish("allow", "gate is off");

  const decision = evaluate(call, deps.config.rules, {
    cwd: deps.cwd,
    agentDir: deps.agentDir,
    ...(deps.toolkitRoot ? { toolkitRoot: deps.toolkitRoot } : {}),
    protectedExtra: deps.config.protectedExtra,
  });

  if (decision.action === "deny") return finish("deny", decision.reason);

  const sensitive = decision.reason.startsWith("sensitive");
  if (decision.action === "allow") return finish("allow", decision.reason);

  const key = fingerprint(call, request);
  if (!sensitive) {
    if (state.grants.has(key)) return finish("allow", "session grant");
    if (state.allowAll) return finish("allow", "allow all (session)");
    if (deps.config.mode !== "strict" && routine(call, deps.cwd, deps.agentDir)) return finish("allow", "routine (ask-risk)");
    if (deps.classify && decision.reason.startsWith("unresolved") && (call.command || call.path) && !CONTENT_SEARCH.has(call.tool)) {
      const classified = await classifyCall(call, {
        threshold: deps.config.threshold,
        classify: deps.classify,
      });
      if (classified.action === "allow") return finish("allow", classified.reason);
    }
  }

  if (!deps.interactive || !deps.dialog) return finish("deny", "non-interactive: unresolved call");

  const reply = await deps.dialog(request);
  if (!reply) return finish("deny", "declined by the human");
  if (!reply.allow) {
    return finish("deny", reply.note ? `human requested changes: ${reply.note}` : "declined by the human");
  }
  if (reply.remember) {
    state.grants.add(key);
    return finish("allow", "remembered (session)");
  }
  if (reply.allowAll) {
    state.allowAll = true;
    return finish("allow", "allow all (session)");
  }
  return finish("allow", "human allowed once");
}
