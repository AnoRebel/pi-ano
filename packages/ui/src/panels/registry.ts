import type { PanelData } from "./stack.js";

export interface PanelContribution {
  id: string;
  title: string;
  render(width: number): string[];
  summary?: string;
  /** Hides finished items from this panel. `label` says what would go, or undefined when there is nothing. */
  clear?: { label(): string | undefined; run(): void };
}

export const PANEL_REGISTER_EVENT = "pi-ano:panel:register:v1";

export interface PanelRegisterRequest {
  version: number;
  sessionId: string;
  panel: PanelContribution;
  result?: { ok: true; dispose(): void; changed(): void } | { ok: false; error: Error };
}

export interface PanelRegistry {
  register(request: PanelRegisterRequest): NonNullable<PanelRegisterRequest["result"]>;
  list(sessionId: string): PanelContribution[];
  get(sessionId: string, id: string): PanelContribution | undefined;
  clear(sessionId?: string): void;
}

/** `onChange` fires when a session's panels are added, removed or report new data. */
export function createPanelRegistry(onChange: (sessionId: string) => void = () => {}): PanelRegistry {
  const sessions = new Map<string, Map<string, PanelContribution>>();
  const session = (sessionId: string): Map<string, PanelContribution> => {
    const existing = sessions.get(sessionId);
    if (existing) return existing;
    const created = new Map<string, PanelContribution>();
    sessions.set(sessionId, created);
    return created;
  };

  return {
    register(request) {
      if (request.version !== 1) return { ok: false, error: new Error(`unsupported panel contract version ${request.version}`) };
      const panels = session(request.sessionId);
      if (panels.has(request.panel.id)) return { ok: false, error: new Error(`panel ${request.panel.id} is already registered`) };
      panels.set(request.panel.id, request.panel);
      onChange(request.sessionId);
      return {
        ok: true,
        dispose() {
          if (panels.get(request.panel.id) !== request.panel) return;
          panels.delete(request.panel.id);
          onChange(request.sessionId);
        },
        changed() {
          if (panels.get(request.panel.id) === request.panel) onChange(request.sessionId);
        },
      };
    },
    list: (sessionId) => [...(sessions.get(sessionId)?.values() ?? [])],
    get: (sessionId, id) => sessions.get(sessionId)?.get(id),
    clear(sessionId) {
      if (sessionId === undefined) sessions.clear();
      else sessions.delete(sessionId);
    },
  };
}

export function registerPanel(
  pi: { events: { emit(event: string, payload: unknown): void } },
  sessionId: string,
  panel: PanelContribution,
): { dispose(): void; changed(): void } {
  const request: PanelRegisterRequest = { version: 1, sessionId, panel };
  pi.events.emit(PANEL_REGISTER_EVENT, request);
  if (!request.result) throw new Error("the pi-ano UI panel registry is not loaded");
  if (!request.result.ok) throw request.result.error;
  return { dispose: request.result.dispose, changed: request.result.changed };
}

/** A contribution whose summary and lines come from a live `PanelData` read. */
export function panelFromData(id: string, title: string, read: () => PanelData, clear?: PanelContribution["clear"]): PanelContribution {
  return {
    id,
    title,
    ...(clear ? { clear } : {}),
    get summary() {
      return read().summary;
    },
    render(width) {
      const data = read();
      const lines = data.available === false ? [data.unavailableReason ?? "not available"] : [...(data.lines ?? [])];
      return lines.map((line) => line.slice(0, Math.max(0, width)));
    },
  };
}

/** Sidebar data for a registered contribution. */
export function contributionData(panel: PanelContribution, width: number): PanelData {
  const lines = panel.render(width);
  const clear = panel.clear?.label();
  return { summary: panel.summary ?? lines[0] ?? "-", lines, ...(clear ? { clear } : {}) };
}
