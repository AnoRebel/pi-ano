import { visibleWidth } from "@earendil-works/pi-tui";
import { fitLine, truncateWithMarker, wrapCell } from "@anorebel/pi-ano-shared";

export const PANEL_TITLES = {
  activity: "ACTIVITY",
  context: "CONTEXT",
  todos: "TODOS",
  files: "FILES",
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
  "files",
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
  /** Inspector text per body line, when it says more than the line itself. */
  details?: readonly string[];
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

/** A spot in the stack: `item` -1 is the header (or a summary row), -2 the frame or overflow marker, 0+ a body line. */
export interface PanelSpot {
  id: PanelId;
  item: number;
}

export interface PanelStack {
  states(): PanelState[];
  toggle(id: PanelId): void;
  scroll(id: PanelId, delta: number): void;
  setVisible(id: PanelId, visible: boolean): void;
  /** `footer` is a short hint drawn into the last panel's bottom border when it fits. */
  render(data: Partial<Record<PanelId, PanelData>>, width: number, footer?: string): string[];
  /** The spot drawn on `row` of the last render. */
  hit(row: number): PanelSpot | undefined;
  /** True when the panel was expanded with more lines than fit in the last render. */
  overflowing(id: PanelId): boolean;
  /** Keyboard cursor; the render marks it and scrolls its panel to keep it in view. */
  cursor(): PanelSpot | undefined;
  setCursor(spot: PanelSpot | undefined): void;
  /** Moves the cursor through headers and the body lines of expanded panels (no wrap-around). */
  move(step: number): void;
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
  // From the last render: what each row shows, body line counts and overflow per panel.
  let rows: PanelSpot[] = [];
  const counts = new Map<PanelId, number>();
  const overflow = new Set<PanelId>();
  let cursor: PanelSpot | undefined;

  /** Headers plus the body lines of expanded panels, in screen order. */
  const spots = (): PanelSpot[] => {
    const list: PanelSpot[] = [];
    for (const entry of states.values()) {
      if (!entry.visible) continue;
      list.push({ id: entry.id, item: -1 });
      if (!entry.collapsed) for (let item = 0; item < (counts.get(entry.id) ?? 0); item++) list.push({ id: entry.id, item });
    }
    return list;
  };

  return {
    states: () => [...states.values()],
    toggle(id) {
      const entry = state(id);
      if (!entry) return;
      entry.collapsed = !entry.collapsed;
      if (entry.collapsed && cursor?.id === id) cursor = { id, item: -1 };
    },
    scroll(id, delta) {
      const entry = state(id);
      if (entry) entry.scroll = Math.max(0, entry.scroll + delta);
    },
    setVisible(id, visible) {
      const entry = state(id);
      if (entry) entry.visible = visible;
    },
    hit: (row) => rows[row],
    overflowing: (id) => overflow.has(id),
    cursor: () => cursor,
    setCursor(spot) {
      cursor = spot;
    },
    move(step) {
      const list = spots();
      if (list.length === 0) return;
      const at = cursor ? list.findIndex((spot) => spot.id === cursor!.id && spot.item === cursor!.item) : -1;
      const next = at < 0 ? (step < 0 ? list.length - 1 : 0) : Math.max(0, Math.min(list.length - 1, at + step));
      cursor = list[next];
    },
    render(data, width, footer) {
      if (width <= 0) return [];
      const lines: string[] = [];
      rows = [];
      overflow.clear();
      const push = (line: string, id: PanelId, item: number) => {
        lines.push(line);
        rows.push({ id, item });
      };

      for (const entry of states.values()) {
        if (!entry.visible) continue;
        const id = entry.id;
        const panel = data[id] ?? { summary: "-" };
        const header = cursor?.id === id && cursor.item === -1;
        // the cursor on a header swaps the space after the corner for a marker
        const title = `${header ? "┌▸" : "┌ "}${entry.title} ${"─".repeat(Math.max(0, width - entry.title.length - 4))}┐`;
        push(fitLine(border(title.slice(0, 2)) + accent(entry.title) + border(title.slice(2 + entry.title.length)), width), id, -1);

        if (entry.collapsed) {
          for (const row of wrapCell(panel.summary, Math.max(1, width - 2))) {
            push(fitLine(`${border("│")} ${muted(row)}`, width), id, -1);
          }
        } else {
          // The summary heads the body and counts against the panel's row budget.
          const summary = panel.available !== false && panel.summary && panel.summary !== "-" ? panel.summary : undefined;
          if (summary) push(fitLine(`${border("│")} ${muted(truncateWithMarker(summary, Math.max(1, width - 2)))}`, width), id, -1);
          const budget = Math.max(1, maxBodyRows - (summary ? 1 : 0));
          const unavailable = panel.available === false;
          const body = unavailable ? [panel.unavailableReason ?? "not available"] : [...(panel.lines ?? [])];
          counts.set(id, unavailable ? 0 : body.length);
          const overflowing = body.length > budget;
          if (overflowing) overflow.add(id);
          const visibleRows = overflowing ? Math.max(1, budget - 1) : budget;
          const maxScroll = Math.max(0, body.length - visibleRows);
          // a cursor past a shrunken list lands on its last line (or the header when empty)
          if (cursor?.id === id && cursor.item >= counts.get(id)!) cursor = { id, item: counts.get(id)! - 1 };
          const item = cursor?.id === id ? cursor.item : -1;
          if (item >= 0) entry.scroll = Math.max(Math.min(entry.scroll, item), item - visibleRows + 1);
          entry.scroll = Math.min(entry.scroll, maxScroll);
          const visible = body.slice(entry.scroll, entry.scroll + visibleRows);
          visible.forEach((line, offset) => {
            const index = entry.scroll + offset;
            wrapCell(line, Math.max(1, width - 2)).forEach((row, part) => {
              push(fitLine(`${border("│")}${index === item && part === 0 ? "›" : " "}${row}`, width), id, unavailable ? -2 : index);
            });
          });
          if (overflowing) push(truncateWithMarker(`${border("│")} ${muted(`… ${entry.scroll + visible.length}/${body.length}`)}`, width), id, -2);
        }

        push(fitLine(border(`└${"─".repeat(Math.max(0, width - 2))}┘`), width), id, -2);
      }

      // the hint replaces part of the last bottom border: └─ hint ──┘
      if (footer && lines.length > 0 && visibleWidth(footer) + 6 <= width) {
        const rest = Math.max(0, width - visibleWidth(footer) - 5);
        lines[lines.length - 1] = fitLine(`${border("└─ ")}${muted(footer)}${border(` ${"─".repeat(rest)}┘`)}`, width);
      }

      return lines;
    },
  };
}
