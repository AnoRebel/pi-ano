import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { registerOwner, type RegisteredOwner } from "@anorebel/pi-ano-shared";
import { DEFAULT_UI_CONFIG, loadUiConfig, parseUiConfig, saveUiConfig, type UiConfig } from "./config.js";
import { startUiHost, type UiHost } from "./host.js";
import { resolveMode } from "./modes.js";
import { mountColumnLease } from "./pane/lease.js";
import { createPanelStack, PANEL_ORDER, PANEL_TITLES, type PanelId } from "./panels/stack.js";
import { contextPanel, subagentsPanel, todosPanel, toolsPanel, workspacePanel } from "./panels/data.js";
import { contributionData, createPanelRegistry, PANEL_REGISTER_EVENT, type PanelRegisterRequest } from "./panels/registry.js";
import { createActivity, renderActivity } from "./status.js";
import { visibleWidth } from "@earendil-works/pi-tui";
import { truncateWithMarker } from "@anorebel/pi-ano-shared";
import { createUiOwner } from "./settings.js";
import { resolveTheme } from "./theme/palettes.js";

const USAGE = "Use /ui side left|right · /ui width 15-40 · /ui mode auto|full|focused|wide · /ui palette <name> · /ui pane widget|column · /ui panel <name>";

/** Panels that list items start expanded; the rest show one summary line. `/ui panel` toggles. */
const LIST_PANELS: readonly PanelId[] = ["todos", "subagents", "diagnostics"];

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
  if (key === "palette") {
    if (!value) throw new Error(USAGE);
    return parseUiConfig({ ...config, palette: value });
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
  let owner: RegisteredOwner | undefined;
  let host: UiHost | undefined;
  let refresh: (() => void) | undefined;
  // Listen from factory time: panel extensions register on their own session_start,
  // which may run before or after ours.
  const panels = createPanelRegistry(() => refresh?.());
  pi.events.on(PANEL_REGISTER_EVENT, (request) => {
    const value = request as PanelRegisterRequest;
    value.result = panels.register(value);
  });

  let activity: ReturnType<typeof createActivity> | undefined;
  let lastCtx: ExtensionContext | undefined;
  const expanded = new Set<PanelId>(LIST_PANELS);
  let stack: ReturnType<typeof createPanelStack> | undefined;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const start = (ctx: ExtensionContext): void => {
    lastCtx = ctx;
    if (disabled) return;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    host?.dispose();
    host = undefined;
    const model = createActivity();
    activity = model;
    const panelStack = createPanelStack({ panels: PANEL_ORDER, expanded: [...expanded], theme: resolveTheme(ctx.ui.theme, config.palette) });
    const data = (width = terminalColumns()) => {
      const usage = typeof ctx.getContextUsage === "function" ? ctx.getContextUsage() : undefined;
      const percent = usage && typeof usage.percent === "number" ? usage.percent : 0;
      const used = usage?.tokens ? `${Math.round(usage.tokens / 1000)}k` : "—";
      const total = usage?.contextWindow ? `${Math.round(usage.contextWindow / 1000)}k` : "—";
      const sessionId = ctx.sessionManager.getSessionId();
      const contributed = (id: string) => {
        const panel = panels.get(sessionId, id);
        return panel ? contributionData(panel, Math.max(1, width - 2)) : undefined;
      };
      const diagnostics = contributed("diagnostics");
      panelStack.setVisible("diagnostics", diagnostics !== undefined);
      return {
        activity: { summary: renderActivity(model.snapshot(), width), lines: [renderActivity(model.snapshot(), width)] },
        context: contextPanel(percent, used, total),
        todos: contributed("todos") ?? todosPanel([]),
        subagents: contributed("subagents") ?? subagentsPanel([]),
        ...(diagnostics ? { diagnostics } : {}),
        tools: toolsPanel(pi.getActiveTools?.() ?? [], pi.getAllTools?.().length ?? 0),
        workspace: workspacePanel(ctx.cwd),
      };
    };
    stack = panelStack;
    const sidebar = (width: number) => panelStack.render(data(width), width);
    const columns = process.stdout.columns ?? 120;
    const mode = resolveMode({ columns, configured: config.mode });
    const percent = mode === "wide" ? 40 : config.width;
    if (mode === "focused") {
      ctx.ui.setStatus?.("pi-ano", renderActivity(model.snapshot(), terminalColumns()));
      host = { mode: "none", refresh: () => {}, dispose: () => ctx.ui.setStatus?.("pi-ano", undefined) };
    } else if (config.pane === "column" && typeof ctx.ui.custom === "function") {
      // Defer the persistent overlay by one tick so session_start can finish even on
      // hosts that block on overlay creation during startup.
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (lastCtx !== ctx) return;
        try {
          const lease = mountColumnLease({ ui: ctx.ui, side: config.side, percent, sidebar });
          ctx.ui.setStatus?.("pi-ano", renderActivity(model.snapshot(), terminalColumns()));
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
          status: () => renderActivity(model.snapshot(), terminalColumns()),
        },
      );
    }
    const drawStatus = (): void => {
      ctx.ui.setWidget?.("pi-ano-status", () => ({
        render: (width: number) => {
          const safe = Math.max(1, width);
          const left = renderActivity(model.snapshot(), safe);
          const right = "/settings-hub · /ui";
          const gap = safe - visibleWidth(left) - visibleWidth(right);
          return [gap >= 1 ? `${left}${" ".repeat(gap)}${right}` : truncateWithMarker(`${left} · ${right}`, safe)];
        },
        invalidate() {},
      }) as never);
    };
    drawStatus();
    refresh = () => {
      host?.refresh();
      drawStatus();
      ctx.ui.setStatus?.("pi-ano", renderActivity(model.snapshot(), terminalColumns()));
    };
  };

  pi.on("session_start", (_event, ctx) => {
    config = readConfig();
    if (configError && !warned) {
      warned = true;
      ctx.ui.notify(`Ignoring bad ui config (${configError}); using defaults.`, "warning");
    }
    try {
      owner = registerOwner(pi, ctx.sessionManager.getSessionId(), createUiOwner(() => config, (next) => {
        saveUiConfig(next);
        config = next;
        if (lastCtx) start(lastCtx);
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

  pi.on("tool_execution_start", (event) => {
    activity?.onToolStart((event as { toolCallId?: string }).toolCallId ?? "tool");
    refresh?.();
  });
  pi.on("tool_execution_end", (event) => {
    activity?.onToolEnd((event as { toolCallId?: string }).toolCallId ?? "tool");
    refresh?.();
  });
  pi.on("agent_start", () => {
    activity?.onAgentStart();
    refresh?.();
  });
  pi.on("agent_settled", () => {
    activity?.onSettled();
    refresh?.();
  });

  pi.on("session_shutdown", (_event, ctx) => {
    owner?.dispose();
    owner = undefined;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    host?.dispose();
    host = undefined;
    refresh = undefined;
    activity = undefined;
    ctx.ui.setWidget?.("pi-ano-status", undefined);
  });

  pi.registerCommand("ui", {
    description: "Show or change interface settings: side, width, mode, palette",
    handler: async (args, ctx) => {
      const [key, value] = args.trim().split(/\s+/);
      if (key === "panel") {
        const id = value as PanelId;
        if (!value || !Object.hasOwn(PANEL_TITLES, id)) {
          ctx.ui.notify(`unknown panel ${value ?? ""}; panels: ${Object.keys(PANEL_TITLES).join(", ")}`.replace("panel ;", "panel;"), "error");
          return;
        }
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
        stack?.toggle(id);
        refresh?.();
        ctx.ui.notify(`UI: ${PANEL_TITLES[id]} ${expanded.has(id) ? "expanded" : "collapsed"}`, "info");
        return;
      }
      try {
        const next = apply(config, key, value);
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
        ctx.ui.notify(
          `UI: side ${config.side} · width ${config.width}% · mode ${config.mode} · palette ${config.palette} · pane ${config.pane}`,
          "info",
        );
      } catch (cause) {
        ctx.ui.notify(cause instanceof Error ? cause.message : USAGE, "error");
      }
    },
  });
}
