// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import path from "node:path";
import os from "node:os";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { JsonValue } from "@earendil-works/pi-ai";
import {
  getAgentDir, SettingsManager, VERSION,
  type ExtensionAPI, type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { matchesKey, Text, type Component } from "@earendil-works/pi-tui";
import { customAgentsNote, loadTemplates, projectTrusted, STARTER } from "./templates.ts";
import { FileArtifacts } from "./artifacts.ts";
import { loadSubagentsConfig } from "./config.ts";
import { registerOwner, setSubagentCheck, watchMessages, type RegisteredOwner } from "@anorebel/pi-ano-shared";
import { profilesIn, quietCall } from "./quiet.ts";
import { createSubagentsOwner } from "./settings.ts";
import { attach, parseCommand, resolveRun, type InspectActions } from "./inspect.ts";
import {
  DESCRIPTION, OutputSchema, Parameters, parseRequest, presentFinished, presentLaunch, presentRun, presentSummary, presentWake, resultPreview,
} from "./tool.ts";
import { errorText, isLive, type Profile, type RunRecord, type Task } from "./types.ts";
import { BoundaryEditor } from "./navigation.ts";
import { batchSummary, HumanState, stateLabel } from "./presentation.ts";
import { frameLines, holdKey, plain, runCards, runnerCards, selfFrame, syncWidget, withHint, type CardState, type WidgetSlot } from "./ui.ts";
import { failureText, lastAssistantText, unfinished } from "./failure.ts";
import { prepare, takeRepairs } from "./repair.ts";
import { registerMentions } from "./mentions.ts";
import { registerBtw, type Btw } from "./btw.ts";
import { registerGoals, type Goals } from "./goals.ts";
import { canonicalDirectory } from "./workspace.ts";
import { backgroundTaskSnapshot } from "./dashboard.ts";
import { liveIds, Owner, parked, PROTOCOL, type Link, type Wake } from "./owner.ts";
import { loadWorkflows, workflowFolders, type ChainRecord } from "./workflows.ts";
import { mergeWorktree, removeWorktree } from "./worktree.ts";
import { openFleet, type FleetActions } from "./fleet.ts";
import { doctor } from "./doctor.ts";
import type { LensEntry } from "./lsp.ts";
import { capabilityCeiling, costData, EVENTS, legacyState, registerDelegation, registerRpc, registerRuntimeAgents, type CompatHost } from "./compat.ts";
import { frame } from "./mail.ts";
import { formatUsage, measuredUsage, usageTotals } from "./usage.ts";
import { Background } from "./background.ts";
import { listRunners, prune, RUNNER_ENTRY, terminate, STALE_MS, type Job } from "./detached.ts";
import { forkSeed } from "./fork.ts";
import { councilMembers, councilSteps, describeEstimate, estimate, parseCouncilArgs, type Fusion } from "./council.ts";
import { verifiedText, verifyAttestation, type Verified } from "./attest.ts";
import { listMissions, MISSION_GATE, newMission, planStep, removeMission, saveMission, viewMission, type Mission } from "./missions.ts";
import { createSchedule, fire, listSchedules, nextFire, removeSchedule, saveSchedule, schedulerRunning, type Schedule } from "./schedules.ts";
import { workspaceRoot } from "./workspace.ts";
import type { ManageOp } from "./tool.ts";
import type { Gate, Step } from "./workflows.ts";

/** The bundled skill folder (skills/subagents), offered through resources_discover. */
export const SKILLS = path.dirname(path.dirname(STARTER));
/** Prompt shortcuts (/parallel-review, /review-loop, ...), offered the same way unless `prompts: false`. */
export const PROMPTS = path.join(path.dirname(SKILLS), "shortcuts");

/** Match the stable Pi 1.x peer range; minor/patch upgrades are not host changes. Bun hosts are allowed (pi-ano runs on both). */
export function assertSupportedPiHost(version: string): void {
  if (!/^1\.(0|[1-9]\d*)\.(0|[1-9]\d*)(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/.test(version)) {
    throw new Error(`Unsupported Pi host ${version}; use Pi 1.x (>=1.0.0, <2.0.0; no prereleases)`);
  }
}

/** Events the SUBAGENTS panel (in pi-ano-ui) reads: every run of this session, live first. */
export const RUNS_EVENT = "pi-ano:subagents:runs:v1";
export const RUNS_REQUEST = "pi-ano:subagents:runs:request:v1";
/** The SUBAGENTS panel's clear row: hides this session's finished runs. */
export const CLEAR_EVENT = "pi-ano:subagents:clear:v1";
/** Any extension (or the panel) may ask for the fleet view, optionally opening one run's thread. */
export const OPEN_EVENT = "pi-ano:subagents:open:v1";
export const FLEET_SHORTCUT = "ctrl+alt+s";
/** Session entries recording each run, so a restarted Pi can show and resume interrupted ones. */
export const RUN_ENTRY = "pi-ano-subagents:run";
/** Session entries naming each chain's saved state, so a restarted Pi can resume the whole chain. */
export const CHAIN_ENTRY = "pi-ano-subagents:chain";

/** pi-subagents (npm) is loaded, or this is one of its children: it owns delegation, so this package stays out of the way. */
export function piSubagentsLoaded(pi: ExtensionAPI): boolean {
  if (process.env.PI_SUBAGENT_CHILD === "1") return true;
  try {
    return pi.getCommands().some(command => command.name === "subagents-doctor")
      || pi.getAllTools().some(tool => tool.name === "subagents_enable");
  } catch { return false; }
}

/**
 * Extensions a child session must load so the owner's policy follows it: the carriers other
 * extensions put in pi-subagents' required-child-extension registry (automode's relay carrier
 * forwards ask_user_question), plus the extension that owns /automode, which then forwards every
 * tool call's approval to the owning session through that carrier.
 */
/** The extension that owns /automode (its gate), if it is a file children can load. */
export function gatePath(pi: ExtensionAPI): string | undefined {
  let gate: string | undefined;
  try { gate = pi.getCommands().find(command => command.name === "automode")?.sourceInfo.path; } catch { /* not bound */ }
  return gate && !gate.startsWith("<") && !gate.startsWith("builtin:") ? gate : undefined;
}
/** pi-ano-search's extension file, when that package (and its `search` tool) is loaded. */
export function searchPath(pi: ExtensionAPI): string | undefined {
  try {
    const tool = pi.getAllTools().find(item => item.name === "search");
    const file = tool?.sourceInfo?.path;
    return file && /pi-ano-search|[\\/]packages[\\/]search[\\/]/.test(`${file} ${tool.sourceInfo.source}`) && existsSync(file) ? file : undefined;
  } catch { return undefined; }
}
/** Skills this session loaded, by name, for agents that list skills. */
export function skillPaths(pi: ExtensionAPI, roots: readonly string[] = defaultSkillRoots()): Map<string, string> {
  const skills = new Map<string, string>();
  try {
    for (const command of pi.getCommands()) if (command.source === "skill" && command.sourceInfo?.path) skills.set(command.name.replace(/^skill:/, ""), command.sourceInfo.path);
  } catch { /* not bound */ }
  // Skills excluded from this session (Pi's `skills` setting) are still offered to agents that name them,
  // so a session can keep them out of its own context while e.g. designer still gets its design skills.
  for (const [name, file] of installedSkills(roots)) if (!skills.has(name)) skills.set(name, file);
  return skills;
}

/** Pi's global skill folders: the agent dir's skills and the Agent Skills location. */
function defaultSkillRoots(): string[] {
  let agentDir: string | undefined;
  try { agentDir = getAgentDir(); } catch { /* host without an agent dir */ }
  return [...(agentDir ? [path.join(agentDir, "skills")] : []), path.join(os.homedir(), ".agents", "skills")];
}

/** name → SKILL.md for each `<root>/<dir>/SKILL.md` whose frontmatter has a name; first root wins. */
export function installedSkills(roots: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const root of roots) {
    let entries: string[];
    try { entries = readdirSync(root); } catch { continue; }
    for (const entry of entries.sort()) {
      const file = path.join(root, entry, "SKILL.md");
      let head: string;
      try { head = readFileSync(file, "utf8").slice(0, 4096); } catch { continue; }
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(head)?.[1] ?? "";
      const name = /^name:\s*["']?([a-z0-9][a-z0-9-]*)["']?\s*$/m.exec(front)?.[1];
      if (name && !found.has(name)) found.set(name, file);
    }
  }
  return found;
}

export function childExtensions(pi: ExtensionAPI, sessionId: string): string[] {
  const store = (globalThis as Record<symbol, unknown>)[Symbol.for("pi-subagents.required-child-extensions.v1")] as
    { version?: unknown; bySession?: unknown } | undefined;
  const required = store?.version === 1 && store.bySession instanceof Map
    ? (store.bySession.get(sessionId) as readonly { path: string }[] | undefined) ?? [] : [];
  // The gate goes along even without a carrier (print mode, a relay that failed to start): alone it
  // denies what it would ask about. A child must never run ungated because no one can answer.
  const gate = gatePath(pi);
  return [...new Set([...required.map(entry => entry.path), ...(gate ? [gate] : [])])];
}

// Reload can replace module instances. Unknown cleanup must still block launches
// in the same process; it must not disappear with the old extension runtime.
const HEALTH = Symbol.for("@anorebel/pi-ano-subagents/cleanup-unknown");
const health = globalThis as typeof globalThis & { [HEALTH]?: true | { id: string; metadataPath: string } };
function assertHealthy(): void {
  const cause = health[HEALTH];
  if (cause) throw new Error("A prior sub-agent has unknown cleanup. Restart Pi before launching any more sub-agents."
    + (cause === true ? "" : ` Run: ${cause.id}; evidence: ${cause.metadataPath}`));
}
// Persisted session entry type: kept from the upstream name so sessions recorded before the rename still replay.
const ADMISSIONS = "minimal-subagents-admissions";
/** A workflow script's detached runner deadline, in run timeouts (it may run many children in turn). */
const SCRIPT_STEPS = 12;
const DETACHED_NOTE ="Receipt only. It runs in a detached process that keeps going if Pi quits; results wake you here, or the next session in this project.";
/** print and json modes end when the prompt resolves: launches wait for their own results there. */
const headless = (ctx: ExtensionContext) => ctx.mode === "print" || ctx.mode === "json";

function modelLabel(ctx: ExtensionContext): string | undefined {
  return ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
}
/** Cumulative launches recorded by this owner survive reload and /tree; restore the high-water mark. */
function admittedCount(ctx: ExtensionContext, owner: string): number {
  let admitted = 0;
  for (const entry of ctx.sessionManager.getEntries()) {
    if (entry.type !== "custom" || entry.customType !== ADMISSIONS) continue;
    const data = entry.data as { owner?: string; count?: number } | undefined;
    if (data?.owner === owner && Number.isSafeInteger(data.count) && data.count! >= 0) admitted = Math.max(admitted, data.count!);
  }
  return admitted;
}
/** The latest recorded state of each run this owner launched, from the session's entries. */
export function recordedRuns(entries: readonly { type: string; customType?: string; data?: unknown }[], owner: string): RunRecord[] {
  const runs = new Map<string, RunRecord>();
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== RUN_ENTRY) continue;
    const record = entry.data as RunRecord | undefined;
    if (record?.owner === owner && typeof record.id === "string" && typeof record.state === "string") runs.set(record.id, record);
  }
  return [...runs.values()];
}
/** Saved chain states this owner recorded, oldest first (one per chain). */
export function recordedChains(entries: readonly { type: string; customType?: string; data?: unknown }[], owner: string): string[] {
  const files = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== CHAIN_ENTRY) continue;
    const data = entry.data as { owner?: string; id?: string; file?: string } | undefined;
    if (data?.owner === owner && typeof data.id === "string" && typeof data.file === "string") files.set(data.id, data.file);
  }
  return [...files.values()];
}
const cost = (run: RunRecord) => { const usage = measuredUsage(run.usage); return usage?.cost ? `$${usage.cost.toFixed(usage.cost < 1 ? 3 : 2)}` : undefined; };

interface Host {
  owner: string; ctx: ExtensionContext; own: Owner; widget: WidgetSlot; inspecting?: boolean; closeThread?: () => void; fleetOpen?: boolean;
  /** Workspace root of the session: detached runs, missions and schedules belong to it. */
  project: string; bg: Background; chainsRecorded: Set<string>;
}

export default function subagents(pi: ExtensionAPI): void {
  let host: Host | undefined;
  let closing: Promise<void> | undefined;
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let clock: ReturnType<typeof setInterval> | undefined;
  const inspectors = new Set<() => void>();
  /** Tool rows whose cards read state no in-session run ticks (detached runs, a blocking wait): redrawn by the clock. */
  const pulses = new Map<string, () => void>();
  const messages = watchMessages(pi);
  /** The newest tool row of each run draws its card; earlier rows (its launch, an older wait) keep one line. */
  const cardRow = new Map<string, string>(), rowsSeen = new Set<string>();
  function claimCards(row: string | undefined, ids: string[]): (id: string) => boolean {
    if (!row) return () => true;
    if (!rowsSeen.has(row) && ids.length) { rowsSeen.add(row); for (const id of ids) cardRow.set(id, row); }
    return id => (cardRow.get(id) ?? row) === row;
  }
  const agentDir = getAgentDir();
  const runtimeAgents = new Map<string, Profile>();
  let dashboardKey = "";
  let unsubDashboard: (() => void) | undefined;
  /** Last published state per run, for pi-subagents' started/complete events. */
  const announced = new Map<string, string>();
  function emit(name: string, data: unknown): void {
    try { pi.events?.emit?.(name, data); } catch { /* Display consumers never determine run authority. */ }
  }
  function publishDashboard(force = false): void {
    if (!host) return;
    const runs = host.own.manager.list();
    for (const run of runs) {
      const before = announced.get(run.id);
      if (before === run.state) continue;
      announced.set(run.id, run.state);
      const base = { version: 1, id: run.id, runId: run.id, agent: run.agent, sessionId: host.owner, cwd: run.cwd, state: legacyState(run.state) };
      if (!before && isLive(run.state)) emit(EVENTS.asyncStarted, { ...base, mode: "single", agents: [run.agent] });
      else if (before && isLive(before as RunRecord["state"]) && !isLive(run.state)) {
        emit(EVENTS.asyncComplete, { ...base, success: run.state === "completed", ...(run.reportPath ? { artifactPath: run.reportPath } : {}), ...(run.error ? { error: run.error } : {}) });
      }
    }
    const snapshot = backgroundTaskSnapshot(host.owner, runs);
    const key = JSON.stringify(snapshot);
    if (!force && key === dashboardKey) return;
    dashboardKey = key;
    emit("pi:background-tasks", snapshot);
    emit(EVENTS.jobsChanged, { version: 1, sessionId: host.owner });
    publishRuns(host.owner);
  }
  /** Display-only run list for the SUBAGENTS panel; sent even before the first run so the panel knows this source. */
  function publishRuns(sessionId: string): void {
    if (!installed) return;
    const minutes = host?.own.config.clearAfterMinutes ?? 0;
    const old = (run: RunRecord) => minutes > 0 && !isLive(run.state) && Date.now() - Date.parse(run.endedAt ?? run.startedAt) > minutes * 60_000;
    const runs = host?.owner === sessionId ? host.own.manager.list().filter(run => !host!.widget.state?.dismissed.has(run.id) && !old(run)) : [];
    emit(RUNS_EVENT, { version: 1, sessionId, runs: runs.map(run => ({
      id: run.id, name: host!.widget.state!.name(run), state: run.state, startedAt: Date.parse(run.startedAt),
      ...(run.endedAt ? { endedAt: Date.parse(run.endedAt) } : {}), ...(cost(run) ? { cost: cost(run) } : {}),
    })), hint: `${FLEET_SHORTCUT} fleet` });
  }
  pi.events?.on?.(RUNS_REQUEST, data => {
    const request = data as { version?: unknown; sessionId?: unknown } | null;
    if (request?.version === 1 && typeof request.sessionId === "string") publishRuns(request.sessionId);
  });
  pi.events?.on?.(CLEAR_EVENT, data => {
    const request = data as { version?: unknown; sessionId?: unknown } | null;
    if (request?.version !== 1 || !host || request.sessionId !== host.owner) return;
    dismissRuns(host, [...host.own.manager.list(), ...host.bg.runs()].filter(run => !isLive(run.state)).map(run => run.id));
  });
  pi.events?.on?.(OPEN_EVENT, data => {
    const request = data as { version?: unknown; id?: unknown } | null;
    if (request?.version !== 1 || !host) return;
    const ctx = host.ctx;
    void (typeof request.id === "string" ? openThread(ctx, request.id) : fleet(ctx));
  });
  // pi-lens's published diagnostics (full replace per file, higher seq wins), reused by edit runs' LSP check when fresher than the file.
  const lens = new Map<string, LensEntry>();
  let lensSeq = -1;
  pi.events?.on?.("pilens:diagnostics", data => {
    const payload = data as { v?: unknown; seq?: unknown; ts?: unknown; files?: unknown } | null;
    if (payload?.v !== 1 || typeof payload.seq !== "number" || payload.seq <= lensSeq || !Array.isArray(payload.files)) return;
    lensSeq = payload.seq;
    const ts = typeof payload.ts === "number" ? payload.ts : Date.now();
    for (const file of payload.files as { path?: unknown; diagnostics?: unknown; truncated?: unknown }[]) {
      if (typeof file?.path !== "string" || !Array.isArray(file.diagnostics)) continue;
      lens.delete(file.path);
      // A capped file entry is not the whole picture: let a language server check it.
      if (file.truncated !== true) lens.set(file.path, { ts, diagnostics: file.diagnostics as LensEntry["diagnostics"] });
    }
    for (const key of lens.keys()) { if (lens.size <= 2000) break; lens.delete(key); }
  });
  let installed = false;
  let session: ExtensionContext | undefined;
  let plainEditor: BoundaryEditor | undefined;
  let plainFactory: Parameters<ExtensionContext["ui"]["setEditorComponent"]>[0];
  let ready: (() => void) | undefined;
  // The Subagents tab in /settings-hub; the hub is optional, sub-agents work without it.
  let hubOwner: RegisteredOwner | undefined;
  let releaseRosterKeys: (() => void) | undefined;
  // Questions asked while the agent works wait here until it is about to stop: one it answered by then
  // (it saw the question in status or wait) wakes nobody.
  const questions: { state: Host; wake: Extract<Wake, { kind: "run" }> }[] = [];
  const flushQuestions = () => {
    for (const { state, wake } of questions.splice(0)) {
      if (host !== state) continue;
      const { id, question } = wake.record;
      const now = state.own.manager.has(id) ? state.own.manager.status(id) : state.bg.find(id)?.run;
      if (question && now?.question?.id === question.id) send(state, wake);
    }
  };
  // Pi reads its follow-up queue right after this hook, so a question sent here still continues the run.
  pi.on("turn_end", event => { if (!event.toolResults.length) flushQuestions(); });
  pi.on("agent_settled", flushQuestions);
  // Runs that ended a while ago leave the panel at the next turn boundary.
  pi.on("agent_start", () => { if (host) publishRuns(host.owner); });
  pi.on("agent_end", () => { if (host) publishRuns(host.owner); });
  pi.on("session_start", async (_event, ctx) => {
    session = ctx;
    // Registered here, not at load: every extension has loaded by now, so an installed
    // pi-subagents (whose `subagent` would otherwise clash with ours) can be seen and left alone.
    if (!installed) {
      if (piSubagentsLoaded(pi)) return;
      installed = true;
      install();
    }
    hubOwner?.dispose();
    try { hubOwner = registerOwner(pi, ctx.sessionManager.getSessionId(), createSubagentsOwner()); } catch { hubOwner = undefined; }
    const owner = ctx.sessionManager.getSessionId();
    publishRuns(owner);
    offerMentions?.(ctx);
    btw?.restore(ctx);
    goals?.restore(ctx);
    if (ctx.mode === "tui" && typeof ctx.ui.getEditorComponent === "function" && !ctx.ui.getEditorComponent()) {
      plainFactory = (tui, theme, keys) => {
        plainEditor = new BoundaryEditor(tui, theme, keys);
        plainEditor.onDownBoundary = () => { if (!host?.inspecting) host?.widget.instance?.focusRoster(); };
        return plainEditor;
      };
      ctx.ui.setEditorComponent(plainFactory);
    } else if (ctx.mode === "tui" && typeof ctx.ui.onTerminalInput === "function" && !releaseRosterKeys) {
      // Another extension owns the editor (pi-queue-steer-factory, say), so the boundary editor is not
      // there. With the input empty, Down or Left still moves to the roster; anything else goes on to Pi.
      try {
        releaseRosterKeys = ctx.ui.onTerminalInput(data => {
          const widget = host?.widget.instance;
          if (!widget || host?.inspecting || host?.fleetOpen || !widget.editorFocused()) return undefined;
          if (!matchesKey(data, "down") && !matchesKey(data, "left")) return undefined;
          if (ctx.ui.getEditorText() !== "") return undefined;
          widget.focusRoster();
          return widget.focused ? { consume: true } : undefined;
        });
      } catch { releaseRosterKeys = undefined; }
    }
    // Take over runs that kept working through a /reload, show the ones a restart interrupted, and pick up detached runs of this project.
    const waiting = parked().get(owner);
    const project = await workspaceRoot(ctx.cwd).catch(() => ctx.cwd);
    const detached = listRunners(agentDir).filter(runner => runner.job.project === project && runner.job.kind !== "scheduler");
    if (detached.length || (typeof ctx.sessionManager.getEntries === "function" && recordedChains(ctx.sessionManager.getEntries(), owner).length)) {
      try {
        const state = await current(ctx);
        const working = state.bg.runs().filter(run => isLive(run.state)).length;
        if (working) ctx.ui.notify(`Sub-agents: ${working} detached run(s) still working in this project; /subagents to see them`, "info");
      } catch (error) { try { ctx.ui.notify(`Sub-agents: detached runs not picked up: ${plain(errorText(error))}`, "warning"); } catch { /* No UI. */ } }
    }
    try { ensureScheduler(ctx); } catch (error) { try { ctx.ui.notify(`Sub-agents: scheduler not started: ${plain(errorText(error))}`, "warning"); } catch { /* No UI. */ } }
    if (waiting || (typeof ctx.sessionManager.getEntries === "function" && recordedRuns(ctx.sessionManager.getEntries(), owner).length)) {
      try {
        const state = await current(ctx);
        const interrupted = state.own.manager.list().filter(run => run.state === "interrupted" && !waiting);
        if (waiting) ctx.ui.notify(`Sub-agents: ${liveIds(state.own).length} still working after reload`, "info");
        else if (interrupted.length) ctx.ui.notify(`Sub-agents: ${interrupted.length} run(s) were interrupted when Pi stopped; /subagents to resume`, "warning");
      } catch (error) { try { ctx.ui.notify(`Sub-agents not restored: ${plain(errorText(error))}`, "warning"); } catch { /* No UI. */ } }
    }
    ready?.();
  });
  // The skill teaches this package's `subagent` contract, so it is offered only when that tool is ours.
  pi.on("resources_discover", () => {
    if (!installed) return {};
    let prompts = true;
    try { prompts = loadSubagentsConfig(() => undefined).config.prompts; } catch { /* doctor reports a broken config; the shortcuts stay */ }
    return { skillPaths: [SKILLS], ...(prompts ? { promptPaths: [PROMPTS] } : {}) };
  });

  pi.registerMessageRenderer?.("minimal-subagent", (message, { expanded }, theme) => {
    const details = message.details as { title?: string; state?: string; kind?: string; summary?: string; isError?: boolean } | undefined;
    const title = details?.summary && details.kind !== "question" ? "Sub-agents" : details?.title ?? "Sub-agent";
    const status = details?.kind === "question" ? `Needs reply${details.summary ? ` · ${details.summary}` : ""}`
      : details?.summary ?? details?.state ?? "Finished · report saved (unverified)";
    return new Text(`${theme.fg(details?.isError ? "error" : "accent", plain(title, 180))} · ${plain(status)}${expanded ? `\n${plain(typeof message.content === "string" ? message.content : JSON.stringify(message.content), 4096)}` : ""}`, 0, 0);
  });

  function draw(publish = false): void {
    if (!host) return;
    bindKeys(host.ctx);
    if (publish) publishDashboard();
    const runs = host.own.manager.list();
    host.widget.state!.keep = btw?.current();
    try { syncWidget(host.ctx, runs, Boolean(health[HEALTH]), id => { void openThread(host!.ctx, id); }, host.widget); } catch { /* Terminal availability is not run evidence. */ }
    // A snapshot: each invalidate re-renders its row, which may delete and re-add its entry (a live Map iteration would revisit it forever).
    for (const invalidate of [...pulses.values()]) { try { invalidate(); } catch { /* A closed row stops pulsing on its next render. */ } }
    const ticking = runs.some(run => isLive(run.state)) || pulses.size > 0;
    if (ticking) tick();
    else if (!ticking && clock) { clearInterval(clock); clock = undefined; }
  }
  /** Starts the one-second clock (TUI only); draw() stops it once nothing ticks. */
  function tick(): void {
    if (!clock && host?.ctx.mode === "tui") clock = setInterval(() => draw(false), 1000);
  }
  /** A run by exact ID or prefix: this session's, else a detached one (read from its runner at most once a second). */
  const farCache = new Map<string, { at: number; run?: RunRecord }>();
  function lookupAny(id: string): RunRecord | undefined {
    if (!host) return undefined;
    try { return host.own.manager.status(id); } catch { /* Not in this session. */ }
    const cached = farCache.get(id);
    if (cached && Date.now() - cached.at < 1000) return cached.run;
    let run: RunRecord | undefined;
    try { run = host.bg.find(id)?.run; } catch { run = undefined; }
    farCache.set(id, { at: Date.now(), run });
    while (farCache.size > 64) farCache.delete(farCache.keys().next().value!);
    return run;
  }
  /** A failed run's block, with its last words from the transcript or, in this session, its live preview. */
  function failureFor(run: RunRecord): string {
    if (host && !host.own.config.failureOutput) return failureText(run, undefined, false);
    let partial = lastAssistantText(run.sessionPath);
    if (!partial && host?.own.manager.has(run.id)) { const tail = host.own.manager.preview(run.id).join("\n").trim(); partial = tail ? tail.slice(-2000) : undefined; }
    return failureText(run, partial);
  }
  function changed(): void {
    if (!host) return;
    for (const [id] of host.own.chains) {
      const file = host.own.chainFile(id);
      if (file && !host.chainsRecorded.has(id)) { host.chainsRecorded.add(id); try { pi.appendEntry(CHAIN_ENTRY, { owner: host.owner, id, file }); } catch { /* Resume after a restart needs it; the run still goes on. */ } }
    }
    for (const listener of inspectors) { try { listener(); } catch { /* Overlay never determines run success. */ } }
    if (!refresh) refresh = setTimeout(() => { refresh = undefined; draw(true); }, 100);
  }
  /** Sends a wake-up to the agent: at its next turn boundary while it works, or starting a turn when idle. */
  function deliver(state: Host, wake: Wake): void {
    if (wake.kind !== "run" || wake.event !== "question") { send(state, wake); return; }
    questions.push({ state, wake });
    if (state.ctx.isIdle?.() !== false) flushQuestions();
  }
  function send(state: Host, wake: Wake): void {
    const titles = state.widget.state!;
    let content: string, details: Record<string, unknown>;
    if (wake.kind === "run") {
      titles.remember(state.own.manager.list());
      content = presentWake(wake.record, wake.event, wake.finished, host?.own.config.failureOutput ?? true);
      details = { id: wake.record.id, kind: wake.event, title: titles.title(wake.record), state: stateLabel(wake.record), summary: batchSummary(wake.finished, wake.event === "question"),
        ...(wake.event === "finished" && wake.finished.some(unfinished) ? { isError: true } : {}) };
    } else if (wake.kind === "chain") {
      const what = wake.chain.mission ? "mission" : "chain";
      content = `Sub-agent ${what} ${wake.chain.state === "interrupted" && wake.chain.error === "Paused" ? "paused" : wake.chain.state} (unverified): ${resultPreview(wake.chain)}\n`
        + (wake.chain.state === "completed" ? "Read the reports before acting." : `Read the reports; resume continues it from step ${wake.chain.step}.`);
      details = { id: wake.chain.id, kind: "chain", title: `${what === "mission" ? "Mission" : "Chain"} ${wake.chain.name}`, state: wake.chain.state };
    } else {
      content = frame(wake.mail);
      details = { id: wake.mail.id, kind: "message", title: `Message from ${wake.mail.fromName}`, state: "message" };
    }
    // Pi delivers a follow-up after the current turn, or starts a turn when idle; the owner queues it while no runtime is bound.
    pi.sendMessage({ customType: "minimal-subagent", content, display: true, details }, { triggerTurn: true, deliverAs: "followUp" });
  }
  async function current(ctx: ExtensionContext): Promise<Host> {
    // Never mint a replacement manager while the previous one is still stopping sub-agents.
    if (closing) await closing;
    assertSupportedPiHost(VERSION);
    const owner = ctx.sessionManager.getSessionId();
    if (host && host.owner !== owner) throw new Error("Agent session changed without shutdown; refuse to transfer run ownership");
    if (host) { host.ctx = ctx; refreshLink(host.own.link, ctx); bindKeys(ctx); return host; }
    const settings = SettingsManager.create(ctx.cwd, agentDir, { projectTrusted: ctx.isProjectTrusted() });
    const errors = settings.drainErrors();
    if (errors.length) throw new Error(`Invalid Pi settings: ${errors.map(error => error.error.message).join("; ")}`);
    const { config } = loadSubagentsConfig(() => (settings.getSettings() as unknown as Record<string, unknown>).minimalSubagents);
    const waiting = parked().get(owner);
    parked().delete(owner);
    let own: Owner;
    if (waiting && waiting.protocol === PROTOCOL) own = waiting;
    else {
      // A parked owner from another package version keeps its runs to itself until they settle.
      const ownerHash = createHash("sha256").update(owner).digest("hex").slice(0, 20);
      // Stable per-owner evidence root: reports for runs admitted before a reload or
      // /tree remint stay resolvable instead of leaking into orphaned UUID trees.
      const store = new FileArtifacts(path.join(agentDir, "pi-ano", "subagents", ownerHash));
      own = new Owner({
        owner, config, store, admitted: admittedCount(ctx, owner), agentDir, chainDir: path.join(agentDir, "pi-ano", "subagents", ownerHash, "chains"),
        link: { thinking: pi.getThinkingLevel(), scoped: [], extensions: [] },
        unsafeCleanup: record => { health[HEALTH] = { id: record.id, metadataPath: record.metadataPath }; },
        assertLaunchable: assertHealthy,
      });
      if (typeof ctx.sessionManager.getEntries === "function") {
        own.manager.restore(recordedRuns(ctx.sessionManager.getEntries(), owner));
        for (const file of recordedChains(ctx.sessionManager.getEntries(), owner)) own.restoreChain(file);
      }
    }
    refreshLink(own.link, ctx);
    const project = await workspaceRoot(ctx.cwd).catch(() => ctx.cwd);
    // eslint-disable-next-line prefer-const
    let state!: Host;
    const bg = new Background({
      agentDir, project, config: () => own.config, changed: () => changed(),
      deliver: wake => { if (host === state) deliver(state, wake); },
    });
    state = { owner, ctx, own, widget: { state: new HumanState() }, project, bg, chainsRecorded: new Set(own.chains.keys()) };
    host = state;
    dashboardKey = "";
    announced.clear();
    for (const run of own.manager.list()) announced.set(run.id, run.state);
    unsubDashboard = pi.events?.on?.("pi:background-tasks:request", data => {
      const request = data as { version?: unknown; sessionId?: unknown } | null;
      if (request?.version === 1 && request.sessionId === host?.owner) publishDashboard(true);
    });
    own.attach({
      changed,
      recorded: record => { if (host === state) pi.appendEntry(RUN_ENTRY, record); },
      admissions: count => { if (host === state) pi.appendEntry(ADMISSIONS, { owner, count }); },
      deliver: wake => {
        if (host !== state) throw new Error("No live agent runtime");
        // A side question is the person's: it tells them, never the agent.
        if (wake.kind === "run" && wake.record.side) { if (!goals?.side(state.ctx, wake.record, wake.event)) btw?.settled(state.ctx, wake.record, wake.event); return; }
        if (wake.kind === "chain") goals?.settled(state.ctx, wake.chain);
        if (headless(state.ctx) && wake.kind !== "mail" && !(wake.kind === "run" && wake.event === "question")) return; // Waited for in the tool call.
        deliver(state, wake);
      },
      runtimeAgents,
      // Workflow scripts ask the person here, in the owning session's dialog (where the relay brings children's questions).
      async ask(question, options, signal) {
        const ctx = state.ctx;
        if (host !== state || !ctx.hasUI || headless(ctx)) throw new Error("No one can answer here (a print or JSON run, or the session ended); ask needs an interactive session");
        const answer = options ? await ctx.ui.select(question, options, { signal }) : await ctx.ui.input(question, undefined, { signal });
        if (answer === undefined) throw new Error("The person did not answer");
        return answer;
      },
    });
    publishDashboard(true);
    bindKeys(ctx);
    draw();
    // Print and JSON sessions end with their prompt: detached results wait for an interactive session.
    if (!headless(ctx) && bg.runners().length) bg.watch();
    return state;
  }
  function refreshLink(link: Link, ctx: ExtensionContext): void {
    link.fork = () => forkSeed(ctx.sessionManager as unknown as Parameters<typeof forkSeed>[0], host?.own.config.forkMaxChars ?? 120000);
    link.search = searchPath(pi);
    link.skills = skillPaths(pi);
    link.lens = file => lens.get(file);
    link.registry = ctx.modelRegistry;
    link.agentModel = modelLabel(ctx);
    link.thinking = pi.getThinkingLevel();
    link.scoped = ctx.scopedModels.map(({ model }) => `${model.provider}/${model.id}`);
    link.extensions = childExtensions(pi, ctx.sessionManager.getSessionId());
  }
  function actions(state: Host): InspectActions {
    const manager = state.own.manager;
    const remote = (id: string) => !manager.has(id) && state.bg.has(id);
    return {
      status: id => remote(id) ? state.bg.find(id)!.run! : manager.status(id),
      preview: id => remote(id) ? [] : manager.preview(id),
      steer: async (id, message) => { if (remote(id)) { await state.bg.send(id, { action: "steer", message }); return "sent"; } return manager.steer(id, message); },
      followUp: async (id, message) => { if (remote(id)) { await state.bg.send(id, { action: "followUp", message }); return "sent"; } return manager.followUp(id, message); },
      reply: (id, requestId, message) => remote(id) ? state.bg.send(id, { action: "reply", requestId, message }) : manager.reply(id, requestId, message),
      resume: async id => { await resumeAny(state, id); },
      stop: id => remote(id) ? state.bg.send(id, { action: "stop" }) : manager.stop(id),
      live: () => [...manager.live(), ...state.bg.runs().filter(run => isLive(run.state))],
      subscribe: listener => { inspectors.add(listener); return () => { inspectors.delete(listener); }; },
      continue: (id, message) => btw ? btw.follow(state.ctx, id, message) : Promise.reject(new Error("Side questions are not available")),
      mail: id => {
        const thread = state.own.mail.thread(id);
        const board = manager.has(id) ? state.own.mail.boardOf(manager.status(id)) : {};
        return [
          ...(thread.length ? ["", "Messages:", ...thread.map(mail => `  ${mail.from === id ? `→ ${mail.toName}` : `← ${mail.fromName}`} #${mail.seq} [${mail.state}] ${mail.text.replace(/\s+/g, " ").slice(0, 200)}`)] : []),
          ...(Object.keys(board).length ? ["", "Board:", ...Object.entries(board).map(([key, value]) => `  ${key}: ${value.split("\n")[0]!.slice(0, 160)}`)] : []),
        ];
      },
    };
  }
  /** Hides settled runs from the roster, the SUBAGENTS panel and the fleet. Reports and transcripts stay on disk. */
  function dismissRuns(state: Host, ids: string[]): number {
    const human = state.widget.state!;
    const live = new Set([...state.own.manager.list(), ...state.bg.runs()].filter(run => isLive(run.state)).map(run => run.id));
    let cleared = 0;
    for (const id of ids) if (!live.has(id) && !human.dismissed.has(id)) { human.dismissed.add(id); cleared++; }
    if (human.keep && human.dismissed.has(human.keep)) human.keep = undefined;
    draw(); publishRuns(state.owner);
    return cleared;
  }
  function fleetActions(state: Host): FleetActions {
    return {
      runs: () => [...state.own.manager.list(), ...state.bg.runs()],
      chains: () => [...[...state.own.chains.values()].map(chain => chain.snapshot()), ...state.bg.chains()],
      // Esc in the thread returns to the fleet it was opened from.
      open: id => { void openThread(state.ctx, id).then(() => { if (host === state && !state.inspecting) void fleet(state.ctx); }); },
      stop: id => state.own.chains.has(id) ? state.own.chains.get(id)!.stop() : state.own.manager.has(id) ? state.own.manager.stop(id) : state.bg.send(id, { action: "stop" }),
      resume: async id => { await resumeAny(state, id); },
      subscribe: listener => { inspectors.add(listener); return () => { inspectors.delete(listener); }; },
      mail: id => state.own.manager.has(id) ? state.own.mail.thread(id).length : 0,
      dismiss: ids => dismissRuns(state, ids),
    };
  }

  /**
   * Resume by ID: an in-process run or chain continues here; a detached one continues in a new
   * runner (its old one is gone); a whole chain continues from its unfinished step.
   */
  async function resumeAny(state: Host, id: string, message?: string, signal?: AbortSignal): Promise<{ id: string; runner?: string }> {
    const own = state.own;
    const chain = own.chains.get(id);
    if (chain) { void chain.resume(); return { id }; }
    if (own.manager.has(id)) { await own.manager.resume(id, signal, message); return { id }; }
    const found = state.bg.find(id);
    if (!found) throw new Error("Unknown run or chain ID");
    if (found.runner.alive) throw new Error("Its detached runner is still running; stop it first, or wait");
    if (found.chain) {
      const job = detachedJob(state, { kind: "chain-resume", cwd: found.runner.job.cwd, chainFile: path.join(found.runner.dir, "chains", `${found.chain.id}.json`) });
      state.bg.launch(job);
      return { id: found.chain.id, runner: job.id };
    }
    const run = found.run!;
    const followUp = run.state === "completed" && Boolean(message) && Boolean(run.sessionPath) && !run.worktree?.merged;
    if (!run.resume?.eligible && !followUp) throw new Error("This run cannot resume: it needs an interrupted, stopped or transiently failed run with a saved transcript and resumes left (or a finished one and a message)");
    const job = detachedJob(state, { kind: "resume", cwd: found.runner.job.cwd, records: [run], ...(message ? { input: message } : {}) });
    state.bg.launch(job);
    return { id: run.id, runner: job.id };
  }

  /** A job for a detached runner, carrying what preparation needs from this session (model, scope, policy extensions). */
  function detachedJob(state: Host, fields: Partial<Job> & Pick<Job, "kind">, steps = 1): Job {
    const own = state.own, link = own.link, config = own.config;
    const gate = gatePath(pi);
    const hours = Math.min(24, Math.ceil((config.timeoutMs * steps + 15 * 60_000) / 3_600_000));
    return {
      version: 1, id: randomUUID(), project: state.project, cwd: state.ctx.cwd, owner: state.owner,
      createdAt: new Date().toISOString(), deadline: new Date(Date.now() + hours * 3_600_000).toISOString(),
      link: { ...(link.agentModel ? { model: link.agentModel } : {}), thinking: link.thinking, scoped: [...link.scoped],
        // Only automode's gate: with no one to ask, it denies what it would ask about. Relay carriers die with this session.
        extensions: gate ? [gate] : [], ...(link.search ? { search: link.search } : {}), skills: [...link.skills ?? []] },
      config, runtimeAgents: [...runtimeAgents.values()],
      ...fields,
    };
  }
  /** Starts the scheduler (a detached runner) when schedules are active and none is running. */
  function ensureScheduler(ctx: ExtensionContext): void {
    if (!installed || !listSchedules(agentDir).some(schedule => !schedule.paused) || schedulerRunning(agentDir)) return;
    const settings = SettingsManager.create(ctx.cwd, agentDir, { projectTrusted: ctx.isProjectTrusted() });
    const { config } = loadSubagentsConfig(() => (settings.getSettings() as unknown as Record<string, unknown>).minimalSubagents);
    const job: Job = {
      version: 1, id: randomUUID(), kind: "scheduler", project: "", cwd: os.homedir(), owner: ctx.sessionManager.getSessionId(),
      createdAt: new Date().toISOString(), deadline: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      link: { thinking: "off", scoped: [], extensions: [] }, config,
    };
    new Background({ agentDir, project: "", config: () => config, deliver: () => {}, changed: () => {} }).launch(job);
  }
  async function fleet(ctx: ExtensionContext): Promise<void> {
    if (!host || host.fleetOpen || host.inspecting) return;
    if (ctx.mode !== "tui" || (!host.own.manager.list().length && !host.bg.runs().length)) { ctx.ui.notify(fleetText(host), "info"); return; }
    const state = host;
    state.fleetOpen = true;
    try { await openFleet(ctx, fleetActions(state), state.widget.state!); }
    catch (error) { try { ctx.ui.notify(plain(errorText(error)), "error"); } catch { /* UI never determines execution success. */ } }
    finally { state.fleetOpen = false; }
  }
  function fleetText(state: Host): string {
    const runs = [...state.own.manager.list(), ...state.bg.runs()];
    if (!runs.length) return health[HEALTH] ? `Cleanup unknown; launches blocked. Evidence: ${JSON.stringify(health[HEALTH])}` : "No runs in this session.";
    return runs.map(run => `${run.id.slice(0, 8)} ${state.widget.state!.title(run)} · ${stateLabel(run)}${run.usage ? ` · ${formatUsage(run.usage, run.usagePartial)}` : ""}`).join("\n");
  }
  function bindKeys(ctx: ExtensionContext): void {
    if (!host || ctx.mode !== "tui") return;
    if (host.widget.navigation?.isActive?.() === false) host.widget.navigation = undefined;
    if (host.widget.navigation) return;
    const state = host;
    // Only this package's own editor (installed when no other extension owns one) hands Down to the roster.
    // No other extension is asked to lend its editor or chat workspace.
    if (plainEditor && ctx.ui.getEditorComponent?.() === plainFactory) {
      const editor = plainEditor;
      state.widget.navigation = {
        version: 1,
        isActive: () => ctx.ui.getEditorComponent?.() === plainFactory && plainEditor === editor,
        focusEditor(data?: string) {
          // Use the editor-owned TUI through the roster callback, not a raw global key listener.
          state.widget.instance?.focusMain(editor, data);
        },
        bindDown(handler) { editor.onDownBoundary = handler; return () => { if (editor.onDownBoundary === handler) editor.onDownBoundary = undefined; }; },
      };
    }
  }
  /** `toEditor`: Esc goes back to the main input (a /btw answer), not to the roster. */
  async function openThread(ctx: ExtensionContext, id: string, toEditor = false): Promise<void> {
    if (!host || host.inspecting || ctx.mode !== "tui") return;
    const state = host;
    state.inspecting = true;
    state.widget.state!.remember(state.own.manager.list());
    state.widget.state!.selected = id;
    try { await attach(ctx, id, actions(state), state.widget.state, close => { state.closeThread = close; }); }
    catch (error) { try { ctx.ui.notify(plain(errorText(error)), "error"); } catch { /* UI never determines execution success. */ } }
    finally {
      state.closeThread = undefined;
      if (host === state) {
        state.inspecting = false;
        const returnFocus = !toEditor && state.widget.navigation?.isActive?.() !== false;
        if (returnFocus) state.widget.state!.selected = id;
        draw();
        if (returnFocus) {
          if (state.widget.instance) state.widget.instance.focusRoster(id);
          else state.widget.navigation?.focusEditor();
        }
      }
    }
  }

  /**
   * /reload parks live work for the next runtime of this session to adopt. Anything else that ends
   * this session's runtime (quit, a session switch, /tree) interrupts it: runs end resumable.
   */
  async function shutdown(reason: string): Promise<void> {
    if (closing) return closing; // Serialize: concurrent shutdowns share one teardown.
    const previous = host;
    previous?.bg.close();
    try { unsubDashboard?.(); } catch { /* Runtime may already be disposed. */ }
    unsubDashboard = undefined; dashboardKey = "";
    if (previous) emit("pi:background-tasks", backgroundTaskSnapshot(previous.owner, []));
    host = undefined; // Hooks check host, so nothing reaches this runtime any more.
    clearTimeout(refresh); refresh = undefined;
    clearInterval(clock); clock = undefined; pulses.clear();
    try { previous?.closeThread?.(); previous?.ctx.ui.setWidget("pi-ano-subagents", undefined); } catch { /* UI may already be disposed. */ }
    inspectors.clear();
    if (!previous) return;
    previous.own.detach();
    if (reason === "reload" && previous.own.live && !previous.own.manager.closedForLaunch) {
      parked().set(previous.owner, previous.own);
      return;
    }
    closing = previous.own.shutdown(true).finally(() => { closing = undefined; });
    return closing;
  }
  pi.on("session_shutdown", event => { goals?.close(); hubOwner?.dispose(); hubOwner = undefined; releaseRosterKeys?.(); releaseRosterKeys = undefined; return shutdown(event?.reason ?? "quit"); });
  // /tree changes the agent branch without session_shutdown. End live authority;
  // cumulative admission records remain counted across all branches.
  pi.on("session_before_tree", async () => { await shutdown("tree"); });

  function compatHost(): CompatHost | undefined {
    const state = host;
    if (!state) return undefined;
    const own = state.own;
    return {
      sessionId: () => state.owner,
      cwd: () => state.ctx.cwd,
      // Side questions are the person's: no other extension hands them to an agent.
      runs: () => own.manager.list().filter(run => !run.side),
      chains: () => [...own.chains.values()].map(chain => chain.snapshot()),
      status: id => own.manager.status(resolveRun(own.manager.list().filter(run => !run.side), id).id),
      async spawn(task, quiet, cwd) {
        if (!state.ctx.isProjectTrusted()) throw new Error("Trust the agent project in Pi before delegating");
        const [id] = await own.start([task], cwd ?? state.ctx.cwd, undefined, { quiet });
        draw();
        return id!;
      },
      async workflow(name, input, cwd) {
        const base = await canonicalDirectory(path.resolve(state.ctx.cwd, cwd ?? "."));
        const workflow = (await loadWorkflows(agentDir, base, projectTrusted(agentDir, base))).workflows.get(name);
        if (!workflow) throw new Error(`Unknown workflow '${name}'`);
        const chain = own.chain(name, workflow.tasks, base, input, false, workflow.script ? { script: workflow.script } : {});
        await chain.started;
        return chain.snapshot();
      },
      steer: async (id, message, followUp) => { const run = resolveRun(own.manager.list(), id).id; await (followUp ? own.manager.followUp(run, message) : own.manager.steer(run, message)); },
      stop: async id => {
        if (own.chains.has(id)) return own.chains.get(id)!.stop();
        await own.manager.stop(resolveRun(own.manager.list(), id).id);
      },
      resume: (id, message) => own.manager.resume(resolveRun(own.manager.list(), id).id, undefined, message),
      manage(action, id) {
        if (action === "schedule.list") return manageSchedule(state, state.ctx, "list");
        const schedule = listSchedules(agentDir).find(item => item.project === state.project && (item.id === id || (id!.length >= 8 && item.id.startsWith(id!))));
        if (!schedule) throw new Error("Unknown schedule ID for this project");
        if (action === "schedule.show") return { schedule: scheduleView(schedule) };
        if (action === "schedule.history") return { id: schedule.id, history: schedule.history };
        if (action === "schedule.run") {
          if (!state.ctx.isProjectTrusted()) throw new Error("Trust the agent project in Pi before delegating");
          const fired = fire(agentDir, { ...schedule, nextAt: new Date().toISOString() });
          return { ok: true, runner: fired.lastRunner, note: fired.history.at(-1)?.note };
        }
        return manageSchedule(state, state.ctx, action === "schedule.pause" ? "pause" : action === "schedule.resume" ? "resume" : "remove", schedule.id);
      },
      settled: id => own.manager.settledRecord(id),
      read: file => import("node:fs/promises").then(fs => fs.readFile(file, "utf8")),
      parentUsage: () => undefined,
    };
  }

  /** Tasks with context "fork" take the conversation now; a detached runner gets it in its job. */
  function forkFor(tasks: readonly ({ context?: string } | Step)[]): Pick<Job, "fork"> {
    const flat = tasks.flatMap(task => "tasks" in task ? task.tasks : [task]) as { context?: string }[];
    if (!flat.some(task => task.context === "fork") || !host) return {};
    return { fork: host.own.link.fork!() };
  }

  /** Members, the price estimate (confirmed by the person when there is a UI) and the chain's steps. */
  async function council(state: Host, ctx: ExtensionContext, question: string, options: Pick<Fusion, "repair"> & { purpose?: Fusion["purpose"] } = {}): Promise<{ steps: Step[]; note: string }> {
    const config = state.own.config, link = state.own.link;
    const members = councilMembers(config.council.members, link.scoped);
    const synthesizer = config.council.synthesizer ?? link.agentModel;
    const fusion: Fusion | undefined = options.purpose ? { purpose: options.purpose, ...(options.repair ? { repair: true } : {}), search: Boolean(link.search),
      ...(config.council.evaluator ? { evaluator: config.council.evaluator } : {}), ...(config.council.merger ? { merger: config.council.merger } : {}) } : undefined;
    const find = (name: string) => { const at = name.indexOf("/"); return at > 0 ? ctx.modelRegistry.find(name.slice(0, at), name.slice(at + 1)) : undefined; };
    const value = estimate(question, members, name => { const cost = find(name)?.cost; return cost ? { input: cost.input, output: cost.output } : undefined; }, synthesizer, fusion);
    const note = describeEstimate(value);
    const what = fusion ? `Council (${fusion.purpose}${fusion.repair ? ", repair" : ""}) of ${members.length}` : `Council of ${members.length}`;
    const searchNote = fusion?.purpose === "research" && !fusion.search ? "\n\nNo web search: install @anorebel/pi-ano-search for research councils." : "";
    if (ctx.hasUI && !(await ctx.ui.confirm(`${what}: ${members.join(", ")}`, `${note}${searchNote}\n\nAsk them?`))) {
      throw new Error("The person declined the council");
    }
    const steps = councilSteps(question, members, synthesizer, fusion);
    // A member model that cannot think at the agent's level answers at its own nearest level.
    for (const task of steps.flatMap(step => step.tasks)) {
      const model = task.model ? find(task.model) : undefined;
      if (!model) continue;
      const levels = getSupportedThinkingLevels(model);
      if (!levels.includes(link.thinking)) task.thinking = levels.includes("off") ? "off" : levels[0];
    }
    return { steps, note };
  }

  async function startMission(state: Host, ctx: ExtensionContext, goal: string, detach: boolean) {
    const chainId = randomUUID();
    const title = goal.split("\n")[0]!.slice(0, 80);
    const plan = planStep(goal, await customAgentsNote(agentDir, ctx.cwd, runtimeAgents).catch(() => ""));
    const base = { title, goal, project: state.project, cwd: ctx.cwd, chainId };
    if (detach) {
      const mission = newMission({ ...base, chainFile: "" });
      const job = detachedJob(state, { kind: "chain", tasks: [plan], name: "mission", gate: MISSION_GATE, goal, chainId, mission: mission.id }, 2 * 12 * 2 + 1);
      saveMission(agentDir, { ...mission, runner: job.id, chainFile: path.join(state.bg.launch(job), "chains", `${chainId}.json`) });
      return { runner: job.id, runs: [{ task: title }], note: `Mission ${mission.id}: ${DETACHED_NOTE}` };
    }
    const mission = newMission({ ...base, chainFile: state.own.chainFile(chainId)! });
    saveMission(agentDir, mission);
    const chain = state.own.chain("mission", [plan], ctx.cwd, undefined, headless(ctx), { gate: MISSION_GATE, goal, mission: mission.id, id: chainId });
    await chain.started;
    return { chain: chain.snapshot(), mission: missionView(state, mission), note: "Receipt only. The mission wakes you when it finishes or stops; mission op resume continues it." };
  }
  function missionView(state: Host, mission: Mission) {
    const live = state.own.chains.get(mission.chainId)?.snapshot() ?? state.bg.find(mission.chainId)?.chain;
    return viewMission(mission, live);
  }
  async function manageMission(state: Host, op: ManageOp, id?: string) {
    const missions = listMissions(agentDir, state.project);
    if (op === "list") return { missions: missions.map(mission => missionView(state, mission)) };
    const mission = missions.find(item => item.id === id || (id!.length >= 8 && item.id.startsWith(id!)));
    if (!mission) throw new Error("Unknown mission ID for this project");
    const chain = state.own.chains.get(mission.chainId);
    const far = state.bg.find(mission.chainId);
    const running = chain?.record.state === "running" || (far?.runner.alive && far.chain?.state === "running");
    if (op === "pause") {
      if (!running) throw new Error("This mission is not running");
      if (chain) chain.pause(); else await state.bg.send(mission.chainId, { action: "pause" });
      return { ok: true as const, note: "The mission pauses after its current step; mission op resume continues it" };
    }
    if (op === "remove") {
      if (running) { if (chain) await chain.stop("Mission removed"); else await state.bg.send(mission.chainId, { action: "stop" }); }
      removeMission(agentDir, mission);
      return { ok: true as const, note: `Mission ${mission.id} removed` };
    }
    if (running) throw new Error("This mission is already running");
    if (mission.runner) {
      const job = detachedJob(state, { kind: "chain-resume", cwd: mission.cwd, chainFile: mission.chainFile }, 2 * 12 * 2 + 1);
      saveMission(agentDir, { ...mission, runner: job.id, chainFile: path.join(state.bg.launch(job), "chains", `${mission.chainId}.json`) });
      return { ok: true as const, note: `Mission continues in detached runner ${job.id}` };
    }
    const restored = chain ?? state.own.restoreChain(mission.chainFile);
    if (!restored) throw new Error("The mission's saved state could not be read");
    if (state.own.chainFile(mission.chainId) !== mission.chainFile) saveMission(agentDir, { ...mission, chainFile: state.own.chainFile(mission.chainId)! });
    void restored.resume();
    return { ok: true as const, note: `Mission continues from step ${restored.record.step || 1}; it wakes you when it finishes or stops` };
  }

  function scheduleView(schedule: Schedule) {
    const { id, label, every, paused, nextAt, lastAt, lastRunner } = schedule;
    return { id, label, every, paused, nextAt, ...(lastAt ? { lastAt } : {}), ...(lastRunner ? { lastRunner } : {}) };
  }
  async function createScheduled(state: Host, ctx: ExtensionContext, request: { every: string; tasks?: Task[]; name?: string; input?: string }) {
    nextFire(request.every, new Date()); // Validates before anything is saved.
    let fields: Partial<Job> & Pick<Job, "kind">, label: string, steps = 1;
    if (request.tasks) {
      if (request.tasks.some(task => task.context === "fork")) throw new Error("Scheduled runs start fresh: context \"fork\" is not available");
      fields = { kind: "run", tasks: request.tasks };
      label = `run: ${request.tasks.map(task => task.name ?? task.template ?? task.task.slice(0, 40)).join(", ")}`;
    } else {
      const workflow = (await loadWorkflows(agentDir, ctx.cwd, projectTrusted(agentDir, ctx.cwd))).workflows.get(request.name!);
      if (!workflow) throw new Error(`Unknown workflow '${request.name}'`);
      fields = { kind: "chain", tasks: workflow.tasks, name: workflow.name, ...(request.input ? { input: request.input } : {}), ...(workflow.gate ? { gate: workflow.gate } : {}),
        ...(workflow.script ? { script: workflow.script } : {}) };
      label = `workflow ${workflow.name}${request.input ? `: ${request.input.slice(0, 40)}` : ""}`;
      steps = workflow.script ? SCRIPT_STEPS : workflow.tasks.length;
    }
    const { version: _v, id: _i, createdAt: _c, deadline: _d, ...job } = detachedJob(state, fields, steps);
    const schedule = createSchedule(agentDir, { label, project: state.project, every: request.every, job });
    ensureScheduler(ctx);
    return { schedule: scheduleView(schedule), note: `Runs detached every ${request.every} (next ${schedule.nextAt}), with Pi open or not; results wake a session in this project.` };
  }
  function manageSchedule(state: Host, ctx: ExtensionContext, op: ManageOp, id?: string) {
    const schedules = listSchedules(agentDir).filter(schedule => schedule.project === state.project);
    if (op === "list") return { schedules: schedules.map(scheduleView) };
    const schedule = schedules.find(item => item.id === id || (id!.length >= 8 && item.id.startsWith(id!)));
    if (!schedule) throw new Error("Unknown schedule ID for this project");
    if (op === "remove") { removeSchedule(agentDir, schedule.id); return { ok: true as const, note: `Schedule ${schedule.id} removed; runs it started keep going` }; }
    const paused = op === "pause";
    saveSchedule(agentDir, { ...schedule, paused, ...(paused ? {} : { nextAt: nextFire(schedule.every, new Date()).toISOString() }) });
    if (!paused) ensureScheduler(ctx);
    return { ok: true as const, note: `Schedule ${schedule.id} ${paused ? "paused" : `resumed`}` };
  }

  /** Routes `@name message` prompts to a run of this session (see mentions.ts). */
  async function mention(state: Host, run: RunRecord, message: string): Promise<string> {
    const manager = state.own.manager, local = manager.has(run.id);
    const now = local ? manager.status(run.id) : state.bg.find(run.id)?.run ?? run;
    if (now.question) {
      if (local) await manager.reply(run.id, now.question.id, message); else await state.bg.send(run.id, { action: "reply", requestId: now.question.id, message });
      return "answered its question";
    }
    if (now.state === "running") {
      if (local) await manager.steer(run.id, message); else await state.bg.send(run.id, { action: "steer", message });
      return "steered";
    }
    if (isLive(now.state)) throw new Error(`it is ${stateLabel(now).toLowerCase()}; try again in a moment`);
    const resumed = await resumeAny(state, run.id, message);
    draw();
    return resumed.runner ? "continuing with your message in a detached runner" : now.state === "completed" ? "continuing with your message" : "resumed with your message";
  }
  let offerMentions: ((ctx: ExtensionContext) => void) | undefined;
  let btw: Btw | undefined;
  let goals: Goals | undefined;

  function install(): void {
  offerMentions = registerMentions(pi, () => {
    const state = host;
    return state && {
      enabled: () => state.own.config.mentions,
      runs: () => [...state.own.manager.list(), ...state.bg.runs()],
      name: run => state.widget.state!.name(run),
      send: (run, message) => mention(state, run, message),
    };
  });
  btw = registerBtw(pi, {
    async launch(ctx, task) {
      if (!ctx.isProjectTrusted()) throw new Error("Trust the agent project in Pi first");
      assertHealthy();
      const state = await current(ctx);
      const [id] = await state.own.start([task], ctx.cwd, undefined, { side: true });
      draw();
      return id!;
    },
    run: id => host?.own.manager.has(id) ? host.own.manager.status(id) : undefined,
    async send(ctx, run, message) { const state = await current(ctx); return mention(state, run, message); },
    stop: async id => { await host?.own.manager.stop(id); },
    open: (ctx, id) => { if (ctx.mode === "tui") void openThread(ctx, id, true); },
    viewing: id => Boolean(host?.inspecting && host.widget.state?.open === id),
    config: () => { try { return loadSubagentsConfig(() => undefined).config.btw; } catch { return host?.own.config.btw ?? {}; } },
    thinking: () => pi.getThinkingLevel(),
    redraw: () => draw(),
  });
  goals = registerGoals(pi, {
    agentDir, healthy: assertHealthy, agents: cwd => customAgentsNote(agentDir, cwd, runtimeAgents), owner: () => host?.own, thinking: () => pi.getThinkingLevel(),
    host: async ctx => { const state = await current(ctx); return { own: state.own, project: state.project }; },
    config: () => { try { return loadSubagentsConfig(() => undefined).config.goal; } catch { return host?.own.config.goal ?? {}; } },
  });
  setSubagentCheck((input, cwd) => quietCall(input, {
    // Ungated children (automode is not a file they can load) are never waved through.
    gated: () => gatePath(pi) !== undefined,
    run: id => { try { return resolveRun(host?.own.manager.list().filter(run => !run.side) ?? [], id); } catch { return host?.bg.find(id)?.run; } },
    council: (question, options) => {
      const { council } = host?.own.config ?? loadSubagentsConfig(() => undefined).config;
      const scoped = session?.scopedModels.map(({ model }) => `${model.provider}/${model.id}`) ?? [];
      return councilSteps(question, councilMembers(council.members, scoped), undefined,
        options.purpose && { purpose: options.purpose, search: Boolean(searchPath(pi)), ...(options.repair ? { repair: true } : {}) }).flatMap(step => step.tasks);
    },
    profiles: profilesIn(agentDir, cwd, runtimeAgents, () => host?.own.config.agents ?? loadSubagentsConfig(() => undefined).config.agents),
  }));
  const announce = registerRpc(pi, compatHost);
  ready = () => announce();
  registerDelegation(pi, compatHost);
  registerRuntimeAgents(pi, runtimeAgents);

  pi.registerTool({
    name: "subagent", label: "Sub-agent", description: DESCRIPTION, parameters: Parameters,
    outputSchema: OutputSchema, executionMode: "sequential", exposure: "direct",
    // Self-framed so each sub-agent card carries its own tint (pending while live, success/error once settled).
    // Hosts that predate outputPad get plain lines inside their own shell instead.
    renderShell: "self",
    // Weak models' malformed arguments are repaired before validation (hosts without this hook repair in execute).
    prepareArguments: input => prepare(input) as never,
    renderCall(input, theme, renderContext) {
      const request = input as { action?: string; tasks?: unknown[]; name?: string };
      const text = new Text(theme.fg("accent", `Sub-agents · ${plain(request.action ?? "action")}${request.name ? ` ${plain(request.name, 64)}` : ""}${request.tasks ? ` (${request.tasks.length})` : ""}`), 0, 0);
      const frame = selfFrame(theme, renderContext);
      if (!frame) return text;
      const state = renderContext!.state as CardState;
      // The cards name each run, so the call line steps aside once they show.
      return { invalidate() { text.invalidate(); }, render: width => state.cards ? [] : frameLines(text.render(Math.max(1, width - 2 * frame.pad)), width, frame.pad, frame.paint, 1, state.result ? 0 : 1) };
    },
    renderResult(result, { expanded, isPartial }, theme, renderContext) {
      const frame = selfFrame(theme, renderContext);
      if (frame) (renderContext!.state as CardState).result = true;
      const box = (component: Text): Component => frame
        ? { invalidate() { component.invalidate(); }, render: width => frameLines(component.render(Math.max(1, width - 2 * frame.pad)), width, frame.pad, frame.paint, 0, 1) }
        : component;
      const named = (run: RunRecord) => host?.widget.state?.name(run) ?? run.agent;
      // Keeps this row redrawn by the clock while `live()` holds; hosts without invalidate redraw on their own events.
      const pulse = (component: Component, live: () => boolean): Component => {
        const key = renderContext?.toolCallId, invalidate = renderContext?.invalidate;
        if (!key || typeof invalidate !== "function") return component;
        if (live()) { pulses.set(key, invalidate); tick(); } else pulses.delete(key);
        return { invalidate() { component.invalidate(); }, render: width => { const lines = component.render(width); if (!live()) pulses.delete(key); return lines; } };
      };
      const waiting = isPartial ? (result.details as { waiting?: string[]; since?: number; hint?: string } | undefined) : undefined;
      if (isPartial && frame && waiting?.waiting?.length) {
        (renderContext!.state as CardState).cards = true;
        const cards = runCards(waiting.waiting, lookupAny, named, theme, frame, claimCards(renderContext?.toolCallId, waiting.waiting));
        return pulse(waiting.hint ? withHint(cards, waiting.hint, waiting.since ?? Date.now(), theme, frame.pad) : cards, () => true);
      }
      if (isPartial) return box(new Text(theme.fg("dim", "Sub-agent action in progress…"), 0, 0));
      if (renderContext) pulses.delete(renderContext.toolCallId);
      const failedRuns = (result.details as { runs?: { id?: string }[] } | undefined)?.runs;
      if (renderContext?.isError && !(frame && failedRuns?.some(run => typeof run.id === "string"))) return box(new Text(theme.fg("error", plain(result.content.filter(block => block.type === "text").map(block => block.text).join(" "), 600)), 0, 0));
      if (expanded) return box(new Text(plain(JSON.stringify(result.details), 8192), 0, 0));
      const data = result.details as { runs?: { id: string }[]; id?: string; templates?: { name: string }[]; chain?: ChainRecord; op?: string; message?: string } | undefined;
      if (data?.chain) {
        // Read at render time, so a running council's stage line moves while the row is redrawn.
        const id = data.chain.id, saved = data.chain;
        const now = (): ChainRecord => host?.own.chains.get(id)?.snapshot() ?? (host?.bg.has(id) ? host.bg.find(id)?.chain : undefined) ?? saved;
        const line = (chain: ChainRecord) => `${chain.mission ? "Mission" : chain.name === "council" ? "Council" : "Chain"} ${plain(chain.name)} · ${chain.stage ? plain(chain.stage, 120) : `step ${chain.step}/${chain.steps}`} · ${chain.state}${chain.state !== "running" && chain.error ? ` · ${plain(chain.error, 200)}` : ""}`;
        const text = new Text("", 0, 0);
        const live: Component = { invalidate() { text.invalidate(); }, render: width => { text.setText(theme.fg(now().state === "failed" ? "error" : "accent", line(now()))); return text.render(width); } };
        return pulse(frame ? { invalidate() { live.invalidate(); }, render: width => frameLines(live.render(Math.max(1, width - 2 * frame.pad)), width, frame.pad, frame.paint, 0, 1) } : live, () => now().state === "running");
      }
      const extra = result.details as { runner?: string; missions?: unknown[]; schedules?: unknown[]; schedule?: { label: string; every: string }; note?: string } | undefined;
      if (extra?.runner) {
        const line = box(new Text(theme.fg("accent", `Sub-agents · detached runner ${extra.runner.slice(0, 8)}`), 0, 0));
        if (!frame || !host) return line;
        (renderContext!.state as CardState).cards = true;
        const runnerId = extra.runner, bg = host.bg;
        const cards = runnerCards(() => bg.runsOf(runnerId), named, theme, frame, line, claimCards(renderContext?.toolCallId, []));
        return pulse(cards, () => cards.live());
      }
      if (extra?.missions) return box(new Text(theme.fg("accent", `Missions: ${extra.missions.length}`), 0, 0));
      if (extra?.schedules) return box(new Text(theme.fg("accent", `Schedules: ${extra.schedules.length}`), 0, 0));
      if (extra?.schedule) return box(new Text(theme.fg("accent", `Scheduled ${plain(extra.schedule.label, 80)} · every ${plain(extra.schedule.every)}`), 0, 0));
      if (extra?.note && !(frame && data?.runs?.length)) return box(new Text(theme.fg("accent", plain(extra.note, 300)), 0, 0));
      if (data?.op) return box(new Text(theme.fg("accent", plain(data.message ?? data.op, 600)), 0, 0));
      const refs = data?.templates ? [] : data?.runs ?? (data?.id ? [{ id: data.id }] : []);
      const lookup = lookupAny;
      if (frame && refs.length) {
        (renderContext!.state as CardState).cards = true;
        const ids = refs.map(ref => ref.id);
        const runs = runCards(ids, lookup, named, theme, frame, claimCards(renderContext?.toolCallId, ids));
        const verified = (result.details as { verified?: Verified } | undefined)?.verified;
        const hint = verified ? verifiedText(verified) : extra?.note ? plain(extra.note, 300) : undefined;
        const cards = hint ? withHint(runs, hint, 0, theme, frame.pad, 0) : runs;
        // In-session runs tick with the owner's clock; detached ones need this row redrawn.
        return pulse(cards, () => ids.some(id => !host?.own.manager.has(id) && isLive(lookup(id)?.state ?? "completed")));
      }
      const labels = refs.map(ref => {
        const record = lookup(ref.id);
        return record ? `${host!.widget.state!.title(record)} · ${stateLabel(record)}` : "Sub-agent · saved evidence (open expanded details for exact IDs)";
      });
      return box(new Text(theme.fg("accent", labels.join("\n") || (data?.templates ? `Templates: ${data.templates.map(template => plain(template.name)).join(" · ") || "none saved"}` : "Sub-agent action acknowledged")), 0, 0));
    },
    async execute(_id, input, signal, onUpdate, ctx) {
      const repairs = takeRepairs(input);
      const request = parseRequest(repairs.value);
      const state = await current(ctx);
      const own = state.own;
      const manager = own.manager;
      const bg = state.bg;
      // The person's side questions (/btw) are not the agent's to see or touch.
      const agentRuns = () => manager.list().filter(run => !run.side);
      /** In-process IDs (and prefixes) first, then detached runs and chains of this project. */
      const local = (id: string): string | undefined => {
        if (own.chains.has(id)) return id;
        try { return resolveRun(agentRuns(), id).id; } catch { return undefined; }
      };
      const resolve = (id: string) => local(id) ?? (bg.has(id) ? id : resolveRun(agentRuns(), id).id);
      const remote = (id: string) => !local(id) && bg.has(id);
      let result: unknown;
      let details: unknown;
      /** Runs that ended without completing: the result is an error that says why and how to continue. */
      const failed: RunRecord[] = [];
      const failedAmong = (runs: RunRecord[]) => { failed.push(...runs.filter(unfinished)); };
      const trusted = () => { if (!ctx.isProjectTrusted()) throw new Error("Trust the agent project in Pi before delegating"); assertHealthy(); };
      // Headless Pi exits when the prompt resolves, so launches there return results, not receipts.
      const settle = async (ids: string[]) => {
        const waited = await own.wait(ids, 6 * 3600_000, signal);
        return waitResult(waited);
      };
      const waitResult = (waited: Awaited<ReturnType<Owner["wait"]>>) => ({
        runs: waited.runs.map(presentFinished),
        ...(waited.chains.length ? { chains: waited.chains } : {}),
        ...(waited.timedOut ? { timedOut: true as const } : {}),
        ...(waited.question ? { note: "A run is waiting for your reply: status it by ID, reply, then wait again." } : {}),
      });
      switch (request.action) {
        case "list": {
          const cwd = await canonicalDirectory(path.resolve(ctx.cwd, request.cwd ?? "."));
          const trustedProject = projectTrusted(agentDir, cwd);
          const [{ templates, skipped, folders }, workflows] = await Promise.all([
            loadTemplates(agentDir, cwd, trustedProject, { builtin: true, runtime: runtimeAgents }),
            loadWorkflows(agentDir, cwd, trustedProject),
          ]);
          result = {
            templates: [...templates.values()].map(({ name, description, mode, model, thinking, source }) => ({
              name, description, mode, source, ...(model ? { model } : {}), ...(thinking ? { thinking } : {}),
            })),
            workflows: [...workflows.workflows.values()].map(({ name, description, tasks, source }) => ({ name, description, steps: new Set(tasks.map((task, index) => task.step ?? index + 1)).size, source })),
            folders: { ...folders, workflows: workflowFolders(agentDir, cwd, trustedProject).global },
            starter: STARTER, ...(skipped.length || workflows.skipped.length ? { skipped: [...skipped, ...workflows.skipped] } : {}),
          };
          break;
        }
        case "status": {
          if (request.id && own.chains.has(request.id)) { result = { chain: own.chains.get(request.id)!.snapshot() }; break; }
          if (request.id && remote(request.id)) {
            const found = bg.find(request.id)!;
            const verified = found.run && request.verify ? { verified: await verifyAttestation(found.run.attestation ?? {}) } : {};
            details = found.run ? { ...found.run, ...verified } : found.chain;
            result = found.run ? { ...presentRun(found.run), ...verified } : { chain: found.chain! };
            if (found.run) failedAmong([found.run]);
            break;
          }
          if (request.id) {
            const record = manager.status(resolve(request.id));
            const board = own.mail.boardOf(record);
            // Hashes the report and transcript again; a run without attest: true reports its attestation missing.
            const verified = request.verify ? { verified: await verifyAttestation(record.attestation ?? {}) } : {};
            details = { ...record, ...verified }; result = { ...presentRun(record), ...(Object.keys(board).length ? { board } : {}), ...verified };
            failedAmong([record]);
          } else {
            const all = [...agentRuns(), ...bg.runs()];
            const recent = all.filter(run => !isLive(run.state)).sort((a, b) => Date.parse(b.endedAt ?? b.startedAt) - Date.parse(a.endedAt ?? a.startedAt)).slice(0, 6);
            const chains = [...[...own.chains.values()].map(chain => chain.snapshot()), ...bg.chains()].filter(chain => chain.state === "running").slice(0, 8);
            const totals = usageTotals(all);
            result = { runs: [...all.filter(run => isLive(run.state)), ...recent].map(presentSummary),
              ...(chains.length ? { chains } : {}),
              totals: { runs: all.length, measuredRuns: totals.measuredRuns, ...(totals.partialRuns ? { partialRuns: totals.partialRuns } : {}), ...(totals.usage ? { usage: totals.usage } : {}) },
              ...(health[HEALTH] ? { blocked: health[HEALTH] } : {}),
            };
          }
          break;
        }
        case "wait": {
          const ids = request.ids?.map(resolve) ?? [...liveIds(own), ...bg.runs().filter(run => isLive(run.state)).map(run => run.id),
            ...bg.chains().filter(chain => chain.state === "running").map(chain => chain.id)];
          const near = ids.filter(id => !remote(id)), far = ids.filter(id => remote(id));
          const timeout = request.timeoutMs ?? 600_000;
          if (!ids.length) { result = { runs: [], note: "Nothing is running." }; break; }
          // The person can stop waiting (TUI): runs go on and wake the agent when done. Nothing is stopped.
          const early = new AbortController(), key = own.config.backgroundKey;
          const release = ctx.mode === "tui" && !headless(ctx)
            ? holdKey(ctx.ui, key, () => !state.inspecting && !state.fleetOpen && state.widget.instance?.editorFocused() !== false, () => early.abort())
            : undefined;
          const runIds = ids.filter(id => !own.chains.has(id) && !bg.find(id)?.chain);
          try { onUpdate?.({ content: [{ type: "text", text: "Waiting for sub-agents…" }], details: { waiting: runIds, since: Date.now(), ...(release ? { hint: `(${key} to stop waiting)` } : {}) } as never }); }
          catch { /* Progress display never decides the wait. */ }
          // Steering is delivered once this tool returns, so a waiting message ends the wait.
          let spoken = false;
          const listen = setInterval(() => { if (messages.waiting()) { spoken = true; early.abort(); } }, 250);
          const until = signal ? AbortSignal.any([signal, early.signal]) : early.signal;
          try {
            const [a, b] = await Promise.all([near.length ? own.wait(near, timeout, until) : undefined, far.length ? bg.wait(far, timeout, until) : undefined]);
            result = waitResult({ runs: [...a?.runs ?? [], ...b?.runs ?? []], chains: [...a?.chains ?? [], ...b?.chains ?? []],
              timedOut: Boolean(a?.timedOut || b?.timedOut), question: Boolean(a?.question || b?.question) });
            failedAmong([...a?.runs ?? [], ...b?.runs ?? []]);
          } catch (error) {
            if (!early.signal.aborted || signal?.aborted) throw error;
            const runs = ids.flatMap(id => { const run = lookupAny(id); return run ? [run] : []; });
            const chains = ids.flatMap(id => { const chain = own.chains.get(id)?.snapshot() ?? bg.find(id)?.chain; return chain ? [chain] : []; });
            result = { runs: runs.map(presentFinished), ...(chains.length ? { chains } : {}),
              note: spoken ? "The person sent a message, so the wait ended: answer it first. Nothing was stopped: these runs keep working and wake you when they finish."
                : `The person stopped the wait (${key}). Nothing was stopped: these runs keep working and wake you when they finish. Do not wait on them again unless asked.` };
            failedAmong(runs);
          } finally { clearInterval(listen); release?.(); }
          break;
        }
        case "steer":
        case "followUp": {
          const id = resolve(request.id);
          if (remote(id)) await bg.send(id, { action: request.action, message: request.message });
          else if (request.action === "steer") await manager.steer(id, request.message);
          else await manager.followUp(id, request.message);
          result = { ok: true };
          break;
        }
        case "stop": {
          const id = resolve(request.id);
          if (own.chains.has(id)) { await own.chains.get(id)!.stop(); result = { chain: own.chains.get(id)!.snapshot() }; break; }
          if (remote(id)) { await bg.send(id, { action: "stop" }); result = { ok: true, note: "Stop sent to the detached runner" }; break; }
          await manager.stop(id);
          details = manager.status(id); result = presentRun(manager.status(id));
          break;
        }
        case "resume": {
          const id = resolve(request.id);
          let resumed: Awaited<ReturnType<typeof resumeAny>>;
          try { resumed = await resumeAny(state, id, request.message, signal); }
          catch (error) {
            const record = lookupAny(id);
            throw record && unfinished(record) ? new Error(`${errorText(error)}\n${failureFor(record)}`) : error;
          }
          if (resumed.runner) { result = { ok: true, note: `Continuing in detached runner ${resumed.runner}; results wake you here` }; break; }
          if (own.chains.has(id)) { result = { chain: own.chains.get(id)!.snapshot(), note: "Receipt only. The chain wakes you once when it settles." }; break; }
          if (headless(ctx)) { result = await settle([id]); failedAmong([manager.status(id)]); break; }
          details = manager.status(id); result = presentRun(manager.status(id));
          break;
        }
        case "reply": {
          const id = resolve(request.id);
          if (remote(id)) await bg.send(id, { action: "reply", requestId: request.requestId, message: request.message });
          else await manager.reply(id, request.requestId, request.message);
          result = { ok: true };
          break;
        }
        case "merge": {
          const id = resolve(request.id);
          const far = remote(id);
          const record = far ? bg.find(id)!.run! : manager.status(id);
          if (!record) throw new Error("Only a run can be merged");
          if (!record.worktree) throw new Error("This run has no worktree");
          if (isLive(record.state)) throw new Error("Wait for the run to settle before merging its worktree");
          if (record.worktree.merged) throw new Error(`This worktree was already ${record.worktree.merged}`);
          const merged = await mergeWorktree(record.worktree, request.op, `${record.agent}: ${record.task.slice(0, 60)}`);
          if (request.op !== "diff") {
            if (far) bg.markMerged(record.id, request.op === "apply" ? "applied" : "discarded");
            else await manager.markWorktree(record.id, request.op === "apply" ? "applied" : "discarded");
            await removeWorktree(record.worktree).catch(() => {});
          }
          result = { id: record.id, op: request.op, branch: record.worktree.branch, ...merged };
          break;
        }
        case "run": {
          trusted();
          signal?.throwIfAborted();
          if (request.detach) {
            const job = detachedJob(state, { kind: "run", tasks: request.tasks, ...forkFor(request.tasks) });
            bg.launch(job);
            result = { runner: job.id, runs: request.tasks.map(task => ({ task: task.task.slice(0, 80) })), note: DETACHED_NOTE };
            break;
          }
          const ids = await own.start(request.tasks, ctx.cwd, signal, { quiet: headless(ctx) });
          if (host !== state) throw new Error("Agent runtime ended during launch");
          result = headless(ctx) ? await settle(ids) : presentLaunch(ids.map(id => manager.status(id)));
          if (headless(ctx)) failedAmong(ids.map(id => manager.status(id)));
          break;
        }
        case "chain":
        case "workflow": {
          trusted();
          let tasks = request.action === "chain" ? request.tasks : undefined, name = "chain", base = ctx.cwd, input: string | undefined, gate: Gate | undefined, script: string | undefined;
          if (request.action === "workflow") {
            base = await canonicalDirectory(path.resolve(ctx.cwd, request.cwd ?? "."));
            const loaded = await loadWorkflows(agentDir, base, projectTrusted(agentDir, base));
            const workflow = loaded.workflows.get(request.name);
            if (!workflow) throw new Error(`Unknown workflow '${request.name}'; list shows saved workflows${loaded.skipped.length ? ` (skipped: ${loaded.skipped.map(item => item.source).join(", ")})` : ""}`);
            tasks = workflow.tasks; name = workflow.name; input = request.input; gate = workflow.gate; script = workflow.script;
          }
          if (request.detach) {
            const job = detachedJob(state, { kind: "chain", cwd: base, tasks: tasks!, name, ...(input ? { input } : {}), ...(gate ? { gate } : {}), ...(script ? { script } : {}), ...forkFor(tasks!) },
              script ? SCRIPT_STEPS : tasks!.length + (gate ? 2 * gate.loops + 1 : 0));
            bg.launch(job);
            result = { runner: job.id, runs: script ? [{ task: `script ${name}` }] : tasks!.map(task => ({ task: task.task.slice(0, 80) })), note: DETACHED_NOTE };
            break;
          }
          const chain = own.chain(name, tasks!, base, input, headless(ctx), { ...(gate ? { gate } : {}), ...(script ? { script } : {}) });
          await chain.started;
          result = headless(ctx)
            ? { chain: await chain.done }
            : { chain: chain.snapshot(), note: "Receipt only. The chain wakes you once when it settles." };
          break;
        }
        case "council": {
          trusted();
          const { steps, note } = await council(state, ctx, request.input, request);
          if (request.detach) {
            const job = detachedJob(state, { kind: "chain", tasks: steps, name: "council" }, steps.length + (request.repair ? 1 : 0));
            bg.launch(job);
            result = { runner: job.id, runs: steps[0]!.tasks.map(task => ({ task: task.name ?? task.task.slice(0, 80) })), note: `${DETACHED_NOTE} Estimate: ${note}` };
            break;
          }
          const chain = own.chain("council", steps, ctx.cwd, undefined, headless(ctx));
          await chain.started;
          result = headless(ctx) ? { chain: await chain.done, estimate: note } : { chain: chain.snapshot(), estimate: note, note: "Receipt only. The council wakes you once the synthesis is done." };
          break;
        }
        case "mission": {
          if ("op" in request) { result = await manageMission(state, request.op, request.id); break; }
          trusted();
          result = await startMission(state, ctx, request.input, Boolean(request.detach));
          break;
        }
        case "schedule": {
          if ("op" in request) { result = manageSchedule(state, ctx, request.op, request.id); break; }
          trusted();
          result = await createScheduled(state, ctx, request);
          break;
        }
      }
      draw();
      const notes = [
        ...failed.map(failureFor),
        ...(repairs.notes.length ? [`Note: the arguments were malformed and repaired (${repairs.notes.join("; ")}). Send them as one JSON object matching the schema.`] : []),
      ];
      return { content: [{ type: "text", text: [resultPreview(result), ...notes].join("\n\n") }], details: details ?? result, structuredContent: result as JsonValue,
        ...(failed.length ? { isError: true } : {}) };
    },
  });

  pi.registerCommand("council", {
    description: "Ask several models the same question, then get one synthesis: /council [--reason|--investigate|--research|--validate] [--repair] <question>. A purpose scores the answers blind and merges them; --repair retries the weakest once (members: council.members in pi-ano/subagents.json, else your scoped models)",
    async handler(args, ctx) {
      try {
        const { question, ...options } = parseCouncilArgs(args);
        if (!ctx.isProjectTrusted()) throw new Error("Trust the agent project in Pi before delegating");
        assertHealthy();
        const state = await current(ctx);
        const { steps, note } = await council(state, ctx, question, options);
        const chain = state.own.chain("council", steps, ctx.cwd);
        await chain.started;
        ctx.ui.notify(`Council started (${note}). The synthesis wakes the agent; /subagents shows it`, "info");
        draw();
      } catch (error) { ctx.ui.notify(plain(errorText(error)), "error"); }
    },
  });

  pi.registerShortcut?.(FLEET_SHORTCUT, {
    description: "Sub-agents fleet",
    handler: async ctx => { try { await current(ctx); await fleet(ctx); } catch (error) { ctx.ui.notify(plain(errorText(error)), "error"); } },
  });

  pi.registerCommand("subagents", {
    description: "Sub-agents fleet and control: /subagents [id | doctor | cost | cleanup | clear | missions | schedules | resume|stop <id> | steer|followUp|reply <id> <text> | merge <id> diff|apply|discard | mission|schedule pause|resume|remove <id>]",
    async handler(args, ctx) {
      try {
        const request = parseCommand(args);
        if (request.action === "doctor") {
          let config: ReturnType<typeof loadSubagentsConfig>["config"] | Error, legacy = false;
          try {
            const settings = SettingsManager.create(ctx.cwd, agentDir, { projectTrusted: ctx.isProjectTrusted() });
            ({ config, legacy } = loadSubagentsConfig(() => (settings.getSettings() as unknown as Record<string, unknown>).minimalSubagents));
          } catch (error) { config = error instanceof Error ? error : new Error(String(error)); }
          const owner = ctx.sessionManager.getSessionId();
          const lines = await doctor({
            agentDir, cwd: ctx.cwd, mode: ctx.mode, config, legacy,
            artifacts: path.join(agentDir, "pi-ano", "subagents"),
            runs: host?.own.manager.list() ?? [], relay: childExtensions(pi, owner), blocked: health[HEALTH],
            ceiling: capabilityCeiling(owner), parked: [...parked().keys()].filter(key => key !== owner).length,
            templates: { builtin: true, runtime: runtimeAgents },
            runners: listRunners(agentDir), runnerEntry: existsSync(RUNNER_ENTRY) ? RUNNER_ENTRY : undefined,
            schedules: listSchedules(agentDir), gate: gatePath(pi), search: searchPath(pi),
            skills: skillPaths(pi), lens: lens.size > 0 || (() => { try { return pi.getAllTools().some(tool => tool.name === "lens_diagnostics"); } catch { return false; } })(),
          });
          ctx.ui.notify(["Sub-agents doctor", ...lines].join("\n"), lines.some(line => line.startsWith("fail")) ? "error" : lines.some(line => line.startsWith("warn")) ? "warning" : "info");
          return;
        }
        if (request.action === "cleanup") {
          let stopped = 0;
          for (const runner of listRunners(agentDir)) {
            const pid = runner.status?.pid;
            const stale = runner.status?.state === "running" && !runner.alive && Date.now() - Date.parse(runner.status.heartbeatAt) > STALE_MS;
            const overdue = runner.alive && Date.now() > Date.parse(runner.job.deadline) + 10 * 60_000;
            if (pid && (stale || overdue) && await terminate(runner)) stopped++;
          }
          ctx.ui.notify(`Sub-agents cleanup: ${stopped} stuck runner(s) stopped, ${prune(agentDir)} old runner folder(s) removed`, "info");
          return;
        }
        const state = await current(ctx);
        const manager = state.own.manager;
        if (request.action === "list") { draw(); await fleet(ctx); return; }
        if (request.action === "clear") {
          const settled = [...manager.list(), ...state.bg.runs()].filter(run => !isLive(run.state)).map(run => run.id);
          const cleared = dismissRuns(state, settled);
          ctx.ui.notify(cleared ? `Cleared ${cleared} finished run${cleared === 1 ? "" : "s"}; their reports stay on disk.` : "Nothing finished to clear.", "info");
          return;
        }
        if (request.action === "missions" || request.action === "mission") {
          const result = await manageMission(state, request.action === "missions" ? "list" : request.op, request.action === "mission" ? request.id : undefined);
          ctx.ui.notify("missions" in result && result.missions ? (result.missions.length ? result.missions.map(view => `${view.id.slice(0, 8)} ${view.title} · ${view.state} · step ${view.step}/${view.steps}${view.verdict ? ` · review ${view.verdict}` : ""}${view.runner ? " · detached" : ""}`).join("\n") : "No missions in this project.") : (result as { note: string }).note, "info");
          return;
        }
        if (request.action === "schedules" || request.action === "schedule") {
          const result = manageSchedule(state, ctx, request.action === "schedules" ? "list" : request.op, request.action === "schedule" ? request.id : undefined);
          ctx.ui.notify("schedules" in result && result.schedules ? (result.schedules.length ? result.schedules.map(view => `${view.id.slice(0, 8)} ${view.label} · every ${view.every} · ${view.paused ? "paused" : `next ${view.nextAt}`}`).join("\n") : "No schedules in this project.") : (result as { note: string }).note, "info");
          return;
        }
        if (request.action === "cost") {
          // The person's own side questions count here, though other extensions never see them.
          const data = costData({ ...compatHost()!, runs: () => state.own.manager.list() });
          ctx.ui.notify([`Sub-agent cost: ${formatUsage({ ...data.childTotal })} across ${data.children.length} run(s)`,
            ...data.children.map(child => `  ${child.runId.slice(0, 8)} ${child.agent}: ${formatUsage({ ...child.usage })}`)].join("\n"), "info");
          return;
        }
        const chainId = state.own.chains.has(request.id) ? request.id : undefined;
        if (chainId && (request.action === "resume" || request.action === "stop")) {
          if (request.action === "resume") await resumeAny(state, chainId); else await state.own.chains.get(chainId)!.stop();
          draw();
          return;
        }
        const far = !manager.list().some(run => run.id.startsWith(request.id)) ? state.bg.find(request.id) : undefined;
        if (far) {
          const id = far.run?.id ?? far.chain!.id;
          if (request.action === "resume") ctx.ui.notify(`Continuing in detached runner ${(await resumeAny(state, id)).runner ?? ""}`, "info");
          else if (request.action === "stop") await state.bg.send(id, { action: "stop" });
          else if (request.action === "steer" || request.action === "followUp") await state.bg.send(id, { action: request.action, message: request.message });
          else if (request.action === "reply") {
            if (!far.run?.question) throw new Error("No matching pending question belongs to this run");
            await state.bg.send(id, { action: "reply", requestId: far.run.question.id, message: request.message });
          } else if (request.action === "attach") await openThread(ctx, id);
          else throw new Error("Merge a detached run with the subagent tool's merge action");
          draw();
          return;
        }
        const id = resolveRun(manager.list(), request.id).id;
        if (request.action === "resume") await manager.resume(id);
        else if (request.action === "stop") await manager.stop(id);
        else if (request.action === "steer") await manager.steer(id, request.message);
        else if (request.action === "followUp") await manager.followUp(id, request.message);
        else if (request.action === "reply") {
          const question = manager.status(id).question;
          if (!question) throw new Error("No matching pending question belongs to this run");
          await manager.reply(id, question.id, request.message);
        } else if (request.action === "merge") {
          const record = manager.status(id);
          if (!record.worktree || isLive(record.state) || record.worktree.merged) throw new Error("Only a settled run with an unmerged worktree can be merged");
          const merged = await mergeWorktree(record.worktree, request.op, `${record.agent}: ${record.task.slice(0, 60)}`);
          if (request.op !== "diff") {
            await manager.markWorktree(id, request.op === "apply" ? "applied" : "discarded");
            await removeWorktree(record.worktree).catch(() => {});
          }
          ctx.ui.notify(plain([merged.message, merged.stat].filter(Boolean).join("\n"), 8000), "info");
        } else await openThread(ctx, id);
        draw();
      } catch (error) { ctx.ui.notify(plain(errorText(error)), "error"); }
    },
  });
  }
}
