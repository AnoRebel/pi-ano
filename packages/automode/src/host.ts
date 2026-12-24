import type { AuditLog } from "./audit.js";
import type { PermissionDecision } from "./bridge.js";
import { classifyCall, type Classify, type ClassifyEvidence, type ReviewBudget } from "./classifier.js";
import type { GateConfig } from "./config.js";
import { lstatSync } from "node:fs";
import { basename, isAbsolute, relative } from "node:path";
import { canonicalPath, evaluate, sensitiveRead, type ToolCall } from "./gate.js";
import { invocations, parseShell, piShellPath, resolveProgram, verifyReadOnly } from "./shell.js";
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
  /** The environment Pi's bash runs with (defaults to this process's). */
  env?: NodeJS.ProcessEnv;
  /** Pi's shellCommandPrefix or shellPath is set: bash commands are never routine. */
  shellCustomized?: boolean;
  /** Per-session classifier budget and breaker. */
  budget?: ReviewBudget;
}

/** Tools whose command or target the gate reads. Any other tool (MCP, extension tools) is opaque. */
export const KNOWN_TOOLS: ReadonlySet<string> = new Set(["bash", "powershell", "read", "write", "edit", "grep", "find", "ls", "ast_grep_search", "ast_grep_outline"]);

export interface HostDecision {
  action: "allow" | "deny";
  reason: string;
  /** A person allowed this call in automode's dialog just now. */
  human?: boolean;
}

function inWorkspace(path: string, cwd: string): boolean {
  const rel = relative(canonicalPath(".", cwd), canonicalPath(path, cwd));
  return !rel.startsWith("..") && !isAbsolute(rel);
}

/** A second name for a file elsewhere (a hard link to ~/.ssh/id_rsa, ~/.bashrc): its workspace path proves nothing. */
function hardLinked(path: string, cwd: string): boolean {
  try {
    const stat = lstatSync(canonicalPath(path, cwd));
    return stat.isFile() && stat.nlink > 1;
  } catch {
    return false;
  }
}

/**
 * A sub-agent's own report (`<agentDir>/pi-ano/subagents/<project>/<run>/report.md`): the agent
 * reads it after every run, so it is not a Pi-agent-directory secret. Symlinks are followed first,
 * so a report.md pointing elsewhere does not count; a hard-linked one never does.
 */
export function subagentReport(path: string, deps: { cwd: string; agentDir: string }): boolean {
  if (!PLAIN_PATH.test(path)) return false;
  const target = canonicalPath(path, deps.cwd);
  const root = canonicalPath(`${deps.agentDir}/pi-ano/subagents`, deps.cwd);
  const rel = relative(root, target);
  if (rel.startsWith("..") || isAbsolute(rel) || basename(target) !== "report.md") return false;
  return rel.split(/[\\/]/).length === 3 && !hardLinked(target, deps.cwd);
}

/** A skill's instructions (`SKILL.md`, after symlinks): Pi lists them for the agent to read. Never a hard link. */
export function skillFile(path: string, cwd: string): boolean {
  return PLAIN_PATH.test(path) && basename(canonicalPath(path, cwd)) === "SKILL.md" && !hardLinked(path, cwd);
}

/** Unicode lookalikes and invisible characters in a path: never routine, the human should see them. */
const PLAIN_PATH = /^[\x20-\x7e]*$/;

/** A read the routine allowance covers: inside the workspace, no `..`, not secret, not hard-linked. */
function safeRead(path: string, cwd: string, agentDir: string): boolean {
  return (
    PLAIN_PATH.test(path) &&
    !path.split(/[\\/]/).includes("..") &&
    inWorkspace(path, cwd) &&
    !sensitiveRead(path, { cwd, agentDir }) &&
    !hardLinked(path, cwd)
  );
}

/** What the gate established about a call, for the classifier. Never contents. */
function evidenceFor(call: ToolCall, deps: HostDeps): ClassifyEvidence {
  const workspace = canonicalPath(".", deps.cwd);
  if (call.command !== undefined) {
    const parsed = parseShell(call.command);
    const found = invocations(parsed).invocations;
    const first = found[0]?.argv[0];
    const resolved = first && !first.dynamic ? resolveProgram(first.text, deps.cwd, piShellPath(deps.env ?? process.env, deps.agentDir)) : undefined;
    return {
      workspace,
      programs: [...new Set(found.map((invocation) => basename(invocation.argv[0]?.text ?? "")))].slice(0, 32),
      composed: parsed.composed,
      ...(resolved ? { executable: resolved.real } : {}),
    };
  }
  if (call.path) return { workspace, target: canonicalPath(call.path, deps.cwd), insideWorkspace: inWorkspace(call.path, deps.cwd) };
  return { workspace };
}

// the tools pi-ano can see the target of; anything else (MCP, extension tools) is never routine
const READ_TOOLS = new Set(["read", "ls", "find"]);

/**
 * ask-risk skips the dialog for verified read-only commands, reads and listings inside the
 * workspace, and edits inside the workspace (protected paths are denied earlier).
 */
function routine(call: ToolCall, deps: HostDeps): boolean {
  const { cwd, agentDir } = deps;
  if (call.tool === "bash") {
    if (call.command === undefined) return false;
    return verifyReadOnly(call.command, {
      cwd,
      workspace: canonicalPath(".", cwd),
      agentDir,
      ...(deps.env ? { env: deps.env } : {}),
      ...(deps.shellCustomized ? { shellCustomized: true } : {}),
      safePath: (path) => safeRead(path, cwd, agentDir),
    }).ok;
  }
  if (READ_TOOLS.has(call.tool) && call.path) return safeRead(call.path, cwd, agentDir);
  if ((call.tool === "write" || call.tool === "edit") && call.path) {
    return (
      call.path !== "." &&
      PLAIN_PATH.test(call.path) &&
      inWorkspace(call.path, cwd) &&
      relative(canonicalPath(".", cwd), canonicalPath(call.path, cwd)) !== "" &&
      !hardLinked(call.path, cwd)
    );
  }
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

// question tools only put a question to the human, who answers it right there: asking first is noise
// (still after the rules and protected paths, though those match commands and paths, which these lack).
// ponytail: matched by name; a different extension registering these names would pass too.
const HUMAN_TOOLS = new Set(["ask_user", "ask_user_question"]);

/**
 * pi-ano's `subagent` calls that change nothing themselves: reading runs (list, status, wait),
 * stopping one, and run/chain where every task is read-only in Pi (mode inspect, or neither mode
 * nor a template, which defaults to inspect). Such a child has no bash, write or edit tools, and
 * its own calls come back through this gate. A template without mode (it may edit), an edit task
 * and an ACP task (the external agent reads under its own rules) still go to the human.
 * ponytail: matched by tool name, like HUMAN_TOOLS; mode semantics are pi-ano-subagents' own.
 */
export function readOnlySubagent(input: Record<string, unknown>): boolean {
  const action = input.action;
  if (action === "list" || action === "status" || action === "wait" || action === "stop") return true;
  if (action !== "run" && action !== "chain") return false;
  if (!Array.isArray(input.tasks) || input.tasks.length === 0) return false;
  return input.tasks.every((task) => {
    if (task === null || typeof task !== "object") return false;
    const entry = task as Record<string, unknown>;
    if (entry.acp !== undefined) return false;
    return entry.mode === "inspect" || (entry.mode === undefined && entry.template === undefined);
  });
}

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

  if (decision.action === "allow") return finish("allow", decision.reason);

  if (HUMAN_TOOLS.has(call.tool) && !decision.human) return finish("allow", "asks the human");

  if (call.tool === "read" && call.path && subagentReport(call.path, deps)) return finish("allow", "sub-agent report");
  if (call.tool === "read" && call.path && skillFile(call.path, deps.cwd)) return finish("allow", "skill instructions");

  if (call.tool === "subagent" && !decision.human && deps.config.mode !== "strict" && readOnlySubagent(request.input)) {
    return finish("allow", "read-only sub-agent (its own calls are gated)");
  }

  const key = fingerprint(call, request);
  // an unknown tool (MCP, extension) is never routine and never sent to the classifier: only a
  // human, a remembered identical call or allow-all runs it
  const known = KNOWN_TOOLS.has(call.tool);
  if (!decision.human) {
    if (state.grants.has(key)) return finish("allow", "session grant");
    if (state.allowAll) return finish("allow", "allow all (session)");
    if (known && deps.config.mode !== "strict" && routine(call, deps)) return finish("allow", "routine (ask-risk)");
    if (known && deps.classify && decision.reason.startsWith("unresolved") && (call.command || call.path) && !CONTENT_SEARCH.has(call.tool)) {
      const classified = await classifyCall(call, {
        threshold: deps.config.threshold,
        classify: deps.classify,
        evidence: evidenceFor(call, deps),
        ...(deps.budget ? { budget: deps.budget } : {}),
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
    return { ...finish("allow", "remembered (session)"), human: true };
  }
  if (reply.allowAll) {
    state.allowAll = true;
    return { ...finish("allow", "allow all (session)"), human: true };
  }
  return { ...finish("allow", "human allowed once"), human: true };
}
