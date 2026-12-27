import * as agent from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, Text, type KeyId } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import path from "node:path";
import {
  agentDir, JOBS_CLEAR_EVENT, JOBS_OPEN_EVENT, JOBS_REFRESH_EVENT, JOBS_STATUS_EVENT, mainColumn, registerOwner, watchMessages, type RegisteredOwner,
} from "@anorebel/pi-ano-shared";
import { BASH_MARK, bashOwner, registerHoldingBash, type LetGo } from "./jobs/bash.ts";
import { createJobsSettingsOwner, readJobsConfig, type JobsConfig } from "./jobs/config.ts";
import { dockOrder, JobsDock } from "./jobs/dock.ts";
import {
  capLog, claim, duration, removeJob, jobsRoot, killJob, listJobs, logSize, markSeen, pidAlive, prune, readRange, startJob, stateText, tailLines, clean, type Job,
} from "./jobs/store.ts";

export const backgroundSchema = Type.Object({
  action: Type.String({ enum: ["run", "logs", "status", "wait", "kill"] }),
  command: Type.Optional(Type.String()),
  name: Type.Optional(Type.String()),
  cwd: Type.Optional(Type.String()),
  id: Type.Optional(Type.String()),
  lines: Type.Optional(Type.Number()),
  from: Type.Optional(Type.Number()),
  timeout: Type.Optional(Type.Number()),
});
type Params = Static<typeof backgroundSchema>;

/** What the model sees every request: the declaration plus one system-prompt line and one guideline. */
export const BACKGROUND_TOOL_TEXT = {
  description: "Shell jobs that run in the background: builds, test suites, dev servers, watchers, anything slow or endless. "
    + "Actions: run {command, name?, cwd?, timeout?} starts it and returns its id at once (timeout: seconds before it is stopped); logs {id, lines?} shows the output's last lines (default 40), "
    + "or {id, from} the bytes after offset from; status {id?} lists the project's jobs or shows one; wait {id?, timeout?} blocks until it ends "
    + "(default 60 s, max 600); kill {id} stops its whole process group. When a job ends you get a message with its exit code, duration and output tail: "
    + "don't poll or sleep, carry on with other work or end your turn. Jobs survive Pi quitting.",
  promptSnippet: "Background shell jobs (builds, tests, servers) that message you when they end.",
  promptGuidelines: ["background: use it, not bash with & or nohup, for commands that may run over a minute or never end."],
};

const MAX_TEXT = 16 * 1024;
const WAKE_TAIL = 20;

export default function background(pi: ExtensionAPI): void {
  let config: JobsConfig = readJobsConfig().config;
  let ctx: ExtensionContext | undefined;
  let session = "";
  let root = "";
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastKey = "";
  let owner: RegisteredOwner | undefined;
  let panel: { dispose(): void; changed(): void } | undefined;
  let dockOpen = false;
  /** Jobs a `wait` call is watching: it reports their end, so the poller does not wake the agent too. */
  const waiting = new Set<string>();
  const messages = watchMessages(pi);
  /** Tools holding the agent now (a wait, a foreground command); the key lets all of them go. */
  const holds = new Set<(why: LetGo) => void>();
  let releaseKey: (() => void) | undefined;
  let bash: { stop(): void } | undefined;
  let shell: { shellPath?: string; commandPrefix?: string } = {};
  function hold(letGo: (why: LetGo) => void): () => void {
    holds.add(letGo);
    if (!releaseKey && config.backgroundKey !== "off" && ctx?.mode === "tui" && typeof ctx.ui.onTerminalInput === "function") {
      releaseKey = ctx.ui.onTerminalInput(data => {
        if (dockOpen || !matchesKey(data, config.backgroundKey as KeyId)) return undefined;
        for (const go of [...holds]) go("key");
        return { consume: true };
      });
    }
    return () => { holds.delete(letGo); if (!holds.size) { releaseKey?.(); releaseKey = undefined; } };
  }
  const copy = typeof (agent as { copyToClipboard?: unknown }).copyToClipboard === "function"
    ? (text: string) => (agent as unknown as { copyToClipboard(text: string): Promise<void> }).copyToClipboard(text) : undefined;

  const jobs = (): Job[] => root ? listJobs(root) : [];
  const find = (id: string | undefined): Job => {
    if (!id?.trim()) throw new Error("id is required");
    const ref = id.trim(), all = jobs();
    const exact = all.find(job => job.id === ref);
    if (exact) return exact;
    const matches = all.filter(job => job.id.startsWith(ref));
    if (matches.length === 1) return matches[0]!;
    throw new Error(matches.length ? `${ref} matches ${matches.map(job => job.id).join(", ")}` : `No background job ${ref} in this project`);
  };
  /** This session delivers a job's end when it started it, or when the session that did is gone. */
  const mine = (job: Job): boolean => job.owner === session
    || (job.ownerPid === process.pid ? true : !pidAlive(job.ownerPid));

  function summary(job: Job): string {
    const how = job.state === "killed" ? "was stopped" : job.state === "lost" ? "ended without an exit code" : `exited ${job.code}`;
    return `Background job "${job.name}" (${job.id}) ${how} after ${duration(job)}.`;
  }
  function wakeText(job: Job): string {
    const tail = tailLines(job.log, WAKE_TAIL, 4096);
    const body = tail.text.trim() ? `Last output${tail.truncated ? ` (last ${WAKE_TAIL} lines)` : ""}:\n${tail.text.slice(-2000)}` : "No output.";
    return `${summary(job)}\n${body}\nFull log: background logs ${job.id} (${job.log}).`;
  }
  function deliver(job: Job, wake = job.wake): void {
    pi.sendMessage({ customType: "pi-ano-job", content: wakeText(job), display: true,
      details: { id: job.id, name: job.name, state: job.state, status: stateText(job), duration: duration(job), tail: tailLines(job.log, 3, 2048).text } },
    { triggerTurn: wake, deliverAs: "followUp" });
  }

  function footerText(all: Job[]): string | undefined {
    if (config.footer === "off") return undefined;
    const running = all.filter(job => job.state === "running").length;
    const unseen = config.footer === "all" ? all.filter(job => job.state !== "running" && !job.seen) : [];
    const failed = unseen.filter(job => job.state === "failed" || job.state === "lost").length;
    const stopped = unseen.filter(job => job.state === "killed").length;
    const done = unseen.filter(job => job.state === "done").length;
    const parts = [running && `${running} running`, failed && `${failed} failed`, stopped && `${stopped} stopped`, done && `${done} done`].filter(Boolean);
    return parts.length ? `bg ${parts.join(" · ")}` : undefined;
  }
  function publish(all = jobs()): void {
    if (!ctx?.hasUI) return;
    const text = footerText(all);
    const query = { text, claimed: false };
    pi.events.emit(JOBS_STATUS_EVENT, query);
    try { ctx.ui.setStatus("pi-ano-jobs", query.claimed ? undefined : text); } catch { /* Stale context. */ }
    // The JOBS sidebar panel, while something runs or a finished job is unseen.
    const show = all.some(job => job.state === "running" || !job.seen);
    if (show && !panel) panel = registerPanel();
    else if (!show && panel) { panel.dispose(); panel = undefined; }
    else panel?.changed();
  }
  /** Out of the sidebar and the status line; the jobs and their logs stay in /jobs. */
  function clearFinished(older = 0): void {
    const now = Date.now();
    for (const job of jobs()) {
      if (job.state === "running" || job.seen || (older && (!job.delivered || now - Date.parse(job.endedAt ?? job.startedAt) < older))) continue;
      markSeen(job);
    }
    lastKey = "";
    if (root) publish();
  }
  const clearOld = (): void => { if (root && config.clearAfterMinutes) clearFinished(config.clearAfterMinutes * 60_000); };
  function registerPanel(): { dispose(): void; changed(): void } | undefined {
    const request: { version: 1; sessionId: string; panel: unknown; result?: { ok: boolean; dispose(): void; changed(): void } } = {
      version: 1, sessionId: session,
      panel: {
        id: "jobs", title: "JOBS",
        get summary() {
          const all = jobs(), running = all.filter(job => job.state === "running").length, unseen = all.filter(job => job.state !== "running" && !job.seen).length;
          return [running && `${running} running`, unseen && `${unseen} new`].filter(Boolean).join(" · ") || "none";
        },
        clear: {
          label: () => { const done = jobs().filter(job => job.state !== "running" && !job.seen).length; return done ? `clear ${done} finished` : undefined; },
          run: () => clearFinished(),
        },
        render(width: number) {
          const all = dockOrder(jobs()).filter(job => job.state === "running" || !job.seen).slice(0, 6);
          const icon = { running: "●", done: "✓", failed: "✗", killed: "■", lost: "?" } as const;
          return all.map(job => `${icon[job.state]} ${job.name} · ${job.state === "running" ? "running" : stateText(job)}`.slice(0, Math.max(0, width)));
        },
      },
    };
    pi.events.emit("pi-ano:panel:register:v1", request);
    return request.result?.ok ? request.result : undefined;
  }

  function poll(): void {
    if (!root) return;
    const all = jobs();
    let open = false;
    for (const job of all) {
      if (job.state === "running") {
        open = true;
        capLog(job.log, config.logCapMb * 1048576);
        continue;
      }
      if (job.delivered || waiting.has(job.id)) continue;
      if (!mine(job)) { open = true; continue; }
      if (claim(job)) deliver(job);
    }
    const key = all.map(job => `${job.id}:${job.state}:${job.seen}`).join("|");
    if (key !== lastKey) { lastKey = key; publish(all); }
    if (!open && timer) { clearInterval(timer); timer = undefined; }
  }
  function watch(): void {
    if (!timer) { timer = setInterval(poll, 1000); (timer as { unref?: () => void }).unref?.(); }
    poll();
  }

  async function kill(job: Job): Promise<Job> {
    const ended = await killJob(job);
    watch();
    return ended;
  }
  /** The person stopped it (dock, hub): the agent is told, without a turn of its own. */
  async function stopByPerson(job: Job): Promise<Job> {
    const mineToTell = claim(job);
    const ended = await kill(job);
    if (mineToTell) deliver(ended, false);
    return ended;
  }
  function rerun(job: Job): Job {
    const next = startJob(root, { command: job.command, name: job.name, cwd: job.cwd, owner: session, wake: false, ...(job.timeout ? { timeout: job.timeout } : {}) });
    watch();
    return next;
  }

  async function openDock(context: ExtensionContext, id?: string): Promise<void> {
    if (!context.hasUI || context.mode !== "tui" || typeof context.ui.custom !== "function") {
      context.ui.notify(listText(jobs()) || "No background jobs in this project.", "info");
      return;
    }
    if (dockOpen) return;
    dockOpen = true;
    try {
      await context.ui.custom<void>((tui, theme, _keys, done) => new JobsDock(tui, theme, {
        jobs, kill: stopByPerson, rerun, ...(copy ? { copy } : {}),
        seen: job => { markSeen(job); lastKey = ""; poll(); },
        remove: job => { removeJob(job); lastKey = ""; poll(); },
        closed: () => { dockOpen = false; },
      }, () => done(), id), {
        overlay: true,
        overlayOptions: () => {
          const main = mainColumn(process.stdout.columns ?? 80);
          return { anchor: "bottom-center", width: Math.max(20, main.columns), maxHeight: "90%", margin: 0, ...(main.offsetX ? { offsetX: main.offsetX } : {}) };
        },
      });
    } finally { dockOpen = false; }
  }

  function listText(all: Job[], limit = 12): string {
    const shown = dockOrder(all).filter((job, index) => job.state === "running" || index < limit);
    return shown.map(job => `${job.id} ${job.state === "running" ? "running" : stateText(job)} · ${duration(job)} · ${job.name}`).join("\n");
  }

  async function execute(params: Params, signal: AbortSignal | undefined, cwd: string): Promise<{ text: string; details: Record<string, unknown> }> {
    if (!root) throw new Error("No session is active");
    switch (params.action) {
      case "run": {
        if (!params.command?.trim()) throw new Error("run needs command");
        const job = startJob(root, { command: params.command, ...(params.name ? { name: params.name } : {}), cwd: path.resolve(cwd, params.cwd ?? "."), owner: session,
          ...(params.timeout && params.timeout > 0 ? { timeout: Math.min(params.timeout, 7 * 86_400) } : {}) });
        watch();
        return { text: `Started ${job.id} "${job.name}" (pid ${job.pid}). You'll get a message when it ends; logs ${job.id} reads its output.`, details: { id: job.id, pid: job.pid, log: job.log } };
      }
      case "logs": {
        const job = find(params.id);
        const total = logSize(job.log);
        if (params.from !== undefined) {
          const from = Math.max(0, Math.min(total, Math.floor(params.from)));
          const bytes = readRange(job.log, from, Math.min(MAX_TEXT, total - from));
          const to = from + bytes.length;
          return { text: `${clean(bytes.toString("utf8"))}\n[bytes ${from}–${to} of ${total}${to < total ? `; next from=${to}` : ""} · ${stateText(job)}]`, details: { id: job.id, from, to, total } };
        }
        const lines = Math.max(1, Math.min(400, Math.floor(params.lines ?? 40)));
        const tail = tailLines(job.log, lines, MAX_TEXT);
        return { text: `${tail.text || "(no output yet)"}\n[${tail.truncated ? `last ${lines} lines of ${total} bytes` : `${total} bytes`} · ${stateText(job)} · ${duration(job)}]`, details: { id: job.id, total } };
      }
      case "status": {
        if (params.id) {
          const job = find(params.id);
          return { text: `${job.id} "${job.name}" ${stateText(job)} · ${duration(job)} · cwd ${job.cwd}\n$ ${job.command}\nLog: ${job.log}`, details: { job } };
        }
        const all = jobs();
        return { text: listText(all) || "No background jobs in this project.", details: { count: all.length } };
      }
      case "wait": {
        const targets = params.id ? [find(params.id)] : jobs().filter(job => job.state === "running" && job.owner === session);
        if (!targets.length) return { text: "Nothing of yours is running.", details: {} };
        const timeout = Math.max(1, Math.min(600, params.timeout ?? 60)) * 1000;
        const deadline = Date.now() + timeout;
        for (const job of targets) waiting.add(job.id);
        let early: LetGo | undefined;
        const release = hold(why => { early = why; });
        try {
          for (;;) {
            const now = targets.map(job => find(job.id));
            if (!early && messages.waiting()) early = "message";
            if (now.every(job => job.state !== "running") || Date.now() >= deadline || signal?.aborted || early) {
              for (const job of now) if (job.state !== "running") claim(job);
              const text = now.map(job => job.state === "running"
                ? `${job.id} "${job.name}" still running after ${duration(job)}.\n${tailLines(job.log, 10, 4096).text}`
                : wakeText(job)).join("\n\n")
                + (early && now.some(job => job.state === "running") ? `\n\n${early === "message" ? "The person sent a message, so the wait ended: answer it first." : "The person ended the wait."} Nothing was stopped; you'll get a message when a job ends.` : "");
              return { text, details: { ids: now.map(job => job.id), timedOut: now.some(job => job.state === "running") } };
            }
            await new Promise(resolve => setTimeout(resolve, 250));
          }
        } finally { release(); for (const job of targets) waiting.delete(job.id); }
      }
      case "kill": {
        const job = find(params.id);
        if (job.state !== "running") { claim(job); return { text: `${job.id} already ended: ${stateText(job)}.`, details: { id: job.id } }; }
        claim(job); // The agent asked for it: no wake-up repeats it.
        const ended = await kill(job);
        return { text: `Stopped ${job.id} "${job.name}" after ${duration(ended)}.`, details: { id: job.id, state: ended.state } };
      }
      default: throw new Error("action must be run, logs, status, wait or kill");
    }
  }

  pi.registerTool({
    name: "background",
    label: "Background",
    ...BACKGROUND_TOOL_TEXT,
    parameters: backgroundSchema,
    async execute(_id: string, params: Params, signal: AbortSignal | undefined, _update: unknown, context: ExtensionContext) {
      const result = await execute(params, signal, context?.cwd ?? ctx?.cwd ?? process.cwd());
      return { content: [{ type: "text" as const, text: result.text }], details: result.details };
    },
  } as never);

  // The transcript shows one line and the last output lines; expanded, what the agent read.
  pi.registerMessageRenderer?.("pi-ano-job", (message, { expanded }, theme) => {
    const details = message.details as { name?: string; state?: Job["state"]; status?: string; duration?: string; tail?: string } | undefined;
    const icon = { running: "●", done: "✓", failed: "✗", killed: "■", lost: "?" }[details?.state ?? "done"];
    const color = details?.state === "done" ? "success" : details?.state === "killed" || details?.state === "lost" ? "warning" : "error";
    const head = `${theme.fg(color, `${icon} Background job ${details?.name ?? ""}`)}${theme.fg("muted", ` · ${details?.status ?? ""} · ${details?.duration ?? ""}`)}`;
    const body = expanded ? (typeof message.content === "string" ? message.content : "") : (details?.tail ?? "").split("\n").map(line => `  ${line}`).join("\n");
    return new Text(body.trim() ? `${head}\n${theme.fg("dim", body)}` : head, 0, 0);
  });

  pi.registerCommand("jobs", {
    description: "Background jobs: the dock; /jobs <id> opens one, /jobs logs <id> prints its output, /jobs kill <id> stops it, /jobs clear removes finished jobs",
    handler: async (args, context) => {
      const [verb, id, extra] = args.trim().split(/\s+/);
      if (verb === "clear" && !id) {
        let cleared = 0;
        for (const job of jobs()) if (job.state !== "running") { try { removeJob(job); cleared++; } catch { /* Pruned meanwhile. */ } }
        lastKey = ""; poll();
        return context.ui.notify(cleared ? `Cleared ${cleared} finished job${cleared === 1 ? "" : "s"}. Running jobs are kept.` : "Nothing finished to clear.", "info");
      }
      if (verb !== "logs" && verb !== "kill") return openDock(context, verb || undefined);
      if (!id || extra) return context.ui.notify(`Usage: /jobs ${verb} <id>`, "warning");
      let job: Job;
      try { job = find(id); } catch (error) { return context.ui.notify(error instanceof Error ? error.message : String(error), "error"); }
      if (verb === "logs") {
        markSeen(job);
        const tail = tailLines(job.log, 40, 8192);
        return context.ui.notify(`${job.id} ${job.name} · ${stateText(job)} · ${duration(job)}\n${tail.text || "(no output yet)"}\nFull log: ${job.log}`, "info");
      }
      if (job.state !== "running") return context.ui.notify(`${job.id} already ended: ${stateText(job)}.`, "info");
      const ended = await stopByPerson(job);
      context.ui.notify(`Stopped ${ended.id} ${ended.name} after ${duration(ended)}.`, "info");
    },
  });
  // The person starts a job: it shows in the dock and its end is shown, not sent to the agent as a turn.
  pi.registerCommand("bg", {
    description: "Run a shell command as a background job: /bg [--timeout <seconds>] [--name <name>] <command>",
    handler: async (args, context) => {
      let rest = args.trim(), timeout: number | undefined, name: string | undefined;
      for (;;) {
        const flag = /^--(timeout|name)\s+("[^"]*"|\S+)\s*/.exec(rest);
        if (!flag) break;
        const value = flag[2]!.replace(/^"|"$/g, "");
        if (flag[1] === "timeout") {
          timeout = Number(value);
          if (!(timeout > 0)) return context.ui.notify("--timeout takes a number of seconds", "warning");
        } else name = value;
        rest = rest.slice(flag[0].length);
      }
      if (!rest) return context.ui.notify("Usage: /bg [--timeout <seconds>] [--name <name>] <command>", "warning");
      if (!root) return context.ui.notify("No session is active", "error");
      try {
        const job = startJob(root, { command: rest, ...(name ? { name } : {}), cwd: context.cwd, owner: session, wake: false, ...(timeout ? { timeout } : {}) });
        watch();
        context.ui.notify(`Started ${job.id} ${job.name}${timeout ? ` (stops after ${timeout}s)` : ""}. /jobs shows it.`, "info");
      } catch (error) { context.ui.notify(`Could not start: ${error instanceof Error ? error.message : String(error)}`, "error"); }
    },
  });
  if (config.shortcut !== "off" && typeof pi.registerShortcut === "function") {
    // Shift+Down also extends a text selection (pi-ano-ui), so it opens the dock only from an empty
    // input; with text it does nothing here. The ui patch sees the key before Pi's shortcut table.
    const fromEmptyOnly = config.shortcut === "shift+down";
    pi.registerShortcut(config.shortcut, {
      description: fromEmptyOnly ? "Open the background jobs dock (empty input)" : "Open the background jobs dock",
      handler: context => {
        if (fromEmptyOnly && typeof context.ui.getEditorText === "function" && context.ui.getEditorText().length > 0) return;
        return openDock(context);
      },
    });
  }
  pi.events.on(JOBS_OPEN_EVENT, () => { if (ctx) void openDock(ctx); });
  pi.events.on(JOBS_CLEAR_EVENT, () => clearFinished());
  pi.on("agent_start", clearOld);
  pi.on("agent_end", clearOld);
  pi.events.on(JOBS_REFRESH_EVENT, () => { lastKey = ""; if (root) publish(); });

  /** Pi's bash gets hand-over; another extension's bash (a remote workspace, say) is left alone unless asked. */
  function takeBash(next: ExtensionContext): void {
    if (bash || config.bash === "off" || process.platform === "win32" || typeof pi.getAllTools !== "function" || (next.mode !== "tui" && next.mode !== "rpc")) return;
    if (config.bash === "auto" && bashOwner(pi, BASH_MARK)) return;
    try {
      const settings = agent.SettingsManager.create(next.cwd, agentDir(), { projectTrusted: next.isProjectTrusted() });
      const shellPath = settings.getShellPath(), commandPrefix = settings.getShellCommandPrefix();
      shell = { ...(shellPath ? { shellPath } : {}), ...(commandPrefix ? { commandPrefix } : {}) };
      bash = registerHoldingBash(pi, {
        root: () => root, owner: () => session, limit: () => config.autoBackgroundSeconds, waiting: messages.waiting, hold,
        adopted: () => { lastKey = ""; watch(); }, shell: () => shell,
      });
    } catch { /* Pi's own bash stays. */ }
  }

  pi.on("session_start", (_event, next) => {
    ctx = next;
    config = readJobsConfig().config;
    session = next.sessionManager.getSessionId();
    root = jobsRoot(agentDir(), next.cwd);
    lastKey = "";
    try { prune(root, config.retentionDays * 86_400_000); } catch { /* Pruning is housekeeping. */ }
    clearOld();
    takeBash(next);
    owner?.dispose();
    try { owner = registerOwner(pi, session, createJobsSettingsOwner(() => { config = readJobsConfig().config; lastKey = ""; poll(); }, { jobs, kill: stopByPerson, bashOwner: () => bash ? undefined : bashOwner(pi, BASH_MARK) })); } catch { owner = undefined; }
    // Adopt: running jobs are watched again; ended ones whose session is gone are delivered here, once.
    setTimeout(() => { if (ctx === next) watch(); }, 0);
  });

  pi.on("session_shutdown", async (event) => {
    if (timer) clearInterval(timer);
    timer = undefined;
    bash?.stop();
    releaseKey?.(); releaseKey = undefined; holds.clear();
    const reason = (event as { reason?: string } | undefined)?.reason;
    if (!config.persist && reason !== "reload") {
      await Promise.allSettled(jobs().filter(job => job.state === "running" && job.owner === session).map(job => killJob(job, 1000).then(claim)));
    }
    try { ctx?.ui.setStatus("pi-ano-jobs", undefined); } catch { /* UI gone. */ }
    pi.events.emit(JOBS_STATUS_EVENT, { text: undefined, claimed: false });
    panel?.dispose(); panel = undefined;
    owner?.dispose(); owner = undefined;
    ctx = undefined; root = ""; session = "";
  });
}
