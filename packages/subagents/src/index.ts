// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import path from "node:path";
import { createHash } from "node:crypto";
import type { JsonValue } from "@earendil-works/pi-ai";
import {
  getAgentDir, SettingsManager, VERSION,
  type ExtensionAPI, type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { loadTemplates, projectTrusted, STARTER } from "./templates.ts";
import { FileArtifacts } from "./artifacts.ts";
import { loadSubagentsConfig } from "./config.ts";
import { attach, parseCommand, resolveRun, type InspectActions } from "./inspect.ts";
import {
  DESCRIPTION, OutputSchema, Parameters, parseRequest, presentFinished, presentLaunch, presentRun, presentSummary, presentWake, resultPreview,
} from "./tool.ts";
import { errorText, isLive, type Profile, type RunRecord } from "./types.ts";
import { BoundaryEditor } from "./navigation.ts";
import { batchSummary, HumanState, stateLabel } from "./presentation.ts";
import { plain, syncWidget, type WidgetSlot } from "./ui.ts";
import { canonicalDirectory } from "./workspace.ts";
import { backgroundTaskSnapshot } from "./dashboard.ts";
import { liveIds, Owner, parked, PROTOCOL, type Link, type Wake } from "./owner.ts";
import { loadWorkflows, workflowFolders, type ChainRecord } from "./workflows.ts";
import { mergeWorktree, removeWorktree } from "./worktree.ts";
import { openFleet, type FleetActions } from "./fleet.ts";
import { doctor } from "./doctor.ts";
import { capabilityCeiling, costData, EVENTS, legacyState, registerDelegation, registerRpc, registerRuntimeAgents, type CompatHost } from "./compat.ts";
import { frame } from "./mail.ts";
import { formatUsage, measuredUsage, usageTotals } from "./usage.ts";

/** The bundled skill folder (skills/subagents), offered through resources_discover. */
export const SKILLS = path.dirname(path.dirname(STARTER));

/** Match the stable Pi 1.x peer range; minor/patch upgrades are not host changes. Bun hosts are allowed (pi-ano runs on both). */
export function assertSupportedPiHost(version: string): void {
  if (!/^1\.(0|[1-9]\d*)\.(0|[1-9]\d*)(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/.test(version)) {
    throw new Error(`Unsupported Pi host ${version}; use Pi 1.x (>=1.0.0, <2.0.0; no prereleases)`);
  }
}

/** Events the SUBAGENTS panel (pi-ano-panels) reads: every run of this session, live first. */
export const RUNS_EVENT = "pi-ano:subagents:runs:v1";
export const RUNS_REQUEST = "pi-ano:subagents:runs:request:v1";
/** Any extension (or the panel) may ask for the fleet view, optionally opening one run's thread. */
export const OPEN_EVENT = "pi-ano:subagents:open:v1";
export const FLEET_SHORTCUT = "ctrl+alt+s";
/** Session entries recording each run, so a restarted Pi can show and resume interrupted ones. */
export const RUN_ENTRY = "pi-ano-subagents:run";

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
export function childExtensions(pi: ExtensionAPI, sessionId: string): string[] {
  const store = (globalThis as Record<symbol, unknown>)[Symbol.for("pi-subagents.required-child-extensions.v1")] as
    { version?: unknown; bySession?: unknown } | undefined;
  const required = store?.version === 1 && store.bySession instanceof Map
    ? (store.bySession.get(sessionId) as readonly { path: string }[] | undefined) ?? [] : [];
  if (!required.length) return [];
  let gate: string | undefined;
  try { gate = pi.getCommands().find(command => command.name === "automode")?.sourceInfo.path; } catch { /* not bound */ }
  return [...new Set([...required.map(entry => entry.path), ...(gate && !gate.startsWith("<") && !gate.startsWith("builtin:") ? [gate] : [])])];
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
const cost = (run: RunRecord) => { const usage = measuredUsage(run.usage); return usage?.cost ? `$${usage.cost.toFixed(usage.cost < 1 ? 3 : 2)}` : undefined; };

interface Host { owner: string; ctx: ExtensionContext; own: Owner; widget: WidgetSlot; inspecting?: boolean; closeThread?: () => void; fleetOpen?: boolean }

export default function subagents(pi: ExtensionAPI): void {
  let host: Host | undefined;
  let closing: Promise<void> | undefined;
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let clock: ReturnType<typeof setInterval> | undefined;
  const inspectors = new Set<() => void>();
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
    const runs = host?.owner === sessionId ? host.own.manager.list() : [];
    emit(RUNS_EVENT, { version: 1, sessionId, runs: runs.map(run => ({
      id: run.id, name: host!.widget.state!.name(run), state: run.state, startedAt: Date.parse(run.startedAt),
      ...(run.endedAt ? { endedAt: Date.parse(run.endedAt) } : {}), ...(cost(run) ? { cost: cost(run) } : {}),
    })), hint: `${FLEET_SHORTCUT} fleet` });
  }
  pi.events?.on?.(RUNS_REQUEST, data => {
    const request = data as { version?: unknown; sessionId?: unknown } | null;
    if (request?.version === 1 && typeof request.sessionId === "string") publishRuns(request.sessionId);
  });
  pi.events?.on?.(OPEN_EVENT, data => {
    const request = data as { version?: unknown; id?: unknown } | null;
    if (request?.version !== 1 || !host) return;
    const ctx = host.ctx;
    void (typeof request.id === "string" ? openThread(ctx, request.id) : fleet(ctx));
  });
  let installed = false;
  let plainEditor: BoundaryEditor | undefined;
  let plainFactory: Parameters<ExtensionContext["ui"]["setEditorComponent"]>[0];
  let ready: (() => void) | undefined;
  pi.on("session_start", async (_event, ctx) => {
    // Registered here, not at load: every extension has loaded by now, so an installed
    // pi-subagents (whose `subagent` would otherwise clash with ours) can be seen and left alone.
    if (!installed) {
      if (piSubagentsLoaded(pi)) return;
      installed = true;
      install();
    }
    const owner = ctx.sessionManager.getSessionId();
    publishRuns(owner);
    if (ctx.mode === "tui" && typeof ctx.ui.getEditorComponent === "function" && !ctx.ui.getEditorComponent()) {
      plainFactory = (tui, theme, keys) => {
        plainEditor = new BoundaryEditor(tui, theme, keys);
        plainEditor.onDownBoundary = () => { if (!host?.inspecting) host?.widget.instance?.focusRoster(); };
        return plainEditor;
      };
      ctx.ui.setEditorComponent(plainFactory);
    }
    // Take over runs that kept working through a /reload, or show the ones a restart interrupted.
    const waiting = parked().get(owner);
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
  pi.on("resources_discover", () => (installed ? { skillPaths: [SKILLS] } : {}));

  pi.registerMessageRenderer?.("minimal-subagent", (message, { expanded }, theme) => {
    const details = message.details as { title?: string; state?: string; kind?: string; summary?: string } | undefined;
    const title = details?.summary && details.kind !== "question" ? "Sub-agents" : details?.title ?? "Sub-agent";
    const status = details?.kind === "question" ? `Needs reply${details.summary ? ` · ${details.summary}` : ""}`
      : details?.summary ?? details?.state ?? "Finished · report saved (unverified)";
    return new Text(`${theme.fg("accent", plain(title, 180))} · ${plain(status)}${expanded ? `\n${plain(typeof message.content === "string" ? message.content : JSON.stringify(message.content), 4096)}` : ""}`, 0, 0);
  });

  function draw(publish = false): void {
    if (!host) return;
    bindKeys(host.ctx);
    if (publish) publishDashboard();
    const runs = host.own.manager.list();
    try { syncWidget(host.ctx, runs, Boolean(health[HEALTH]), id => { void openThread(host!.ctx, id); }, host.widget); } catch { /* Terminal availability is not run evidence. */ }
    const ticking = runs.some(run => isLive(run.state));
    if (ticking && !clock && host.ctx.mode === "tui") clock = setInterval(() => draw(false), 1000);
    else if (!ticking && clock) { clearInterval(clock); clock = undefined; }
  }
  function changed(): void {
    if (!host) return;
    for (const listener of inspectors) { try { listener(); } catch { /* Overlay never determines run success. */ } }
    if (!refresh) refresh = setTimeout(() => { refresh = undefined; draw(true); }, 100);
  }
  /** Sends a wake-up to the agent: at its next turn boundary while it works, or starting a turn when idle. */
  function deliver(state: Host, wake: Wake): void {
    const titles = state.widget.state!;
    let content: string, details: Record<string, unknown>;
    if (wake.kind === "run") {
      titles.remember(state.own.manager.list());
      content = presentWake(wake.record, wake.event, wake.finished);
      details = { id: wake.record.id, kind: wake.event, title: titles.title(wake.record), state: stateLabel(wake.record), summary: batchSummary(wake.finished, wake.event === "question") };
    } else if (wake.kind === "chain") {
      content = `Sub-agent chain ${wake.chain.state} (unverified): ${resultPreview(wake.chain)}\nRead the reports before acting.`;
      details = { id: wake.chain.id, kind: "chain", title: `Chain ${wake.chain.name}`, state: wake.chain.state };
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
        owner, config, store, admitted: admittedCount(ctx, owner), agentDir,
        link: { thinking: pi.getThinkingLevel(), scoped: [], extensions: [] },
        unsafeCleanup: record => { health[HEALTH] = { id: record.id, metadataPath: record.metadataPath }; },
        assertLaunchable: assertHealthy,
      });
      if (typeof ctx.sessionManager.getEntries === "function") own.manager.restore(recordedRuns(ctx.sessionManager.getEntries(), owner));
    }
    refreshLink(own.link, ctx);
    const state: Host = { owner, ctx, own, widget: { state: new HumanState() } };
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
        if (headless(state.ctx) && wake.kind !== "mail" && !(wake.kind === "run" && wake.event === "question")) return; // Waited for in the tool call.
        deliver(state, wake);
      },
      runtimeAgents,
    });
    publishDashboard(true);
    bindKeys(ctx);
    draw();
    return state;
  }
  function refreshLink(link: Link, ctx: ExtensionContext): void {
    link.registry = ctx.modelRegistry;
    link.agentModel = modelLabel(ctx);
    link.thinking = pi.getThinkingLevel();
    link.scoped = ctx.scopedModels.map(({ model }) => `${model.provider}/${model.id}`);
    link.extensions = childExtensions(pi, ctx.sessionManager.getSessionId());
  }
  function actions(state: Host): InspectActions {
    const manager = state.own.manager;
    return {
      status: id => manager.status(id),
      preview: id => manager.preview(id),
      steer: (id, message) => manager.steer(id, message),
      followUp: (id, message) => manager.followUp(id, message),
      reply: (id, requestId, message) => manager.reply(id, requestId, message),
      resume: id => manager.resume(id),
      stop: id => manager.stop(id),
      live: () => manager.live(),
      subscribe: listener => { inspectors.add(listener); return () => { inspectors.delete(listener); }; },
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
  function fleetActions(state: Host): FleetActions {
    return {
      runs: () => state.own.manager.list(),
      chains: () => [...state.own.chains.values()].map(chain => chain.snapshot()),
      open: id => { void openThread(state.ctx, id); },
      stop: id => state.own.chains.has(id) ? state.own.chains.get(id)!.stop() : state.own.manager.stop(id),
      resume: id => state.own.manager.resume(id),
      subscribe: listener => { inspectors.add(listener); return () => { inspectors.delete(listener); }; },
      mail: id => state.own.mail.thread(id).length,
    };
  }
  async function fleet(ctx: ExtensionContext): Promise<void> {
    if (!host || host.fleetOpen || host.inspecting) return;
    if (ctx.mode !== "tui" || !host.own.manager.list().length) { ctx.ui.notify(fleetText(host), "info"); return; }
    const state = host;
    state.fleetOpen = true;
    try { await openFleet(ctx, fleetActions(state), state.widget.state!); }
    catch (error) { try { ctx.ui.notify(plain(errorText(error)), "error"); } catch { /* UI never determines execution success. */ } }
    finally { state.fleetOpen = false; }
  }
  function fleetText(state: Host): string {
    const runs = state.own.manager.list();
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
  async function openThread(ctx: ExtensionContext, id: string): Promise<void> {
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
        const returnFocus = state.widget.navigation?.isActive?.() !== false;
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
    try { unsubDashboard?.(); } catch { /* Runtime may already be disposed. */ }
    unsubDashboard = undefined; dashboardKey = "";
    if (previous) emit("pi:background-tasks", backgroundTaskSnapshot(previous.owner, []));
    host = undefined; // Hooks check host, so nothing reaches this runtime any more.
    clearTimeout(refresh); refresh = undefined;
    clearInterval(clock); clock = undefined;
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
  pi.on("session_shutdown", event => shutdown(event?.reason ?? "quit"));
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
      runs: () => own.manager.list(),
      chains: () => [...own.chains.values()].map(chain => chain.snapshot()),
      status: id => own.manager.status(resolveRun(own.manager.list(), id).id),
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
        const chain = own.chain(name, workflow.tasks, base, input);
        await chain.started;
        return chain.snapshot();
      },
      steer: async (id, message, followUp) => { const run = resolveRun(own.manager.list(), id).id; await (followUp ? own.manager.followUp(run, message) : own.manager.steer(run, message)); },
      stop: async id => {
        if (own.chains.has(id)) return own.chains.get(id)!.stop();
        await own.manager.stop(resolveRun(own.manager.list(), id).id);
      },
      resume: (id, message) => own.manager.resume(resolveRun(own.manager.list(), id).id, undefined, message),
      settled: id => own.manager.settledRecord(id),
      read: file => import("node:fs/promises").then(fs => fs.readFile(file, "utf8")),
      parentUsage: () => undefined,
    };
  }

  function install(): void {
  const announce = registerRpc(pi, compatHost);
  ready = () => announce();
  registerDelegation(pi, compatHost);
  registerRuntimeAgents(pi, runtimeAgents);

  pi.registerTool({
    name: "subagent", label: "Sub-agent", description: DESCRIPTION, parameters: Parameters,
    outputSchema: OutputSchema, executionMode: "sequential", exposure: "direct",
    renderCall(input, theme) {
      const request = input as { action?: string; tasks?: unknown[]; name?: string };
      return new Text(theme.fg("accent", `Sub-agents · ${plain(request.action ?? "action")}${request.name ? ` ${plain(request.name, 64)}` : ""}${request.tasks ? ` (${request.tasks.length})` : ""}`), 0, 0);
    },
    renderResult(result, { expanded, isPartial }, theme, renderContext) {
      if (isPartial) return new Text(theme.fg("dim", "Sub-agent action in progress…"), 0, 0);
      if (renderContext?.isError) return new Text(theme.fg("error", plain(result.content.filter(block => block.type === "text").map(block => block.text).join(" "), 600)), 0, 0);
      if (expanded) return new Text(plain(JSON.stringify(result.details), 8192), 0, 0);
      const data = result.details as { runs?: { id: string }[]; id?: string; templates?: { name: string }[]; chain?: ChainRecord; op?: string; message?: string } | undefined;
      if (data?.chain) return new Text(theme.fg("accent", `Chain ${plain(data.chain.name)} · step ${data.chain.step}/${data.chain.steps} · ${data.chain.state}`), 0, 0);
      if (data?.op) return new Text(theme.fg("accent", plain(data.message ?? data.op, 600)), 0, 0);
      const refs = data?.templates ? [] : data?.runs ?? (data?.id ? [{ id: data.id }] : []);
      const labels = refs.map(ref => {
        try { const record = host!.own.manager.status(ref.id); return `${host!.widget.state!.title(record)} · ${stateLabel(record)}`; }
        catch { return "Sub-agent · saved evidence (open expanded details for exact IDs)"; }
      });
      return new Text(theme.fg("accent", labels.join("\n") || (data?.templates ? `Templates: ${data.templates.map(template => plain(template.name)).join(" · ") || "none saved"}` : "Sub-agent action acknowledged")), 0, 0);
    },
    async execute(_id, input, signal, _onUpdate, ctx) {
      const request = parseRequest(input);
      const state = await current(ctx);
      const own = state.own;
      const manager = own.manager;
      const resolve = (id: string) => own.chains.has(id) ? id : resolveRun(manager.list(), id).id;
      let result: unknown;
      let details: unknown;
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
          if (request.id) {
            const record = manager.status(resolve(request.id));
            const board = own.mail.boardOf(record);
            details = record; result = { ...presentRun(record), ...(Object.keys(board).length ? { board } : {}) };
          } else {
            const all = manager.list();
            const recent = all.filter(run => !isLive(run.state)).sort((a, b) => Date.parse(b.endedAt ?? b.startedAt) - Date.parse(a.endedAt ?? a.startedAt)).slice(0, 6);
            const chains = [...own.chains.values()].map(chain => chain.snapshot()).filter(chain => chain.state === "running").slice(0, 8);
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
          const ids = request.ids?.map(resolve) ?? liveIds(own);
          result = ids.length ? waitResult(await own.wait(ids, request.timeoutMs ?? 600_000, signal)) : { runs: [], note: "Nothing is running." };
          break;
        }
        case "steer": await manager.steer(resolve(request.id), request.message); result = { ok: true }; break;
        case "followUp": await manager.followUp(resolve(request.id), request.message); result = { ok: true }; break;
        case "stop": {
          const id = resolve(request.id);
          if (own.chains.has(id)) { await own.chains.get(id)!.stop(); result = { chain: own.chains.get(id)!.snapshot() }; break; }
          await manager.stop(id);
          details = manager.status(id); result = presentRun(manager.status(id));
          break;
        }
        case "resume": {
          const id = resolve(request.id);
          await manager.resume(id, signal, request.message);
          if (headless(ctx)) { result = await settle([id]); break; }
          details = manager.status(id); result = presentRun(manager.status(id));
          break;
        }
        case "reply": await manager.reply(resolve(request.id), request.requestId, request.message); result = { ok: true }; break;
        case "merge": {
          const record = manager.status(resolve(request.id));
          if (!record.worktree) throw new Error("This run has no worktree");
          if (isLive(record.state)) throw new Error("Wait for the run to settle before merging its worktree");
          if (record.worktree.merged) throw new Error(`This worktree was already ${record.worktree.merged}`);
          const merged = await mergeWorktree(record.worktree, request.op, `${record.agent}: ${record.task.slice(0, 60)}`);
          if (request.op !== "diff") {
            await manager.markWorktree(record.id, request.op === "apply" ? "applied" : "discarded");
            await removeWorktree(record.worktree).catch(() => {});
          }
          result = { id: record.id, op: request.op, branch: record.worktree.branch, ...merged };
          break;
        }
        case "run": {
          trusted();
          signal?.throwIfAborted();
          const ids = await own.start(request.tasks, ctx.cwd, signal, { quiet: headless(ctx) });
          if (host !== state) throw new Error("Agent runtime ended during launch");
          result = headless(ctx) ? await settle(ids) : presentLaunch(ids.map(id => manager.status(id)));
          break;
        }
        case "chain":
        case "workflow": {
          trusted();
          let tasks = request.action === "chain" ? request.tasks : undefined, name = "chain", base = ctx.cwd, input: string | undefined;
          if (request.action === "workflow") {
            base = await canonicalDirectory(path.resolve(ctx.cwd, request.cwd ?? "."));
            const loaded = await loadWorkflows(agentDir, base, projectTrusted(agentDir, base));
            const workflow = loaded.workflows.get(request.name);
            if (!workflow) throw new Error(`Unknown workflow '${request.name}'; list shows saved workflows${loaded.skipped.length ? ` (skipped: ${loaded.skipped.map(item => item.source).join(", ")})` : ""}`);
            tasks = workflow.tasks; name = workflow.name; input = request.input;
          }
          const chain = own.chain(name, tasks!, base, input, headless(ctx));
          await chain.started;
          result = headless(ctx)
            ? { chain: await chain.done }
            : { chain: chain.snapshot(), note: "Receipt only. The chain wakes you once when it settles." };
          break;
        }
      }
      draw();
      return { content: [{ type: "text", text: resultPreview(result) }], details: details ?? result, structuredContent: result as JsonValue };
    },
  });

  pi.registerShortcut?.(FLEET_SHORTCUT, {
    description: "Sub-agents fleet",
    handler: async ctx => { try { await current(ctx); await fleet(ctx); } catch (error) { ctx.ui.notify(plain(errorText(error)), "error"); } },
  });

  pi.registerCommand("subagents", {
    description: "Sub-agents fleet and control: /subagents [id | doctor | cost | resume|stop <id> | steer|followUp|reply <id> <text> | merge <id> diff|apply|discard]",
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
          });
          ctx.ui.notify(["Sub-agents doctor", ...lines].join("\n"), lines.some(line => line.startsWith("fail")) ? "error" : lines.some(line => line.startsWith("warn")) ? "warning" : "info");
          return;
        }
        const state = await current(ctx);
        const manager = state.own.manager;
        if (request.action === "list") { draw(); await fleet(ctx); return; }
        if (request.action === "cost") {
          const data = costData(compatHost()!);
          ctx.ui.notify([`Sub-agent cost: ${formatUsage({ ...data.childTotal })} across ${data.children.length} run(s)`,
            ...data.children.map(child => `  ${child.runId.slice(0, 8)} ${child.agent}: ${formatUsage({ ...child.usage })}`)].join("\n"), "info");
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
