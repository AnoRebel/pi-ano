import { existsSync } from "node:fs";
import { access, constants, mkdir } from "node:fs/promises";
import path from "node:path";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { git } from "./workspace.ts";
import { loadTemplates, projectTrusted, type LoadOptions } from "./templates.ts";
import { loadWorkflows } from "./workflows.ts";
import { errorText, isLive, type Config, type RunRecord } from "./types.ts";

export interface DoctorInput {
  agentDir: string;
  cwd: string;
  mode: string;
  /** Settings parse result: the config, or the error that stopped it. */
  config: Config | Error;
  /** The config came from the retired `minimalSubagents` key in Pi's settings. */
  legacy?: boolean;
  artifacts: string;
  runs: RunRecord[];
  relay: string[];
  blocked?: unknown;
  ceiling?: { allowedAgents?: string[]; allowedTools?: string[]; sources: string[] };
  parked: number;
  templates: LoadOptions;
}

/** One line per check: `ok`, `warn` or `fail`, then what was found. Reads only; changes nothing. */
export async function doctor(input: DoctorInput): Promise<string[]> {
  const lines: string[] = [];
  const check = (level: "ok" | "warn" | "fail", text: string) => lines.push(`${level.padEnd(4)} ${text}`);
  check(/^1\./.test(VERSION) ? "ok" : "fail", `Pi ${VERSION} in ${input.mode} mode${input.mode === "print" || input.mode === "json" ? " (launches wait for their results before the turn ends)" : ""}`);
  if (input.config instanceof Error) check("fail", `subagents config: ${errorText(input.config)}`);
  else {
    const c = input.config;
    check("ok", `limits: ${c.maxConcurrent} concurrent, ${c.maxRuns} runs per session, ${Math.round(c.timeoutMs / 60000)} min timeout, depth ${c.maxDepth}`);
    const guard = [c.watchdog.maxTurns && `${c.watchdog.maxTurns} turns`, c.watchdog.maxTokens && `${c.watchdog.maxTokens} tokens`,
      c.watchdog.maxCostUsd && `$${c.watchdog.maxCostUsd}`].filter(Boolean).join(", ");
    check("ok", `run guard: idle ${Math.round(c.watchdog.idleMs / 1000)}s, repeat ${c.watchdog.loopRepeats}× warns and ${c.watchdog.loopRepeats * 2}× stops${guard ? `, budgets ${guard}` : ", no budgets"}`);
    if (Object.keys(c.agents).length) check("ok", `profiles: ${Object.keys(c.agents).join(", ")}`);
  }
  if (input.legacy) check("warn", "legacy minimalSubagents settings; move them to pi-ano/subagents.json");
  const old = path.join(input.agentDir, "minimal-subagents");
  if (existsSync(old)) check("warn", `old run data in ${old} is no longer used and can be deleted`);
  try {
    const trusted = projectTrusted(input.agentDir, input.cwd);
    const { templates, skipped } = await loadTemplates(input.agentDir, input.cwd, trusted, input.templates);
    check(skipped.length ? "warn" : "ok", `${templates.size} agents (${[...templates.keys()].join(", ")})${skipped.length ? `; skipped ${skipped.map(item => `${item.source}: ${item.error}`).join("; ")}` : ""}`);
    if (!trusted) check("warn", "this project is not trusted: its .pi/subagent-templates and .pi/subagent-workflows are not read");
    const workflows = await loadWorkflows(input.agentDir, input.cwd, trusted);
    check(workflows.skipped.length ? "warn" : "ok", `${workflows.workflows.size} workflows (${[...workflows.workflows.keys()].join(", ")})${workflows.skipped.length ? `; skipped ${workflows.skipped.map(item => `${item.source}: ${item.error}`).join("; ")}` : ""}`);
  } catch (error) { check("fail", `templates: ${errorText(error)}`); }
  try { check("ok", (await git(input.cwd, ["--version"])).trim()); }
  catch (error) { check("warn", `git unavailable (worktree isolation and the diff tool need it): ${errorText(error)}`); }
  try {
    await mkdir(input.artifacts, { recursive: true, mode: 0o700 });
    await access(input.artifacts, constants.W_OK);
    check("ok", `artifacts: ${input.artifacts}`);
  } catch (error) { check("fail", `artifacts not writable: ${input.artifacts}: ${errorText(error)}`); }
  check(input.relay.length ? "ok" : "warn", input.relay.length
    ? `automode relay: sub-agents load ${input.relay.length} carrier extension(s); their tool calls are approved here`
    : "automode relay not running: sub-agents run without approvals and ask the agent, not you");
  if (input.ceiling) check("warn", `capability ceiling from ${input.ceiling.sources.join(", ")}: agents ${input.ceiling.allowedAgents?.join(", ") ?? "any"}; tools ${input.ceiling.allowedTools?.join(", ") ?? "any"}`);
  if (input.blocked) check("fail", `launches blocked: a sub-agent's cleanup is unknown (${JSON.stringify(input.blocked)}); restart Pi`);
  const live = input.runs.filter(run => isLive(run.state));
  check("ok", `${live.length} live of ${input.runs.length} runs in this session${input.parked ? `; ${input.parked} other session(s) with runs still working` : ""}`);
  const stuck = live.filter(run => run.state === "running" && !run.currentTool && run.elapsedMs > 10 * 60_000);
  if (stuck.length) check("warn", `long-running without a tool: ${stuck.map(run => run.id).join(", ")}`);
  const worktrees = input.runs.filter(run => run.worktree && !run.worktree.merged && !isLive(run.state));
  if (worktrees.length) check("warn", `${worktrees.length} worktree(s) not merged or discarded: ${worktrees.map(run => `${run.id.slice(0, 8)} ${run.worktree!.branch}`).join(", ")} (/subagents merge <id> diff|apply|discard)`);
  const resumable = input.runs.filter(run => run.resume?.eligible);
  if (resumable.length) check("warn", `${resumable.length} resumable run(s): ${resumable.map(run => run.id.slice(0, 8)).join(", ")}`);
  return lines;
}
