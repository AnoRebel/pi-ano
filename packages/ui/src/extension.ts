import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { registerOwner, type RegisteredOwner } from "@anorebel/pi-ano-shared";
import { DEFAULT_UI_CONFIG, loadUiConfig, parseUiConfig, saveUiConfig, type UiConfig } from "./config.js";
import { startUiHost, type UiHost } from "./host.js";
import { resolveMode } from "./modes.js";
import { mountColumnLease } from "./pane/lease.js";
import { createPanelStack, PANEL_ORDER, PANEL_TITLES, type PanelData, type PanelId } from "./panels/stack.js";
import { createSidebarControls, SIDEBAR_FOCUS_KEY, type SidebarControls } from "./panels/interact.js";
import { contextPanel, subagentsPanel, todosPanel, toolsPanel, workspacePanel } from "./panels/data.js";
import { createGitStatusPoller, filesPanel } from "./panels/files.js";
import { contributionData, createPanelRegistry, PANEL_REGISTER_EVENT, type PanelRegisterRequest } from "./panels/registry.js";
import { createActivity, renderActivity } from "./status.js";
import { visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { DIFF_LAUNCHER_EVENT, DIFF_OPEN_EVENT, GIT_CHANGED_EVENT, JOBS_CLEAR_EVENT, JOBS_OPEN_EVENT, JOBS_REFRESH_EVENT, JOBS_STATUS_EVENT, truncateWithMarker } from "@anorebel/pi-ano-shared";
import { createUiOwner } from "./settings.js";
import { builtinPalette, resolveTheme } from "./theme/palettes.js";
import { createThemeController } from "./theme/controller.js";
import { installToolCards } from "./transcript/tools.js";
import { installCallouts } from "./transcript/callouts.js";
import { compactFooter } from "./footer.js";
import { findAssistantClass, formatLiveThinking, ThinkingFold } from "./transcript/thinking.js";
import { installTurnSummary } from "./transcript/turn-summary.js";
import { createImageTokens, type ImageTokens } from "./input/image-tokens.js";
import { estimateAssistantTokens, TokenRateTracker } from "./token-rate.js";
import { McpActivity, mcpCall } from "./mcp-activity.js";
import * as agent from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { applyLayoutPreset } from "./layout/presets.js";
import { createImageShelf, openExternal } from "./input/image-shelf.js";
import { createEditorFeatures, type EditorFeatures } from "./input/editor-features.js";

const USAGE = `Use /ui side left|right · /ui width 15-40 · /ui mode auto|full|focused|wide · /ui palette <name> · /ui theme [name] · /ui appearance auto|light|dark · /ui pane widget|column · /ui panel <name> · /ui focus (${SIDEBAR_FOCUS_KEY}: ↑↓ move, Enter toggle/open, i inspect, Esc back; fullscreen: click headers, wheel scrolls)`;

/** Panels that list items start expanded; the rest show one summary line. `/ui panel`, clicks and Enter toggle. */
const LIST_PANELS: readonly PanelId[] = ["todos", "subagents", "jobs", "files", "diagnostics"];
/** Tools whose runs can change the working tree; the FILES panel re-reads git status after them. */
const TREE_TOOLS = new Set(["edit", "write", "bash"]);

function apply(config: UiConfig, key: string | undefined, value: string | undefined): UiConfig {
  if (!key) return config;
  if (key === "side") {
    if (value !== "left" && value !== "right") throw new Error(USAGE);
    return parseUiConfig({ ...config, side: value });
  }
  if (key === "width") {
    const width = Number(value);
    if (!Number.isFinite(width)) throw new Error(USAGE);
    return parseUiConfig({ ...config, width });
  }
  if (key === "mode") {
    if (!value) throw new Error(USAGE);
    return parseUiConfig({ ...config, mode: value });
  }
  if (key === "palette" || key === "theme") {
    if (!value) throw new Error(USAGE);
    return parseUiConfig({ ...config, palette: value });
  }
  if (key === "appearance") {
    if (!value) throw new Error(USAGE);
    return parseUiConfig({ ...config, appearance: value });
  }
  if (key === "pane") {
    if (value !== "widget" && value !== "column") throw new Error(USAGE);
    return parseUiConfig({ ...config, pane: value });
  }
  throw new Error(USAGE);
}

/** Live terminal width for surfaces that are not handed a render width (status line). */
const terminalColumns = (): number => process.stdout.columns ?? 80;

export default function ui(pi: ExtensionAPI): void {
  const disabled = process.env.PI_ANO_DISABLE_UI === "1";
  // A broken ui.json must not take the whole UI down: fall back to defaults and say so once.
  let configError: string | undefined;
  let warned = false;
  const readConfig = (): UiConfig => {
    try {
      configError = undefined;
      return loadUiConfig();
    } catch (cause) {
      configError = cause instanceof Error ? cause.message : String(cause);
      return { ...DEFAULT_UI_CONFIG };
    }
  };
  let config = readConfig();
  let lastCtx: ExtensionContext | undefined;
  // Pi's theme and the sidebar palette move together; the palette follows light/dark live.
  const themes = createThemeController({
    read: () => config,
    write: (patch) => {
      config = parseUiConfig({ ...config, ...patch });
      saveUiConfig(config);
    },
    refresh: () => refresh?.(),
  });
  // Renderers only: Pi's tools are not re-registered. The toggle is read per new tool row.
  if (!disabled) installToolCards(pi, () => builtinPalette(themes.palette(lastCtx)), () => config.toolCards);
  // Transcript extras: render-only (Markdown transformer, custom entries, working row); nothing reaches the model.
  const thinking = new ThinkingFold();
  if (!disabled) {
    installCallouts(pi, () => config.callouts, () => {
      try {
        return lastCtx?.mode === "tui" ? lastCtx.ui.theme : undefined;
      } catch {
        return undefined; // stale context after a session switch
      }
    });
    installTurnSummary(pi, () => config);
  }
  let owner: RegisteredOwner | undefined;
  let host: UiHost | undefined;
  let refresh: (() => void) | undefined;
  // Listen from factory time: panel extensions register on their own session_start,
  // which may run before or after ours.
  const panels = createPanelRegistry(() => refresh?.());
  // FILES: git status read in the background (never on the render path); a change repaints.
  const gitFiles = createGitStatusPoller(() => refresh?.());
  let filesOn = false;
  pi.events.on(PANEL_REGISTER_EVENT, (request) => {
    const value = request as PanelRegisterRequest;
    value.result = panels.register(value);
  });

  let activity: ReturnType<typeof createActivity> | undefined;
  const expanded = new Set<PanelId>(LIST_PANELS);
  let stack: ReturnType<typeof createPanelStack> | undefined;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const tokenRate = new TokenRateTracker();
  const mcp = new McpActivity();
  const DIFF_LABEL = "[Git diff]";
  let images: ImageTokens | undefined;
  let editorFeatures: EditorFeatures | undefined;
  /** Live TUI, captured from the status widget factory; used for the editor lookup and repaints. */
  let tui: { requestRender(): void } | undefined;
  let unfooter: (() => void) | undefined;
  // Bumped whenever sidebar data may have changed; the sidebar reuses its rows until then.
  let version = 0;
  let lastStatus = "";
  let refreshStatus: (() => void) | undefined;
  let stopInput: (() => void) | undefined;
  /** Columns of the status line's [Git diff] button in the last frame, or undefined when not shown. */
  let diffButton: { start: number; end: number } | undefined;
  pi.events.on(DIFF_LAUNCHER_EVENT, (query) => {
    if (diffButton && query && typeof query === "object") (query as { claimed?: boolean }).claimed = true;
  });
  /** Background jobs (misc): the status line shows their text as a button while it is drawn. */
  let jobsText: string | undefined;
  let jobsButton: { start: number; end: number } | undefined;
  let jobsClear: { start: number; end: number } | undefined;
  let statusLive = false;
  pi.events.on(JOBS_STATUS_EVENT, (query) => {
    if (!statusLive || !query || typeof query !== "object") return;
    const value = query as { text?: unknown; claimed?: boolean };
    value.claimed = true;
    const next = typeof value.text === "string" && value.text ? value.text : undefined;
    if (next === jobsText) return;
    jobsText = next;
    tui?.requestRender();
  });
  // A Git viewer app (lazygit, tig…) may have staged or committed: re-read the FILES panel.
  pi.events.on(GIT_CHANGED_EVENT, () => { if (filesOn) gitFiles.refresh(); });
  let controls: SidebarControls | undefined;
  /** Keeps `expanded` (which survives restarts) and the live stack in step. */
  const togglePanel = (id: PanelId): void => {
    if (expanded.has(id)) expanded.delete(id);
    else expanded.add(id);
    stack?.toggle(id);
    refresh?.();
  };
  const toggleFocus = (ctx: { ui: { notify(message: string, level?: "info" | "warning" | "error"): void } }): void => {
    if (!controls) ctx.ui.notify("UI: no sidebar to focus (focused mode or UI disabled)", "info");
    else if (!controls.toggleFocus()) ctx.ui.notify("UI: this host has no input hook; click panel headers instead", "info");
  };
  // Pi 1.7 and 1.8 both have registerShortcut; feature-detect anyway.
  const focusShortcut = !disabled && typeof pi.registerShortcut === "function";
  if (focusShortcut) {
    pi.registerShortcut(SIDEBAR_FOCUS_KEY, { description: "Focus the sidebar panels (Esc returns)", handler: (ctx) => toggleFocus(ctx) });
  }

  /** Activity plus the optional token rate and MCP call, cut to `width`. */
  const statusLine = (snapshot: ReturnType<ReturnType<typeof createActivity>["snapshot"]>, width: number): string => {
    const parts = [renderActivity(snapshot, Number.MAX_SAFE_INTEGER)];
    const rate = config.tokenRate && snapshot.state !== "ready" ? tokenRate.rate() : 0;
    if (rate >= 1) parts.push(`${Math.round(rate)} tok/s`);
    const call = config.mcpActivity ? mcp.label() : "";
    if (call) parts.push(call);
    return truncateWithMarker(parts.join(" · "), Math.max(0, width));
  };

  /** Repaints Pi's working row; set while a session is started. */
  let syncWorkingRow: (() => void) | undefined;
  const thinkingUiCache = new WeakMap<object, NonNullable<Parameters<ThinkingFold["attach"]>[0]>>();
  // one wrapper per host UI, so ThinkingFold.attach sees the same object across restarts
  const thinkingUi = (ctx: ExtensionContext) => {
    let wrapped = thinkingUiCache.get(ctx.ui);
    if (!wrapped) {
      wrapped = {
        ...(typeof ctx.ui.setHiddenThinkingLabel === "function" ? { setHiddenThinkingLabel: (label?: string) => ctx.ui.setHiddenThinkingLabel(label) } : {}),
        ...(typeof ctx.ui.setWorkingMessage === "function" ? { setWorkingMessage: () => syncWorkingRow?.() } : {}),
        // per-run "Thought for 12s" hooks the class found in the host's tree; none found keeps "Thought"
        assistantComponent: () => findAssistantClass(tui),
        theme: () => ctx.ui.theme,
      };
      thinkingUiCache.set(ctx.ui, wrapped);
    }
    return wrapped;
  };

  const start = (ctx: ExtensionContext): void => {
    lastCtx = ctx;
    if (disabled) return;
    // The thinking timer paints through syncWorking, the only writer of Pi's working row.
    thinking.attach(ctx.mode === "tui" ? thinkingUi(ctx) : undefined, config.thinkingFold);
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    host?.dispose();
    host = undefined;
    const model = createActivity();
    activity = model;
    images?.dispose();
    images = config.imageTokens && ctx.mode === "tui" ? createImageTokens(() => {
      version++;
      host?.refresh();
      tui?.requestRender();
    }, { hover: config.imageHover }) : undefined;
    // Composer frame and selection: instance patches on whichever editor is mounted. Text selection
    // (ranges) is on by default; the frame and the prompt keys (Ctrl+A/Ctrl+C) are off by default.
    editorFeatures?.dispose();
    const copy = typeof (agent as { copyToClipboard?: unknown }).copyToClipboard === "function"
      ? (text: string) => (agent as unknown as { copyToClipboard(text: string): Promise<void> }).copyToClipboard(text)
      : undefined;
    editorFeatures = ctx.mode === "tui" && (config.composer !== "off" || config.composerSelection || config.textSelection) ? createEditorFeatures({
      composer: config.composer === "off" ? undefined : () => ({
        project: basename(ctx.cwd) || ctx.cwd,
        model: ctx.model?.id,
        thinking: typeof pi.getThinkingLevel === "function" ? pi.getThinkingLevel() : undefined,
        density: config.composer === "compact" ? "compact" : "comfortable",
        fg: typeof ctx.ui.theme?.fg === "function" ? (color, text) => ctx.ui.theme.fg(color as never, text) : undefined,
      }),
      selection: config.composerSelection || config.textSelection ? {
        prompt: config.composerSelection,
        ranges: config.textSelection,
        copy: copy ? async (text, what) => {
          await copy(text);
          ctx.ui.notify(what === "selection" ? "Selection copied" : "Prompt copied", "info");
        } : undefined,
        onCopyError: () => ctx.ui.notify("Could not copy", "error"),
        requestRender: () => tui?.requestRender(),
      } : undefined,
    }) : undefined;
    const panelStack = createPanelStack({ panels: PANEL_ORDER, expanded: [...expanded], theme: resolveTheme(ctx.ui.theme, () => themes.palette(ctx)), style: config.sidebarStyle, side: config.side });
    const data = (width = terminalColumns()) => {
      const usage = typeof ctx.getContextUsage === "function" ? ctx.getContextUsage() : undefined;
      const percent = usage && typeof usage.percent === "number" ? usage.percent : 0;
      const used = usage?.tokens ? `${Math.round(usage.tokens / 1000)}k` : "—";
      const total = usage?.contextWindow ? `${Math.round(usage.contextWindow / 1000)}k` : "—";
      const sessionId = ctx.sessionManager.getSessionId();
      const contributed = (id: string) => {
        const panel = panels.get(sessionId, id);
        return panel ? contributionData(panel, panelStack.bodyWidth(width)) : undefined;
      };
      const diagnostics = contributed("diagnostics");
      panelStack.setVisible("diagnostics", diagnostics !== undefined);
      // Background jobs (misc) contribute JOBS only while a job runs or a finished one is unseen.
      const jobs = contributed("jobs");
      panelStack.setVisible("jobs", jobs !== undefined);
      const git = gitFiles.snapshot();
      // hidden when off or outside a git repo
      panelStack.setVisible("files", filesOn && git !== undefined);
      return {
        activity: { summary: statusLine(model.snapshot(), width), lines: [] },
        context: contextPanel(percent, used, total),
        todos: contributed("todos") ?? todosPanel([]),
        subagents: contributed("subagents") ?? subagentsPanel([]),
        ...(diagnostics ? { diagnostics } : {}),
        ...(jobs ? { jobs } : {}),
        ...(filesOn && git ? { files: filesPanel(git, panelStack.bodyWidth(width)) } : {}),
        tools: toolsPanel(pi.getActiveTools?.() ?? [], pi.getAllTools?.().length ?? 0),
        workspace: workspacePanel(ctx.cwd, undefined, typeof pi.getSessionName === "function" ? pi.getSessionName() : undefined),
      };
    };
    stack = panelStack;
    // Render-cache: scroll and streaming frames reuse the rows until data changes (`version`).
    let cache: { key: string; lines: string[] } | undefined;
    let peekRows = 0;
    const sidebar = (width: number): string[] => {
      // The theme name keys the cache too: a light/dark switch repaints without a data change.
      const key = `${width}:${version}:${(ctx.ui.theme as { name?: string } | undefined)?.name ?? ""}`;
      if (cache?.key === key) return cache.lines;
      const peek = images?.peek();
      const top = peek ? [truncateWithMarker("IMAGE", width), ...peek.lines(width), ""] : [];
      peekRows = top.length;
      const lines = [...top, ...panelStack.render(data(width), width, controls?.footer())];
      cache = { key, lines };
      return lines;
    };
    const columns = process.stdout.columns ?? 120;
    const resolved = resolveMode({ columns, configured: config.mode });
    // Layout presets only adjust the mode and width the pane column already uses.
    const { mode, percent } = applyLayoutPreset({
      preset: config.layout,
      mode: resolved,
      percent: resolved === "wide" ? 40 : config.width,
      columns,
      rows: process.stdout.rows ?? 40,
    });
    filesOn = config.filesPanel && mode !== "focused" && ctx.hasUI !== false;
    if (filesOn) gitFiles.start(ctx.cwd);
    else gitFiles.stop();
    controls?.dispose();
    // Clicks, wheel and keyboard focus; scroll, toggles and cursor moves bump `version`.
    controls = mode === "focused" ? undefined : createSidebarControls({
      stack: panelStack,
      ui: ctx.ui,
      details: (id) => (data(4096) as Partial<Record<PanelId, PanelData>>)[id],
      toggle: togglePanel,
      clear: (id) => panels.get(ctx.sessionManager.getSessionId(), id)?.clear?.run(),
      changed: () => {
        version++;
        host?.refresh();
      },
      offset: () => peekRows,
      shortcut: focusShortcut,
      theme: resolveTheme(ctx.ui.theme, config.palette),
    });
    const mouse = (event: TuiMouseEvent): boolean => controls?.mouse(event) ?? false;
    if (mode === "focused") {
      ctx.ui.setStatus?.("pi-ano", statusLine(model.snapshot(), terminalColumns()));
      host = { mode: "none", refresh: () => {}, dispose: () => ctx.ui.setStatus?.("pi-ano", undefined) };
    } else if (config.pane === "column" && typeof ctx.ui.custom === "function") {
      // Defer the persistent overlay by one tick so session_start can finish even on
      // hosts that block on overlay creation during startup.
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (lastCtx !== ctx) return;
        try {
          const lease = mountColumnLease({ ui: ctx.ui, side: config.side, percent, sidebar, blank: panelStack.blank, mouse, resize: (width) => {
            // A drag is a manual width: `wide` and the slate rail ignore `width`, so they give way.
            const patch: Partial<UiConfig> = { width };
            if (mode === "wide") patch.mode = "full";
            if (config.layout === "slate") patch.layout = "quiet";
            try {
              config = parseUiConfig({ ...config, ...patch });
              saveUiConfig(config);
              ctx.ui.notify(`UI: sidebar width ${width}%${patch.mode ? " · mode full" : ""}${patch.layout ? " · layout quiet" : ""}`, "info");
            } catch (cause) {
              ctx.ui.notify(`UI: could not save the sidebar width (${cause instanceof Error ? cause.message : String(cause)})`, "error");
            }
          } });
          ctx.ui.setStatus?.("pi-ano", statusLine(model.snapshot(), terminalColumns()));
          host = { mode: "pane", refresh: lease.refresh, dispose: () => lease.dispose() };
        } catch {
          host = { mode: "none", refresh: () => {}, dispose: () => {} };
        }
      }, 0);
      timers.add(timer);
      host = { mode: "none", refresh: () => {}, dispose: () => {} };
    } else {
      host = startUiHost(
        { ui: ctx.ui },
        {
          side: config.side,
          width: percent,
          sidebar,
          mouse,
          status: () => statusLine(model.snapshot(), terminalColumns()),
        },
      );
    }
    // diff-review registers /diff; its own [Git diff] row steps aside while this line shows the button.
    const hasDiff = ctx.mode === "tui" && (pi.getCommands?.() ?? []).some((command) => command.name === "diff");
    const accent = (text: string): string => (typeof ctx.ui.theme?.fg === "function" ? ctx.ui.theme.fg("accent", text) : text);
    // Pi's own working row (spinner, inline above the editor) carries the live activity text while the
    // agent runs, so there is one working indicator; the status line above it keeps the hints.
    const working = typeof ctx.ui.setWorkingMessage === "function" && ctx.mode === "tui";
    let workingText: string | undefined;
    const syncWorking = (): void => {
      if (!working) return;
      const snapshot = model.snapshot();
      const thought = thinking.elapsedMs();
      // while thinking streams: "Thinking · 12s" plus the rate and MCP call; otherwise the activity line
      const next = snapshot.state === "ready" && thought === null
        ? undefined
        : thought !== null
          ? [formatLiveThinking(thought), ...statusLine(snapshot, Number.MAX_SAFE_INTEGER).split(" · ").slice(1).filter((part) => !/^\d+ tools?$/.test(part))].join(" · ")
          : statusLine(snapshot, Number.MAX_SAFE_INTEGER);
      if (next === workingText) return;
      workingText = next;
      ctx.ui.setWorkingMessage(next);
    };
    syncWorkingRow = syncWorking;
    const drawStatus = (): void => {
      ctx.ui.setWidget?.("pi-ano-status", ((nextTui: unknown) => {
        if (nextTui && typeof (nextTui as { requestRender?: unknown }).requestRender === "function") {
          tui = nextTui as typeof tui;
          themes.attach(nextTui, ctx);
          unfooter?.();
          unfooter = config.compactFooter ? compactFooter((nextTui as { layoutRoot?: unknown }).layoutRoot ?? nextTui) : undefined;
        }
        return {
          render: (width: number) => {
            const safe = Math.max(1, width);
            const snapshot = model.snapshot();
            const left = working && snapshot.state !== "ready" ? "" : statusLine(snapshot, safe);
            const hints = "/settings-hub · /ui";
            const jobs = jobsText ? `[${jobsText}]` : "";
            // Beside finished jobs: one click takes them out of view.
            const clear = jobsText && /\b(failed|stopped|done)\b/.test(jobsText) ? "[✕]" : "";
            const buttons = [jobs + clear, hasDiff ? DIFF_LABEL : ""].filter(Boolean);
            const right = [...buttons, hints].join(" · ");
            const gap = safe - visibleWidth(left) - visibleWidth(right);
            if (gap < 1) {
              diffButton = undefined;
              jobsButton = undefined;
              jobsClear = undefined;
              return [truncateWithMarker([jobs, left, hints].filter(Boolean).join(" · "), safe)];
            }
            const start = safe - visibleWidth(right);
            jobsButton = jobs ? { start, end: start + visibleWidth(jobs) } : undefined;
            const jobsEnd = start + visibleWidth(jobs);
            jobsClear = clear ? { start: jobsEnd, end: jobsEnd + visibleWidth(clear) } : undefined;
            const diffStart = start + (jobs ? visibleWidth(jobs + clear) + 3 : 0);
            diffButton = hasDiff ? { start: diffStart, end: diffStart + DIFF_LABEL.length } : undefined;
            const shown = [...buttons.map(accent), hints].join(" · ");
            return [`${left}${" ".repeat(gap)}${shown}`];
          },
          handleMouse(event: TuiMouseEvent) {
            if (event.type !== "press" || event.button !== "left" || event.y !== 0) return undefined;
            const hit = (button: { start: number; end: number } | undefined) => button && event.x >= button.start && event.x < button.end;
            if (hit(jobsButton)) pi.events.emit(JOBS_OPEN_EVENT, {});
            else if (hit(jobsClear)) pi.events.emit(JOBS_CLEAR_EVENT, {});
            else if (hit(diffButton)) pi.events.emit(DIFF_OPEN_EVENT, {});
            else return undefined;
            return { handled: true, render: false };
          },
          invalidate() {},
        };
      }) as never);
    };
    drawStatus();
    // Background jobs send their text again now that the status line can show it.
    statusLive = ctx.mode === "tui" && typeof ctx.ui.setWidget === "function";
    if (statusLive) pi.events.emit(JOBS_REFRESH_EVENT, {});
    // The shelf above the composer: the peeked image with [open] [copy] (and the picture where shown).
    ctx.ui.setWidget?.("pi-ano-image-shelf", images && config.imageShelf ? (((shelfTui: { terminal?: { rows?: number } }, theme: { fg?(color: string, text: string): string }) =>
      createImageShelf(() => images?.peek(), {
        open: (path) => void openExternal(path).then((opened) => { if (!opened) ctx.ui.notify("Could not open the image", "error"); }),
        copy: (path) => {
          if (!copy) return ctx.ui.notify("Copy is not available in this Pi", "warning");
          copy(path).then(() => ctx.ui.notify("Image path copied", "info"), () => ctx.ui.notify("Could not copy", "error"));
        },
      }, theme ?? {}, () => shelfTui?.terminal?.rows ?? process.stdout.rows ?? 40)) as never) : undefined);
    // The editor can be swapped at any time (dialogs, other extensions): re-find it on input.
    // Image tokens first, so the composer selection is the outermost patch.
    const syncEditor = (): void => {
      images?.sync(tui);
      editorFeatures?.sync(tui);
    };
    stopInput?.();
    stopInput = (images || editorFeatures) && typeof ctx.ui.onTerminalInput === "function"
      ? ctx.ui.onTerminalInput(() => {
          syncEditor();
          return undefined;
        })
      : undefined;
    // Frame the composer before the first keystroke, once the status widget has handed over the TUI.
    if (editorFeatures) {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (lastCtx !== ctx) return;
        syncEditor();
        tui?.requestRender();
      }, 0);
      timers.add(timer);
    }
    refresh = () => {
      version++;
      host?.refresh();
      drawStatus();
      syncWorking();
      lastStatus = statusLine(model.snapshot(), terminalColumns());
      ctx.ui.setStatus?.("pi-ano", lastStatus);
    };
    // Streaming path: repaint only when the visible status text changes.
    refreshStatus = () => {
      const next = statusLine(model.snapshot(), terminalColumns());
      if (next === lastStatus) return;
      lastStatus = next;
      version++;
      syncWorking();
      ctx.ui.setStatus?.("pi-ano", next);
      tui?.requestRender();
    };
  };

  /** Puts the saved theme on Pi; a failure is reported, never thrown. */
  const applyTheme = async (ctx: ExtensionContext): Promise<void> => {
    try {
      const result = await themes.apply(ctx);
      if (result?.error) ctx.ui.notify(`Theme: ${result.error}`, result.ok ? "warning" : "error");
    } catch (cause) {
      ctx.ui.notify(`Theme: ${cause instanceof Error ? cause.message : String(cause)}`, "error");
    }
  };

  pi.on("session_start", (_event, ctx) => {
    config = readConfig();
    if (configError && !warned) {
      warned = true;
      ctx.ui.notify(`Ignoring bad ui config (${configError}); using defaults.`, "warning");
    }
    try {
      owner = registerOwner(pi, ctx.sessionManager.getSessionId(), createUiOwner(() => config, (next) => {
        const themeChanged = next.palette !== config.palette || next.appearance !== config.appearance;
        saveUiConfig(next);
        config = next;
        if (lastCtx) start(lastCtx);
        if (themeChanged && lastCtx) void applyTheme(lastCtx);
      }));
    } catch {
      owner = undefined;
    }
    try {
      start(ctx);
    } catch {
      host = undefined;
    }
  });

  pi.on("session_info_changed", () => refresh?.());
  pi.on("tool_execution_start", (event) => {
    const id = (event as { toolCallId?: string }).toolCallId ?? "tool";
    activity?.onToolStart(id);
    const name = (event as { toolName?: string }).toolName ?? "";
    const call = name ? mcpCall(name, (event as { args?: unknown }).args, () => pi.getAllTools?.() ?? []) : undefined;
    if (call) mcp.start(id, call.server, call.tool);
    refresh?.();
  });
  pi.on("tool_execution_end", (event) => {
    const id = (event as { toolCallId?: string }).toolCallId ?? "tool";
    activity?.onToolEnd(id);
    mcp.end(id);
    if (filesOn && TREE_TOOLS.has((event as { toolName?: string }).toolName ?? "")) gitFiles.refresh();
    refresh?.();
  });
  pi.on("agent_start", () => {
    activity?.onAgentStart();
    refresh?.();
  });
  pi.on("agent_settled", () => {
    thinking.stop();
    activity?.onSettled();
    mcp.reset();
    if (filesOn) gitFiles.refresh();
    refresh?.();
  });
  pi.on("message_start", (event) => {
    if (event.message?.role !== "assistant") return;
    tokenRate.startMessage();
    thinking.stop();
  });
  pi.on("message_update", (event) => {
    if (event.message?.role !== "assistant") return;
    const streamed = (event as { assistantMessageEvent?: { type?: unknown } }).assistantMessageEvent;
    thinking.observe(streamed, event.message as { content?: unknown });
    // the activity names what the model is doing right now
    if (typeof streamed?.type === "string") {
      if (streamed.type.startsWith("thinking_")) activity?.onThinking();
      else if (streamed.type.startsWith("text_")) activity?.onReply();
      else if (streamed.type.startsWith("toolcall_")) {
        const index = (streamed as { contentIndex?: unknown }).contentIndex;
        const block = typeof index === "number" ? (event.message as { content?: { name?: unknown }[] }).content?.[index] : undefined;
        activity?.onToolCall(typeof block?.name === "string" && block.name ? block.name : undefined);
      }
    }
    tokenRate.observePartial(estimateAssistantTokens(event.message as Parameters<typeof estimateAssistantTokens>[0]));
    refreshStatus?.();
  });
  pi.on("message_end", (event) => {
    if (event.message?.role !== "assistant") return;
    tokenRate.endMessage();
    thinking.stop();
    // context usage moves once a message lands
    refresh?.();
  });
  pi.on("input", (event, ctx) => {
    if (!images || ctx.mode !== "tui" || !config.imageTokens) return { action: "continue" as const };
    const result = images.transform(event.text, event.images ?? []);
    return result ? { action: "transform" as const, text: result.text, images: result.images } : { action: "continue" as const };
  });

  pi.on("session_shutdown", (_event, ctx) => {
    owner?.dispose();
    owner = undefined;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    host?.dispose();
    host = undefined;
    refresh = undefined;
    gitFiles.stop();
    filesOn = false;
    refreshStatus = undefined;
    controls?.dispose();
    controls = undefined;
    stopInput?.();
    stopInput = undefined;
    images?.dispose();
    images = undefined;
    editorFeatures?.dispose();
    editorFeatures = undefined;
    ctx.ui.setWidget?.("pi-ano-image-shelf", undefined);
    tokenRate.dispose();
    thinking.detach();
    unfooter?.();
    unfooter = undefined;
    mcp.reset();
    tui = undefined;
    themes.dispose();
    activity = undefined;
    diffButton = undefined;
    jobsButton = undefined;
    jobsText = undefined;
    statusLive = false;
    syncWorkingRow = undefined;
    ctx.ui.setWidget?.("pi-ano-status", undefined);
  });

  pi.registerCommand("ui", {
    description: "Show or change interface settings: side, width, mode, palette, theme, appearance",
    handler: async (args, ctx) => {
      const [key, value] = args.trim().split(/\s+/);
      if (key === "focus") {
        toggleFocus(ctx);
        return;
      }
      if (key === "panel") {
        const id = value as PanelId;
        if (!value || !Object.hasOwn(PANEL_TITLES, id)) {
          ctx.ui.notify(`unknown panel ${value ?? ""}; panels: ${Object.keys(PANEL_TITLES).join(", ")}`.replace("panel ;", "panel;"), "error");
          return;
        }
        togglePanel(id);
        ctx.ui.notify(`UI: ${PANEL_TITLES[id]} ${expanded.has(id) ? "expanded" : "collapsed"}`, "info");
        return;
      }
      if (key === "theme" && !value) {
        if (!disabled) await themes.browse(ctx);
        return;
      }
      try {
        const next = apply(config, key, value);
        const themeChanged = next.palette !== config.palette || next.appearance !== config.appearance;
        if (next !== config) {
          saveUiConfig(next);
          config = next;
          if (lastCtx) {
            try {
              start(lastCtx);
            } catch {
              host = undefined;
            }
          }
        }
        if (themeChanged && !disabled) await applyTheme(ctx);
        ctx.ui.notify(
          `UI: side ${config.side} · width ${config.width}% · mode ${config.mode} · palette ${config.palette} · appearance ${config.appearance} · pane ${config.pane}${key ? "" : ` · panels: ${focusShortcut ? SIDEBAR_FOCUS_KEY : "/ui focus"} or click a header, wheel scrolls`}`,
          "info",
        );
      } catch (cause) {
        ctx.ui.notify(cause instanceof Error ? cause.message : USAGE, "error");
      }
    },
  });
}
