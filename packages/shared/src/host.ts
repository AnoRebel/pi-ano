export type HostName = "pi" | "pi-bolt" | "unknown";

export type HostFallback = "no-ui" | "overlays" | "widgets" | "surfaces" | "mouse" | "events";

/** Structural subset of an extension context, so probes need no full host object. */
export interface HostProbeInput {
  mode: string;
  hasUI: boolean;
  ui?: Record<string, unknown>;
  events?: { on?: unknown; emit?: unknown };
  env?: Record<string, string | undefined>;
}

export interface HostCapabilities {
  host: HostName;
  version: string;
  mode: string;
  hasUI: boolean;
  headless: boolean;
  surfaces: { header: boolean; footer: boolean; editor: boolean };
  widgets: boolean;
  overlays: boolean;
  mouse: boolean;
  events: boolean;
  /** "unknown" means the event bus exists; the RPC is pinged when a view opens. */
  subagents: "unknown" | "unavailable";
  fallbacks: HostFallback[];
}

const isFunction = (value: unknown): boolean => typeof value === "function";

/**
 * Detects capabilities instead of comparing versions: Pi 1.7 (Pi-Bolt 1.4) and
 * Pi 1.8 differ in what they expose, and a missing capability chooses a fallback.
 */
export function probeHost(input: HostProbeInput): HostCapabilities {
  const env = input.env ?? {};
  const ui = input.ui ?? {};
  const headless = !input.hasUI;
  const version = env.PI_CODING_AGENT_VERSION?.trim() || "unknown";
  const host: HostName = env.PIBOLT_HOME || env.PIBOLT_VARIANT ? "pi-bolt" : version === "unknown" ? "unknown" : "pi";

  const overlays = !headless && isFunction(ui.custom);
  const widgets = !headless && isFunction(ui.setWidget);
  const surfaces = {
    header: !headless && isFunction(ui.setHeader),
    footer: !headless && isFunction(ui.setFooter),
    editor: !headless && isFunction(ui.setEditorComponent),
  };
  const events = isFunction(input.events?.on) && isFunction(input.events?.emit);
  // Pi routes mouse events to components in tui fullscreen mode only.
  const mouse = !headless && input.mode === "tui";

  const fallbacks: HostFallback[] = [];
  if (headless) fallbacks.push("no-ui");
  if (!overlays) fallbacks.push("overlays");
  if (!widgets) fallbacks.push("widgets");
  if (!surfaces.header || !surfaces.footer || !surfaces.editor) fallbacks.push("surfaces");
  if (!mouse) fallbacks.push("mouse");
  if (!events) fallbacks.push("events");

  return {
    host,
    version,
    mode: input.mode,
    hasUI: input.hasUI,
    headless,
    surfaces,
    widgets,
    overlays,
    mouse,
    events,
    subagents: events ? "unknown" : "unavailable",
    fallbacks,
  };
}
