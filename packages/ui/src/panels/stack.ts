import { fitLine, truncateWithMarker, wrapCell } from "@anorebel/pi-ano-shared";

export const PANEL_TITLES = {
  activity: "ACTIVITY",
  context: "CONTEXT",
  todos: "TODOS",
  workspace: "WORKSPACE",
  usage: "USAGE",
  subagents: "SUBAGENTS",
  tools: "TOOLS",
  alerts: "ALERTS",
  diagnostics: "DIAGNOSTICS",
} as const;

export type PanelId = keyof typeof PANEL_TITLES;

export const PANEL_ORDER: readonly PanelId[] = [
  "activity",
  "context",
  "todos",
  "subagents",
  "tools",
  "workspace",
  "usage",
  "alerts",
  "diagnostics",
];

export interface PanelData {
  summary: string;
  lines?: readonly string[];
  available?: boolean;
  unavailableReason?: string;
}

export interface PanelState {
  id: PanelId;
  title: string;
  collapsed: boolean;
  visible: boolean;
  scroll: number;
}

export interface PanelTheme {
  fg(role: string, text: string): string;
}

export interface PanelStackOptions {
  panels?: readonly PanelId[];
  /** Panels that start expanded (body rows under the summary); the rest show only the summary. */
  expanded?: readonly PanelId[];
  maxBodyRows?: number;
  theme?: PanelTheme;
}

export interface PanelStack {
  states(): PanelState[];
  toggle(id: PanelId): void;
  scroll(id: PanelId, delta: number): void;
  setVisible(id: PanelId, visible: boolean): void;
  render(data: Partial<Record<PanelId, PanelData>>, width: number): string[];
}

/** Atelier-style panel stack: complete frames, compact summaries, per-panel scrolling. */
export function createPanelStack(options: PanelStackOptions = {}): PanelStack {
  const maxBodyRows = options.maxBodyRows ?? 6;
  const theme = options.theme;
  const border = (text: string): string => (theme ? theme.fg("border", text) : text);
  const accent = (text: string): string => (theme ? theme.fg("accent", text) : text);
  const muted = (text: string): string => (theme ? theme.fg("muted", text) : text);
  const states = new Map<PanelId, PanelState>();
  for (const id of options.panels ?? PANEL_ORDER) {
    states.set(id, { id, title: PANEL_TITLES[id], collapsed: !options.expanded?.includes(id), visible: true, scroll: 0 });
  }

  const state = (id: PanelId): PanelState | undefined => states.get(id);

  return {
    states: () => [...states.values()],
    toggle(id) {
      const entry = state(id);
      if (entry) entry.collapsed = !entry.collapsed;
    },
    scroll(id, delta) {
      const entry = state(id);
      if (entry) entry.scroll = Math.max(0, entry.scroll + delta);
    },
    setVisible(id, visible) {
      const entry = state(id);
      if (entry) entry.visible = visible;
    },
    render(data, width) {
      if (width <= 0) return [];
      const lines: string[] = [];

      for (const entry of states.values()) {
        if (!entry.visible) continue;
        const panel = data[entry.id] ?? { summary: "-" };
        const title = `┌ ${entry.title} ${"─".repeat(Math.max(0, width - entry.title.length - 4))}┐`;
        lines.push(fitLine(border(title.slice(0, 2)) + accent(entry.title) + border(title.slice(2 + entry.title.length)), width));

        if (entry.collapsed) {
          for (const row of wrapCell(panel.summary, Math.max(1, width - 2))) {
            lines.push(fitLine(`${border("│")} ${muted(row)}`, width));
          }
        } else {
          // The summary heads the body and counts against the panel's row budget.
          const summary = panel.available !== false && panel.summary && panel.summary !== "-" ? panel.summary : undefined;
          if (summary) lines.push(fitLine(`${border("│")} ${muted(truncateWithMarker(summary, Math.max(1, width - 2)))}`, width));
          const budget = Math.max(1, maxBodyRows - (summary ? 1 : 0));
          const body = panel.available === false
            ? [panel.unavailableReason ?? "not available"]
            : [...(panel.lines ?? [])];
          const overflowing = body.length > budget;
          const visibleRows = overflowing ? Math.max(1, budget - 1) : budget;
          const maxScroll = Math.max(0, body.length - visibleRows);
          entry.scroll = Math.min(entry.scroll, maxScroll);
          const visible = body.slice(entry.scroll, entry.scroll + visibleRows);
          for (const line of visible) {
            for (const row of wrapCell(line, Math.max(1, width - 2))) {
              lines.push(fitLine(`${border("│")} ${row}`, width));
            }
          }
          if (overflowing) lines.push(truncateWithMarker(`${border("│")} ${muted(`… ${entry.scroll + visible.length}/${body.length}`)}`, width));
        }

        lines.push(fitLine(border(`└${"─".repeat(Math.max(0, width - 2))}┘`), width));
      }

      return lines;
    },
  };
}
