import { existsSync } from "node:fs";
import { access, constants, mkdir } from "node:fs/promises";
import path from "node:path";
import * as pi from "@earendil-works/pi-coding-agent";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { typescriptLoads } from "./scripts.ts";
import { git } from "./workspace.ts";
import { loadTemplates, projectTrusted, skillListing, type LoadOptions } from "./templates.ts";
import { lspServers } from "./lsp.ts";
import { acpProgram } from "./acp.ts";
import { ACP_PRESETS } from "./config.ts";
import { loadWorkflows } from "./workflows.ts";
import { errorText, isLive, type Config, type RunRecord } from "./types.ts";
import { pidAlive, runnerRuns, STALE_MS, type Runner } from "./detached.ts";
import type { Schedule } from "./schedules.ts";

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
  /** Detached runners (all projects), the runner file, schedules, automode's gate and pi-ano-search, when known. */
  runners?: Runner[];
  runnerEntry?: string;
  schedules?: Schedule[];
  gate?: string;
  search?: string;
  /** Skills this session has, by name (for agents' preferred skills). */
  skills?: ReadonlyMap<string, string>;
  /** pi-lens is loaded (its diagnostics can stand in for a language server). */
  lens?: boolean;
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
    for (const [name, agent] of Object.entries(c.acp)) {
      let program: string | undefined;
      try { program = acpProgram(name, agent, input.cwd); } catch (error) { check("warn", errorText(error)); continue; }
      check("ok", `ACP agent ${name}: ${program} (permissions: ${agent.permissions})`);
    }
    // Presets only matter when installed: list the ones found, without warning about the rest.
    const presets = Object.entries(ACP_PRESETS).filter(([name]) => !c.acp[name]).flatMap(([name, agent]) => {
      try { return [`${name} (${acpProgram(name, agent, input.cwd)})`]; } catch { return []; }
    });
    if (presets.length) check("ok", `ACP presets installed: ${presets.join(", ")}; use acp:"<name>" on a task`);
    if (!c.lsp.enabled) check("ok", "LSP checks of edit runs: off (lsp.enabled)");
    else {
      const servers = lspServers(input.cwd, c.lsp);
      const found = servers.filter(server => server.command);
      check("ok", `LSP checks of edit runs (${c.lsp.timeoutMs} ms, ${c.lsp.maxFiles} files, ${c.lsp.maxDiagnostics} diagnostics): `
        + `${servers.map(server => `${server.language} ${server.command ? path.basename(server.command) : `(${server.note})`}`).join(", ")}`
        + `${found.length ? "" : "; no server found, so edit runs skip the check"}${input.lens ? "; fresh pi-lens diagnostics are reused" : ""}`);
    }
    check("ok", `prompt shortcuts: ${c.prompts ? "on (/parallel-review, /review-loop, /parallel-research, /parallel-cleanup, /gather-context-and-clarify)" : "off (prompts: false)"}`);
  }
  if (input.legacy) check("warn", "legacy minimalSubagents settings; move them to pi-ano/subagents.json");
  const old = path.join(input.agentDir, "minimal-subagents");
  if (existsSync(old)) check("warn", `old run data in ${old} is no longer used and can be deleted`);
  try {
    const trusted = projectTrusted(input.agentDir, input.cwd);
    const { templates, skipped } = await loadTemplates(input.agentDir, input.cwd, trusted, input.templates);
    check(skipped.length ? "warn" : "ok", `${templates.size} agents (${[...templates.keys()].join(", ")})${skipped.length ? `; skipped ${skipped.map(item => `${item.source}: ${item.error}`).join("; ")}` : ""}`);
    const profiles = input.config instanceof Error ? {} : input.config.agents;
    for (const template of templates.values()) {
      const override = profiles[template.name]?.skills;
      if (override) { if (template.preferredSkills?.length) check("ok", `skills for ${template.name}: set by its profile (${override.join(", ") || "none"})`); continue; }
      if (!template.preferredSkills?.length) continue;
      const listing = skillListing(template.preferredSkills, input.skills ?? new Map());
      check("ok", `preferred skills for ${template.name}: ${listing.found.length ? `found ${listing.found.join(", ")} (listing ≈ ${listing.tokens} tokens per child)` : "none found"}`
        + `${listing.missing.length ? `; missing (skipped) ${listing.missing.join(", ")}` : ""}`);
    }
    if (!trusted) {
      const api = typeof (pi as { ProjectTrustStore?: unknown }).ProjectTrustStore === "function";
      check("warn", `this project is not trusted${api ? "" : " (this Pi has no project trust, so none is)"}: its .pi/subagent-templates and .pi/subagent-workflows are not read; workflow scripts there are code from the repository and run only once Pi trusts the project`);
    }
    const workflows = await loadWorkflows(input.agentDir, input.cwd, trusted);
    check(workflows.skipped.length ? "warn" : "ok", `${workflows.workflows.size} workflows (${[...workflows.workflows.keys()].join(", ")})${workflows.skipped.length ? `; skipped ${workflows.skipped.map(item => `${item.source}: ${item.error}`).join("; ")}` : ""}`);
    const scripts = [...workflows.workflows.values()].filter(workflow => workflow.script).length;
    check("ok", `workflow scripts: .js and .mjs, .ts ${typescriptLoads() ? "too" : "not on this runtime (needs Bun, or Node 22.18+)"}; ${scripts} loaded; they run in a worker with your permissions, their sub-agents under the same rules as any other`);
  } catch (error) { check("fail", `templates: ${errorText(error)}`); }
  try { check("ok", (await git(input.cwd, ["--version"])).trim()); }
  catch (error) { check("warn", `git unavailable (worktree isolation and the diff tool need it): ${errorText(error)}`); }
  try {
    await mkdir(input.artifacts, { recursive: true, mode: 0o700 });
    await access(input.artifacts, constants.W_OK);
    check("ok", `artifacts: ${input.artifacts}`);
  } catch (error) { check("fail", `artifacts not writable: ${input.artifacts}: ${errorText(error)}`); }
  check(input.relay.length ? "ok" : "warn", input.relay.length
    ? `automode: sub-agents load ${input.relay.length} policy extension(s); their tool calls are checked, and approved here while the relay runs`
    : "automode is not loaded: sub-agents run without approvals and ask the agent, not you");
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
  if (input.runners) detached(input, check);
  return lines;
}

/** Detached runners, the scheduler and what detached children get. */
function detached(input: DoctorInput, check: (level: "ok" | "warn" | "fail", text: string) => void): void {
  check(input.runnerEntry ? "ok" : "fail", input.runnerEntry ? `detached runner: ${input.runnerEntry}` : "detached runner file is missing: detach, detached missions and schedules cannot start");
  check(input.gate ? "ok" : "warn", input.gate
    ? "detached children load automode's gate: what it would ask about is denied (no one to ask), the rest follows its rules"
    : "automode is not loaded: detached children run without approvals");
  check(input.search ? "ok" : "warn", input.search ? `web search for children (researcher, evidence-auditor): ${input.search}` : "pi-ano-search is not loaded: researcher and evidence-auditor cannot start");
  const runners = input.runners ?? [];
  const live = runners.filter(runner => runner.alive);
  check("ok", `${live.length} detached runner(s) running, ${runners.length - live.length} finished or stopped`);
  for (const runner of runners.slice(-12)) {
    const status = runner.status;
    const age = status ? Math.round((Date.now() - Date.parse(status.heartbeatAt)) / 1000) : undefined;
    const runs = runnerRuns(runner);
    const stale = status?.state === "running" && !runner.alive;
    const lingering = stale && pidAlive(status?.pid);
    const label = `runner ${runner.id.slice(0, 8)} ${runner.job.kind}${runner.job.schedule ? " (scheduled)" : ""} · ${runner.alive ? "running" : status?.state ?? "not started"} · pid ${status?.pid ?? "-"}`
      + `${age !== undefined ? ` · heartbeat ${age}s ago` : ""} · ${runs.length} run(s), ${runs.filter(run => isLive(run.state)).length} live${runner.job.project ? ` · ${runner.job.project}` : ""}`;
    check(lingering ? "fail" : stale ? "warn" : "ok", lingering ? `${label}: process alive without heartbeat for over ${STALE_MS / 1000}s (/subagents cleanup stops it)`
      : stale ? `${label}: ended without finishing; its runs are interrupted and can resume` : label);
  }
  const schedules = input.schedules ?? [];
  if (schedules.length) {
    const active = schedules.filter(schedule => !schedule.paused);
    const scheduler = runners.some(runner => runner.job.kind === "scheduler" && runner.alive);
    check(active.length && !scheduler ? "warn" : "ok", `${schedules.length} schedule(s), ${active.length} active; scheduler ${scheduler ? "running" : active.length ? "not running (starts with the next Pi session)" : "not needed"}`);
  }
}
