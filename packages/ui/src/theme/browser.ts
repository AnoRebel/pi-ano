// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * The live theme browser behind `/ui theme`: every catalog theme with its accent swatch. Moving
 * the cursor previews the theme as an unsaved instance (Pi saves only named `setTheme` calls);
 * Enter keeps it, Escape restores the theme that was showing before.
 */
import { SelectList, truncateToWidth, type Component, type SelectItem } from "@earendil-works/pi-tui";
import { THEME_CATALOG } from "./catalog.js";

export interface BrowserTheme {
  fg(role: string, text: string): string;
  bold?(text: string): string;
}

export const SYSTEM_THEME = "system";

const swatch = (hex: string): string => {
  const rgb = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `\x1b[38;2;${rgb.join(";")}m██\x1b[39m`;
};

/** System default, then every catalog theme; labels carry the accent swatch. */
export function browserItems(): SelectItem[] {
  return [
    { value: SYSTEM_THEME, label: "   System default", description: "Pi's colors from the terminal" },
    ...THEME_CATALOG.map((item) => ({ value: item.name, label: `${swatch(item.accent)} ${item.family} · ${item.label}`, description: item.appearance })),
  ];
}

const plain = (item: SelectItem): string => `${item.label} ${item.description ?? ""}`.replace(/\x1b\[[0-9;]*m/g, "").toLowerCase();

export interface ThemeBrowserOptions {
  theme: BrowserTheme;
  /** Visible list rows. */
  rows: number;
  initial: string | undefined;
  /** One line under the title, e.g. the appearance mode. */
  subtitle?: string;
  /** Shows a theme without saving; returns an error to display, or undefined. */
  preview(name: string): string | undefined;
  done(name: string | undefined): void;
  requestRender(): void;
}

export class ThemeBrowser implements Component {
  private readonly items = browserItems();
  private list!: SelectList;
  private query = "";
  private error = "";
  private closed = false;
  private readonly options: ThemeBrowserOptions;

  constructor(options: ThemeBrowserOptions) {
    this.options = options;
    this.rebuild(options.initial);
  }

  private rebuild(selected: string | undefined): void {
    const { theme } = this.options;
    const items = this.query ? this.items.filter((item) => plain(item).includes(this.query)) : this.items;
    this.list = new SelectList(items, Math.max(3, this.options.rows), {
      selectedPrefix: (text) => theme.fg("accent", text),
      selectedText: (text) => theme.fg("accent", text),
      description: (text) => theme.fg("muted", text),
      scrollInfo: (text) => theme.fg("dim", text),
      noMatch: (text) => theme.fg("muted", text),
    }, { minPrimaryColumnWidth: 30, maxPrimaryColumnWidth: 40 });
    this.list.setSelectedIndex(Math.max(0, items.findIndex((item) => item.value === selected)));
    this.list.onSelectionChange = (item) => {
      this.error = this.options.preview(item.value) ?? "";
    };
    this.list.onSelect = (item) => this.finish(this.error ? undefined : item.value);
    this.list.onCancel = () => this.finish(undefined);
  }

  private finish(name: string | undefined): void {
    if (this.closed) return;
    this.closed = true;
    this.options.done(name);
  }

  selected(): string | undefined {
    return this.list.getSelectedItem()?.value;
  }

  handleInput(data: string): void {
    if (this.closed) return;
    const typed = data.length === 1 && data >= " " && data !== "\x7f";
    if (typed || ((data === "\x7f" || data === "\b") && this.query)) {
      const current = this.selected();
      this.query = typed ? this.query + data.toLowerCase() : this.query.slice(0, -1);
      this.rebuild(current);
      const next = this.selected();
      if (next && next !== current) this.error = this.options.preview(next) ?? "";
    } else {
      this.list.handleInput(data);
    }
    this.options.requestRender();
  }

  render(width: number): string[] {
    const { theme } = this.options;
    const bold = (text: string) => (theme.bold ? theme.bold(text) : text);
    const sample = [
      `${theme.fg("accent", "accent")} ${theme.fg("text", "text")} ${theme.fg("muted", "muted")} ${theme.fg("dim", "dim")}`,
      `${theme.fg("success", "+ added")} ${theme.fg("error", "- removed")} ${theme.fg("warning", "! warning")} ${theme.fg("mdLink", "link")}`,
    ];
    const filter = this.query ? theme.fg("accent", `filter: ${this.query}`) : theme.fg("dim", "type to filter");
    const lines = [
      bold("Themes"),
      ...(this.options.subtitle ? [theme.fg("muted", this.options.subtitle)] : []),
      filter,
      ...this.list.render(width),
      "",
      ...sample,
      ...(this.error ? [theme.fg("error", `✕ ${this.error}`)] : []),
      theme.fg("dim", "↑↓ preview · enter keeps · esc restores"),
    ];
    return lines.map((line) => truncateToWidth(line, Math.max(1, width)));
  }

  invalidate(): void {
    this.list.invalidate();
  }
}
