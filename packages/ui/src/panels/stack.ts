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
  jobs: "JOBS",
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
  "jobs",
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
  /** Text of the clear row under the lines ("clear 3 finished"); absent when nothing can be cleared. */
  clear?: string;
}

/** `PanelSpot.item` of a panel's clear row. */
export const CLEAR_ITEM = -3;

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

/** Body rows an expanded panel shows before it scrolls (the summary counts when it is not on the header). */
export const MAX_BODY_ROWS = 6;

/** `slate`: plain section headers beside one thin rail; `boxed`: a complete frame per panel. */
export const SIDEBAR_STYLES = ["slate", "boxed"] as const;
export type SidebarStyle = (typeof SIDEBAR_STYLES)[number];

export interface PanelStackOptions {
  panels?: readonly PanelId[];
  /** Panels that start expanded (body rows under the summary); the rest show only the summary. */
  expanded?: readonly PanelId[];
  maxBodyRows?: number;
  theme?: PanelTheme;
  style?: SidebarStyle;
  /** Which screen edge the sidebar sits on; the slate rail goes on its inner edge (the drag handle). */
  side?: "left" | "right";
}

/** A spot in the stack: `item` -1 is the header (or a summary row), -2 chrome (frame, gap, overflow marker), -3 the clear row, 0+ a body line. */
export interface PanelSpot {
  id: PanelId;
  item: number;
}

export interface PanelStack {
  states(): PanelState[];
  toggle(id: PanelId): void;
  scroll(id: PanelId, delta: number): void;
  setVisible(id: PanelId, visible: boolean): void;
  /** `footer` is a short hint: in the last bottom border (boxed) or a row under the panels (slate), when it fits. */
  render(data: Partial<Record<PanelId, PanelData>>, width: number, footer?: string): string[];
  /** Columns a body line gets at this sidebar width (wider lines wrap). */
  bodyWidth(width: number): number;
  /** A row with no content, for padding the column below the panels (keeps the slate rail going). */
  blank(width: number): string;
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

/**
 * Panel stack with compact summaries and per-panel scrolling. The slate style (default) draws each
 * panel as a plain header row (chevron, title, summary on the right) with its lines indented below,
 * a blank row between panels and one thin rail on the inner edge; boxed draws a complete frame per panel.
 */
export function createPanelStack(options: PanelStackOptions = {}): PanelStack {
  const maxBodyRows = options.maxBodyRows ?? MAX_BODY_ROWS;
  const theme = options.theme;
  const slate = (options.style ?? "slate") === "slate";
  const left = options.side === "left";
  const border = (text: string): string => (theme ? theme.fg("border", text) : text);
  const accent = (text: string): string => (theme ? theme.fg("accent", text) : text);
  const muted = (text: string): string => (theme ? theme.fg("muted", text) : text);
  const bold = (text: string): string => (theme ? `\x1b[1m${text}\x1b[22m` : text);
  const states = new Map<PanelId, PanelState>();
  for (const id of options.panels ?? PANEL_ORDER) {
    states.set(id, { id, title: PANEL_TITLES[id], collapsed: !options.expanded?.includes(id), visible: true, scroll: 0 });
  }

  const state = (id: PanelId): PanelState | undefined => states.get(id);
  // From the last render: what each row shows, body line counts and overflow per panel.
  let rows: PanelSpot[] = [];
  const counts = new Map<PanelId, number>();
  const overflow = new Set<PanelId>();
  const clears = new Set<PanelId>();
  let cursor: PanelSpot | undefined;

  /** Headers plus the body lines of expanded panels, in screen order. */
  const spots = (): PanelSpot[] => {
    const list: PanelSpot[] = [];
    for (const entry of states.values()) {
      if (!entry.visible) continue;
      list.push({ id: entry.id, item: -1 });
      if (!entry.collapsed) for (let item = 0; item < (counts.get(entry.id) ?? 0); item++) list.push({ id: entry.id, item });
      if (!entry.collapsed && clears.has(entry.id)) list.push({ id: entry.id, item: CLEAR_ITEM });
    }
    return list;
  };

  // slate: rail on the inner edge, a cursor gutter, the content, one space on the outer side
  const bodyWidth = (width: number): number => Math.max(1, slate ? width - 5 : width - 2);
  const railRow = (content: string, width: number): string => {
    if (width < 3) return fitLine(border("│"), width);
    const inner = fitLine(content, width - 2);
    return left ? `${inner} ${border("│")}` : `${border("│")}${inner} `;
  };
  /** A content row; `marked` puts the cursor marker in front of it. */
  const line = (text: string, marked: boolean, width: number): string =>
    slate
      ? railRow(`${marked ? accent("›") : " "}  ${text}`, width)
      : fitLine(`${border("│")}${marked ? "›" : " "}${text}`, width);
  const usable = (summary: string | undefined): summary is string => Boolean(summary) && summary !== "-";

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
    bodyWidth,
    blank: (width) => (slate ? railRow("", width) : " ".repeat(Math.max(0, width))),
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
      clears.clear();
      const push = (text: string, id: PanelId, item: number) => {
        lines.push(text);
        rows.push({ id, item });
      };
      const text = bodyWidth(width);
      let previous: PanelId | undefined;

      for (const entry of states.values()) {
        if (!entry.visible) continue;
        const id = entry.id;
        const panel = data[id] ?? { summary: "-" };
        if (panel.clear) clears.add(id);
        else if (cursor?.id === id && cursor.item === CLEAR_ITEM) cursor = { id, item: -1 };
        const header = cursor?.id === id && cursor.item === -1;
        // the summary rides on the slate header when it fits beside the title
        let summaryOnHeader = false;
        if (slate) {
          if (previous) push(railRow("", width), previous, -2);
          const title = `${muted(entry.collapsed ? "▸" : "▾")} ${bold(accent(entry.title))}`;
          const room = width - 3;
          const status = usable(panel.summary) && panel.available !== false ? panel.summary : undefined;
          const gap = status ? room - visibleWidth(title) - visibleWidth(status) : -1;
          summaryOnHeader = status !== undefined && gap >= 2;
          const content = summaryOnHeader ? `${title}${" ".repeat(gap)}${muted(status!)}` : title;
          push(railRow(`${header ? accent("›") : " "}${content}`, width), id, -1);
        } else {
          // the cursor on a header swaps the space after the corner for a marker
          const title = `${header ? "┌▸" : "┌ "}${entry.title} ${"─".repeat(Math.max(0, width - entry.title.length - 4))}┐`;
          push(fitLine(border(title.slice(0, 2)) + accent(entry.title) + border(title.slice(2 + entry.title.length)), width), id, -1);
        }
        previous = id;

        if (entry.collapsed) {
          if (!summaryOnHeader && (!slate || usable(panel.summary))) {
            for (const row of wrapCell(panel.summary, text)) push(line(muted(row), false, width), id, -1);
          }
        } else {
          // The summary heads the body and counts against the panel's row budget.
          const summary = !summaryOnHeader && panel.available !== false && usable(panel.summary) ? panel.summary : undefined;
          if (summary) for (const row of wrapCell(summary, text)) push(line(muted(row), false, width), id, -1);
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
          visible.forEach((row, offset) => {
            const index = entry.scroll + offset;
            wrapCell(row, text).forEach((part, at) => {
              push(line(unavailable && slate ? muted(part) : part, index === item && at === 0, width), id, unavailable ? -2 : index);
            });
          });
          if (overflowing) {
            const more = muted(`… ${entry.scroll + visible.length}/${body.length}`);
            push(slate ? line(more, false, width) : truncateWithMarker(`${border("│")} ${more}`, width), id, -2);
          }
          if (panel.clear) push(line(muted(`✕ ${panel.clear}`), cursor?.id === id && cursor.item === CLEAR_ITEM, width), id, CLEAR_ITEM);
        }

        if (!slate) push(fitLine(border(`└${"─".repeat(Math.max(0, width - 2))}┘`), width), id, -2);
      }

      if (footer && previous && visibleWidth(footer) + 6 <= width) {
        if (slate) {
          // a quiet row under the panels, flush with the outer edge
          push(railRow(`${" ".repeat(Math.max(0, width - 2 - visibleWidth(footer)))}${muted(footer)}`, width), previous, -2);
        } else {
          // the hint replaces part of the last bottom border: └─ hint ──┘
          const rest = Math.max(0, width - visibleWidth(footer) - 5);
          lines[lines.length - 1] = fitLine(`${border("└─ ")}${muted(footer)}${border(` ${"─".repeat(rest)}┘`)}`, width);
        }
      }

      return lines;
    },
  };
}
