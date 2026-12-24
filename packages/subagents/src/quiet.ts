import path from "node:path";
import type { Purpose } from "./council.ts";
import { repairArguments } from "./repair.ts";
import { loadTemplates, projectTrusted, resolveRole } from "./templates.ts";
import { parseRequest, parseTask } from "./tool.ts";
import { canonicalDirectory } from "./workspace.ts";
import { isLive, type Config, type Profile, type RunRecord, type Task } from "./types.ts";

export interface QuietHost {
  /** Children load automode's gate, so their own calls are checked. */
  gated(): boolean;
  run(id: string): RunRecord | undefined;
  /** The tasks a council would run, from the configured members. */
  council?(input: string, options: { purpose?: Purpose; repair?: boolean }): Task[];
  /** Resolves a task's role as a launch from `cwd` would. */
  profiles(cwd?: string): Promise<(task: Task) => Profile>;
}

/**
 * Whether a `subagent` call needs no approval of its own: it only looks (list, status, wait), stops a
 * run, talks to one that is already going, or starts runs or a council that all resolve to read-only Pi sessions.
 * Such a child has no bash, edit or write, and its calls meet the gate one by one. An external ACP
 * agent reads under its own rules, so starting, continuing or steering one asks; so do edit runs.
 */
export async function quietCall(raw: Record<string, unknown>, host: QuietHost): Promise<boolean> {
  const input = repairArguments(raw).value as Record<string, unknown>;
  const action = input.action;
  if (action === "list" || action === "status" || action === "wait" || action === "stop") return true;
  if (!host.gated()) return false;
  if (action === "reply" || action === "steer" || action === "followUp" || action === "resume") {
    const run = typeof input.id === "string" ? host.run(input.id) : undefined;
    if (!run || run.model.startsWith("acp/")) return false;
    // Text to a live run changes neither its mode nor its approvals; restarting an ended one is a launch.
    return run.mode === "inspect" || (action !== "resume" && isLive(run.state));
  }
  if (action === "council") {
    const request = parseRequest(input);
    const tasks = request.action === "council" ? host.council?.(request.input, request) : undefined;
    return Boolean(tasks?.length) && readOnly(tasks!, host);
  }
  // A sub-agent's own `subagent` tool takes tasks without an action.
  if (action !== "run" && action !== "chain" && action !== undefined) return false;
  if (!Array.isArray(input.tasks) || !input.tasks.length) return false;
  return readOnly(input.tasks.map(entry => parseTask(entry, action === "chain")), host);
}

/** Every task resolves (built-in, custom or runtime agent alike) to a read-only Pi session without extra extensions. */
async function readOnly(tasks: readonly Task[], host: QuietHost): Promise<boolean> {
  for (const task of tasks) {
    const profile = (await host.profiles(task.cwd))(task);
    if (profile.mode !== "inspect" || profile.acp || profile.extensions?.length) return false;
  }
  return true;
}

/** Resolves roles the way a launch does: templates and profiles as they apply in the task's directory. */
export function profilesIn(agentDir: string, base: string, runtime: ReadonlyMap<string, Profile>, agents: () => Config["agents"]): QuietHost["profiles"] {
  return async cwd => {
    const dir = await canonicalDirectory(path.resolve(base, cwd ?? "."));
    const { templates, broken, unreadable } = await loadTemplates(agentDir, dir, projectTrusted(agentDir, dir), { builtin: true, runtime });
    return task => resolveRole(task, templates, broken, unreadable, agents());
  };
}
