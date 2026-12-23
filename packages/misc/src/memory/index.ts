// Port of pi-sleep-agent (MIT, Yunus Aydin, github.com/aydinnyunus/sleep); see ../../licenses/memory-LICENSE and ../../licenses/memory-UPSTREAM.md.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { registerOwner, type RegisteredOwner, dialogPlacement } from "@anorebel/pi-ano-shared";
import { mountDialog } from "@anorebel/pi-ano-ui";
import { runSleepCommand, showText, doctorText, mineText, reviewText, SUBCOMMANDS, type CommandContext } from "./commands.js";
import { DEFAULT_MEMORY_CONFIG, loadMemoryConfig, saveMemoryConfig, type MemoryConfig } from "./config.js";
import { runSleep, type Engine, type SleepReport } from "./consolidate.js";
import { commandEngine, modelEngine } from "./engines.js";
import { buildBlock } from "./inject.js";
import { createReviewList, type ReviewAction } from "./review.js";
import { isPipelineText } from "./safety.js";
import { createMemoryOwner } from "./settings.js";
import { hoursSince, MemoryStore, projectRoot } from "./store.js";

const PATH_KEYS = ["file_path", "path", "notebook_path", "filePath"];
const STARTED_LIMIT = 2048;

function pathField(args: unknown): { key: string; path: string } {
  if (!args || typeof args !== "object") return { key: "", path: "" };
  for (const key of PATH_KEYS) {
    const value = (args as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return { key, path: value.trim() };
  }
  return { key: "", path: "" };
}

function safeLoad(): { config: MemoryConfig; error?: string } {
  try { return { config: loadMemoryConfig() }; }
  catch (cause) { return { config: { ...DEFAULT_MEMORY_CONFIG, triggers: [...DEFAULT_MEMORY_CONFIG.triggers] }, error: cause instanceof Error ? cause.message : String(cause) }; }
}

/** One line for a finished pass. */
export function summarize(report: SleepReport): string {
  if (report.action !== "ran") return `memory: sleep ${report.action}: ${report.reason}`;
  const parts = [`${report.accepted ?? 0} new provisional of ${report.proposals ?? 0} proposed`];
  if (report.refused?.length) parts.push(`${report.refused.length} refused by the gates`);
  if (report.outside_window) parts.push(`${report.outside_window} captures outside the read window`);
  if (report.errors?.length) parts.push(`engine error: ${report.errors[0]}`);
  if (report.warn) parts.push(report.warn);
  return `memory: ${parts.join(" · ")}${report.accepted ? " · /sleep review" : ""}`;
}

export default function memoryExtension(pi: ExtensionAPI): void {
  // Our own command engine may run `pi -p`: that child must not capture or inject the consolidation prompt.
  if (process.env.PI_ANO_MEMORY_CHILD) return;
  const store = new MemoryStore();
  let loaded = safeLoad();
  let config = loaded.config;
  let owner: RegisteredOwner | undefined;
  let current: ExtensionContext | undefined;
  let alive = false;
  let running: AbortController | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let snapshot: { key: string; text: string } | undefined;
  const started = new Map<string, { tool: string; key: string; path: string }>();

  const update = (next: MemoryConfig): void => { saveMemoryConfig(next); config = next; };
  const session = (ctx: ExtensionContext): string => { try { return ctx.sessionManager.getSessionId(); } catch { return ""; } };
  const say = (ctx: ExtensionContext | undefined, text: string, level: "info" | "warning" | "error" = "info"): void => {
    if (!ctx) return;
    try {
      if (ctx.hasUI) ctx.ui.notify(text, level);
      else process.stdout.write(`${text}\n`);
    } catch { /* stale context after a reload */ }
  };
  const clearIdle = (): void => { if (idleTimer) clearTimeout(idleTimer); idleTimer = undefined; };

  function resolveEngine(ctx: ExtensionContext): { engine?: Engine; error?: string } {
    if (config.engine === "command") {
      if (!config.command.trim()) return { error: "no command configured" };
      return { engine: commandEngine(config.command, config.commandTimeoutSec * 1000, projectRoot(ctx.cwd) || undefined) };
    }
    if (config.engine === "model") {
      const spec = config.model ?? "";
      const at = spec.indexOf("/");
      const model = at > 0 ? ctx.modelRegistry.find(spec.slice(0, at), spec.slice(at + 1)) : undefined;
      return model ? { engine: modelEngine(ctx.modelRegistry as never, model) } : { error: spec ? `model ${spec} is not available` : "no model chosen for the Specific model engine" };
    }
    return ctx.model ? { engine: modelEngine(ctx.modelRegistry as never, ctx.model) } : { error: "no current model" };
  }

  /** Runs a pass in the background; at most one per process, aborted when the session shuts down. */
  function startSleep(ctx: ExtensionContext, options: { force: boolean; dryRun?: boolean; announce?: boolean }): string {
    if (running) return "a consolidation is already running";
    const { engine, error } = options.dryRun ? {} : resolveEngine(ctx);
    if (!options.dryRun && !engine) { if (options.announce) say(ctx, `memory: cannot sleep: ${error}`, "warning"); return `cannot sleep: ${error}`; }
    const controller = new AbortController();
    running = controller;
    void runSleep(store, {
      ...(engine ? { engine } : {}), minRecords: config.minRecords, minIntervalHours: config.minIntervalHours, minUrgency: config.minUrgency,
      force: options.force, dryRun: options.dryRun ?? false, signal: controller.signal,
    }).then((report) => {
      if (!alive || controller.signal.aborted) return;
      if (options.announce || (report.action === "ran" && (report.accepted || report.errors?.length))) say(current ?? ctx, summarize(report), report.errors?.length ? "warning" : "info");
    }).catch((cause) => {
      if (alive && !controller.signal.aborted) say(current ?? ctx, `memory: sleep failed: ${cause instanceof Error ? cause.message : String(cause)}`, "warning");
    }).finally(() => { if (running === controller) running = undefined; });
    return options.dryRun ? "checking the gates…" : "sleeping in the background; the result is announced when it finishes";
  }

  const automatic = (ctx: ExtensionContext): boolean => config.enabled && ctx.hasUI && alive;

  pi.on("session_start", (_event, ctx) => {
    current = ctx;
    alive = true;
    snapshot = undefined;
    started.clear();
    loaded = safeLoad();
    config = loaded.config;
    if (loaded.error) say(ctx, `memory: ${loaded.error}; using defaults (off)`, "warning");
    try {
      owner?.dispose();
      owner = registerOwner(pi, session(ctx), createMemoryOwner({
        read: () => config, ...(loaded.error ? {} : { write: update }), store,
        sleepNow: () => current ? startSleep(current, { force: true, announce: true }) : "no active session",
        doctor: () => doctorText(store).split("\n").slice(0, 4).join(" · "),
        mine: () => mineText(store, false).split("\n").join(" · "),
      }));
    } catch { owner = undefined; /* no settings hub: /sleep still works */ }
    if (!automatic(ctx)) return;
    let state;
    try { state = store.read().state; } catch { return; }
    const due = config.triggers.includes("startup") && (hoursSince(state.last_sleep, store.now()) ?? Infinity) >= config.startupHours;
    const pending = config.triggers.includes("end") && state.pending;
    if (pending) { try { store.setState((s) => { delete s.pending; }); } catch { /* retried next start */ } }
    if (due || pending) startSleep(ctx, { force: false });
  });

  pi.on("session_shutdown", () => {
    alive = false;
    running?.abort();
    running = undefined;
    clearIdle();
    started.clear();
    snapshot = undefined;
    if (config.enabled && config.triggers.includes("end")) {
      try { store.setState((s) => { s.pending = true; }); } catch { /* best effort */ }
    }
    owner?.dispose();
    owner = undefined;
    current = undefined;
  });

  // The user's own words -> T0. Copies, never intercepts.
  pi.on("input", (event, ctx) => {
    clearIdle();
    if (!config.enabled || event.source === "extension") return;
    const text = typeof event.text === "string" ? event.text.trim() : "";
    if (!text || text.startsWith("/") || isPipelineText(text)) return;
    try {
      store.capture({ text, kind: "preference", source: event.source === "interactive" ? "user" : "inferred", session: session(ctx), cwd: ctx.cwd, tags: ["input"] });
    } catch { /* capture never breaks a turn */ }
  });

  // tool_execution_end carries no arguments, so the path is mapped from the start event (only the path).
  pi.on("tool_execution_start", (event) => {
    if (!config.enabled || !event.toolCallId) return;
    const field = pathField(event.args);
    started.set(event.toolCallId, { tool: event.toolName, key: field.key, path: field.path });
    if (started.size > STARTED_LIMIT) started.delete(started.keys().next().value!);
  });

  pi.on("tool_execution_end", (event, ctx) => {
    const begin = started.get(event.toolCallId);
    started.delete(event.toolCallId);
    if (!config.enabled) return;
    const tool = begin?.tool || event.toolName || "tool";
    const outcome = event.isError ? "failed" : "ok";
    const text = begin?.path ? `session touched ${begin.path} via ${tool} (${outcome})` : `session ran ${tool} (${outcome})`;
    try {
      store.capture({ text, kind: "fact", source: "agent", session: session(ctx), cwd: ctx.cwd, evidence: [...(begin?.path ? [begin.path] : []), `${tool} ${outcome}`], tags: ["tool"] });
    } catch { /* never breaks a tool */ }
  });

  // One block per session, ranked against the prompt that built it, and rebuilt only when memory or its
  // settings change: the system prompt stays byte-identical across turns, so the provider cache holds.
  pi.on("before_agent_start", (event, ctx) => {
    if (!config.enabled || config.injectBudget <= 0 || typeof event.systemPrompt !== "string") return;
    const project = projectRoot(ctx.cwd);
    const key = `${store.revision()}|${project}|${config.scope}|${config.includeProvisional}|${config.injectBudget}`;
    if (snapshot?.key !== key) {
      try {
        const block = buildBlock(store.read(), {
          project, scope: config.scope, includeProvisional: config.includeProvisional, budget: config.injectBudget,
          query: event.messageType === "user" ? event.prompt : "", now: store.now(),
        });
        store.recordInjection(block.served);
        snapshot = { key, text: block.text };
      } catch { snapshot = { key, text: "" }; }
    }
    return snapshot.text ? { systemPrompt: `${event.systemPrompt}\n\n${snapshot.text}` } : undefined;
  });

  pi.on("agent_start", () => clearIdle());

  pi.on("agent_settled", (event, ctx) => {
    if (!automatic(ctx) || event.aborted) return;
    if (config.triggers.includes("settled")) startSleep(ctx, { force: false });
    if (config.triggers.includes("idle")) {
      clearIdle();
      idleTimer = setTimeout(() => { idleTimer = undefined; if (current && automatic(current)) startSleep(current, { force: false }); }, config.idleMinutes * 60_000);
      idleTimer.unref?.();
    }
  });

  async function review(ctx: ExtensionContext): Promise<void> {
    const lease = `pi-ano-memory:review:${Date.now()}`;
    pi.events.emit("local-permissions:ui-lease", { id: lease, active: true });
    try {
      let notice: string | undefined, selected: string | undefined;
      for (;;) {
        const project = projectRoot(ctx.cwd);
        const candidates = store.read().candidates.filter((c) => c.status === "provisional")
          .sort((a, b) => Number(b.project === project) - Number(a.project === project) || (a.ts < b.ts ? 1 : -1));
        const action = await mountDialog<ReviewAction | undefined>(ctx.ui, (tui, theme, _keys, done) => createReviewList({
          candidates, theme: theme as never, now: store.now(), ...(notice ? { notice } : {}), ...(selected ? { selected } : {}),
          height: () => Math.max(10, tui.terminal.rows - 4), requestRender: () => tui.requestRender(), done,
        }), { placement: dialogPlacement(), minHeight: 14 });
        if (!action) return;
        selected = action.id;
        if (action.verb === "show") { notice = showText(store, action.id).split("\n").at(-1); say(ctx, showText(store, action.id)); continue; }
        if (action.verb === "refuse") {
          const note = await ctx.ui.input("Why is it wrong? (optional)", "");
          const result = store.refuse(action.id, note ?? "");
          notice = result.ok ? result.value : result.error;
        } else if (action.verb === "keep") {
          const weeks = await ctx.ui.input("Keep it provisional for how many weeks?", "8");
          if (weeks === undefined) { notice = "keep cancelled"; continue; }
          const result = store.keep(action.id, Number(weeks || 8));
          notice = result.ok ? result.value : result.error;
        } else {
          const result = store.promote(action.id, { confirmed: action.verb === "confirm" });
          notice = result.ok ? result.value : result.error;
        }
      }
    } finally {
      try { pi.events.emit("local-permissions:ui-lease", { id: lease, active: false }); } catch { /* stale runtime */ }
    }
  }

  pi.registerCommand("sleep", {
    description: "Reviewable memory: /sleep [status|now|review|show|promote|refuse|demote|keep|supersede|doctor|mine|inject|prune|forget|capture]",
    getArgumentCompletions: (prefix: string) => SUBCOMMANDS.filter((verb) => verb.startsWith(prefix)).map((value) => ({ value, label: value })),
    handler: async (args: string, ctx: Parameters<Parameters<ExtensionAPI["registerCommand"]>[1]["handler"]>[1]) => {
      current = ctx;
      const context: CommandContext = { store, config, cwd: ctx.cwd, session: session(ctx) };
      let outcome;
      try { outcome = runSleepCommand(args, context); }
      catch (cause) { say(ctx, `memory: ${cause instanceof Error ? cause.message : String(cause)}`, "error"); return; }
      if (outcome.kind === "text") { say(ctx, outcome.text, outcome.level); return; }
      if (outcome.kind === "review") {
        if (ctx.mode === "tui" && ctx.hasUI) await review(ctx);
        else say(ctx, reviewText(store));
        return;
      }
      if (outcome.dryRun) {
        const report = await runSleep(store, { minRecords: config.minRecords, minIntervalHours: config.minIntervalHours, minUrgency: config.minUrgency, dryRun: true });
        say(ctx, summarize(report));
        return;
      }
      say(ctx, `memory: ${startSleep(ctx, { force: outcome.force, announce: true })}`);
    },
  } as never);
}

export * from "./commands.js";
export * from "./config.js";
export * from "./consolidate.js";
export * from "./doctor.js";
export * from "./engines.js";
export * from "./inject.js";
export * from "./mine.js";
export * from "./safety.js";
export * from "./settings.js";
export * from "./store.js";
