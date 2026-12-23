import { Input, ScrollView, matchesKey, sliceByColumn, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type Focusable, type TuiMouseEvent, type TuiMouseEventResult } from '@earendil-works/pi-tui';
import type { SettingsChoice } from '@anorebel/pi-ano-shared';
import { HUB_TABS, type HubRow, type HubTab, type RowValue } from './contracts.js';
import type { HubState } from './state.js';
import { computeHubLayout, type HubRect } from './layout.js';
import type { ThemeLike } from './contracts.js';
import { createInputEditor, createPicker, type EditorHit, type FieldEditor } from './editors.js';

export type HubAction = 'save' | 'undo' | 'defaults' | 'close' | 'handoff' | 'reload';
export interface SettingsHubViewOptions {
  state: HubState;
  tabs: readonly HubTab[];
  getViewport(): { width: number; height: number };
  getTheme(): ThemeLike & { bg?(color: 'selectedBg', text: string): string; underline?(text: string): string };
  /** Cached owner metadata + local drafts only; never fetch owners or files from render. */
  getRows(tab: HubTab): HubRow[];
  isSaving(tab: HubTab): boolean;
  requestRender(): void;
  /** Every value change and every `action` row (value = the row's value) goes through here. */
  onChange(row: HubRow, value: RowValue): void;
  onAction(action: HubAction, command?: string): void;
  getNotice?(): string;
  /** Shows a one-line notice: read-only rows and unavailable rows explain themselves here. */
  notify?(text: string): void;
  /** Model rows list these (grouped by provider). */
  getModelChoices?(): SettingsChoice[];
  /** Owner tabs apply immediately; Undo is offered while the last change can be reverted. */
  canUndo?(tab: HubTab): boolean;
  /** A ↻ change was made: the footer says so and Ctrl+R (or the Reload button) reloads Pi. */
  reloadPending?(): boolean;
}
type Item = HubRow & { action?: HubAction | 'details' };
type Line = { item: Item } | { group: string };
type Hit = HubRect & ({ kind: 'row'; item: Item } | { kind: 'tab'; tab: HubTab } | { kind: 'section'; group: string } | { kind: 'search' } | { kind: 'editor'; index: number; part: EditorHit['part'] });

/** The value column: the value plus a mark of what Enter does. */
export function rowDisplay(row: HubRow): string {
  const label = row.choices?.find(choice => choice.value === row.value)?.label;
  const text = Array.isArray(row.value)
    ? (row.value.length ? row.value.map(value => row.choices?.find(choice => choice.value === value)?.label ?? value).join(row.ordered ? ' → ' : ', ') : 'none')
    : label ?? (typeof row.value === 'boolean' ? (row.value ? 'On' : 'Off') : String(row.value));
  switch (row.kind) {
    case 'toggle': return `${row.value ? '[x]' : '[ ]'} ${text}`;
    case 'choice': case 'model': return `${text || 'Off'} ▾`;
    case 'text': case 'number': case 'secret': return `${text} ✎`;
    case 'list': return `${text} ›`;
    case 'action': return `▶ ${text}`;
    case 'handoff': return `${text} ↗`;
    default: return text;
  }
}
const EDITS = new Set(['toggle', 'choice', 'model', 'text', 'number', 'secret', 'list', 'action', 'handoff']);
const labels: Record<HubTab, string> = { general: 'General', appearance: 'Appearance', ask: 'Ask', search: 'Search', automode: 'Automode', subagents: 'Subagents', mcp: 'MCP', jobs: 'Jobs', sessions: 'Sessions', memory: 'Memory', models: 'Models', tools: 'Tools & safety', helpers: 'Helpers' };
const icons: Record<HubTab, string> = { general: '⚙', appearance: '◈', ask: '?', search: '⌕', automode: '⚿', subagents: '⑂', mcp: '⇄', jobs: '▦', sessions: '⧉', memory: '☾', models: '◇', tools: '⚒', helpers: '✧' };
/** Pads or clips to exactly `width` columns; text that already fits skips the grapheme walk of truncateToWidth. */
const fit = (text: string, width: number, known = visibleWidth(text)): string => {
  if (width <= 0) return '';
  if (known <= width) return text + ' '.repeat(width - known);
  const clipped = truncateToWidth(text, width, '');
  return clipped + ' '.repeat(Math.max(0, width - visibleWidth(clipped)));
};
const sliceWithWidth = (text: string, from: number, size: number) => { const cut = sliceByColumn(text, from, size); return { text: cut, width: visibleWidth(cut) }; };
const inside = (rect: HubRect, x: number, y: number): boolean => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
const rowLabel = (row: Item): string => row.label.replace(/^(Footer|Panel) · /, '') + (row.reload ? ' ↻' : '');

/** The widest run of tabs around `current` that fits with a 2-column arrow gutter each side; undefined if fewer than two fit. */
export function tabWindow(texts: readonly string[], current: number, width: number): [number, number] | undefined {
  if (current < 0) return undefined;
  const size = (i: number): number => visibleWidth(texts[i]!);
  let first = current, last = current, used = 4 + size(current);
  for (let grew = true; grew;) {
    grew = false;
    for (const side of [1, -1] as const) {
      const next = side === 1 ? last + 1 : first - 1;
      if (next < 0 || next >= texts.length || used + 2 + size(next) > width) continue;
      used += 2 + size(next); if (side === 1) last = next; else first = next; grew = true;
    }
  }
  return last > first ? [first, last] : undefined;
}

export function createSettingsHubView(options: SettingsHubViewOptions): Component & Focusable {
  const { state } = options;
  const tabs = options.tabs ?? HUB_TABS;
  const search = new Input({ prompt: '/ ', placeholder: 'Filter settings' });
  let focused = false, editingSearch = false, details = false, hover = '', reveal = true;
  let editor: { field: FieldEditor; row: Item; tab: HubTab } | undefined;
  const notify = (text: string): void => { options.notify?.(text); };
  // `frame` + `lines` is the frame cache: a render whose inputs all match `frame` returns `lines` as they are.
  let last: { key: string; layout: ReturnType<typeof computeHubLayout>; hits: Hit[]; help: HubRect; search?: HubRect; frame?: string; theme?: object; lines?: string[] } | undefined;
  const viewportKey = (): string => { const size = options.getViewport(); return `${size.width}:${size.height}`; };
  const request = (): void => { last = undefined; options.requestRender(); };
  const makeScroll = () => {
    const content = { lines: [] as string[], render: (): string[] => content.lines, invalidate() {} };
    return { content, scroll: new ScrollView(content, { scrollbar: 'hidden', follow: 'none' }) };
  };
  const lists = new Map(tabs.map(tab => [tab, makeScroll()]));
  const helps = new Map(tabs.map(tab => [tab, makeScroll()]));
  const lastSetting = new Map<HubTab, Item>();
  const list = () => lists.get(state.tab)!.scroll;
  const help = () => helps.get(state.tab)!.scroll;
  const empty: Item = { id: 'empty', label: 'No matching settings', group: '', scope: 'Owner', kind: 'readonly', value: '', help: 'Try another filter. Actions remain available.' };
  const dataRows = (): Item[] => {
    const query = state.query[state.tab].trim().toLocaleLowerCase(), all = options.getRows(state.tab);
    const rows = query ? all.filter(row => `${row.label} ${row.group}`.toLocaleLowerCase().includes(query)) : all;
    return rows.length ? rows : [empty];
  };
  const actions = (): Item[] => {
    const tab = state.tab, editable = tab === 'general';
    const make = (action: Item['action'], label: string, disabled = false, help = label): Item => ({ id: `action:${action}`, label, group: 'Actions', scope: editable ? 'User' : 'Owner',
      kind: 'readonly', value: '', help: action === 'details' ? 'Read the selected setting help on very short screens; Escape returns.' : help,
      action, unavailable: disabled || options.isSaving(tab) ? (editable ? 'Nothing to do: no pending changes (or a save is running).' : 'Nothing to undo yet.') : undefined });
    const size = options.getViewport();
    return [
      ...(editable ? [make('save', 'Save user defaults', !state.isDirty(tab)), make('undo', 'Undo', !state.isDirty(tab)), make('defaults', 'Default')]
        : options.canUndo ? [make('undo', 'Undo', !options.canUndo(tab), 'Reverts the last change made on this tab.')] : []),
      ...(options.reloadPending?.() ? [make('reload', 'Reload now', false, 'Reloads Pi so the ↻ changes take effect (same as /reload).')] : []),
      ...(computeHubLayout(size.width, size.height, editingSearch).help.height ? [] : [make('details', 'Details')]), make('close', 'Close'),
    ];
  };
  const collect = (rows = dataRows()) => {
    const buttons = actions(), all = [...rows, ...buttons];
    if (!all.some(row => row.id === state.focus[state.tab])) { state.focus[state.tab] = all[0]!.id; reveal = true; }
    return { buttons, all };
  };
  const items = (): Item[] => collect().all;
  const selected = (): Item => {
    const all = items(), row = all.find(row => row.id === state.focus[state.tab])!;
    if (!row.action) lastSetting.set(state.tab, row);
    return row;
  };
  const groups = (rows = dataRows()): string[] => [...new Set(rows.map(row => row.group).filter(Boolean))];
  const switchTab = (tab: HubTab): void => {
    state.tab = tab; editor = undefined; search.setValue(state.query[tab]); editingSearch = false; search.focused = false; details = false; hover = ''; reveal = false; request();
  };
  const stepTab = (delta: number): void => {
    const index = tabs.indexOf(state.tab);
    if (index < 0) { switchTab(tabs[0] as HubTab); return; }
    switchTab(tabs[(index + delta + tabs.length) % tabs.length] as HubTab);
  };
  const jumpGroup = (group: string): void => {
    const row = dataRows().find(row => row.group === group);
    if (row) { state.focus[state.tab] = row.id; details = false; reveal = true; request(); }
  };
  const stepGroup = (direction: -1 | 1): void => {
    const all = groups(), current = selected();
    jumpGroup(all[Math.max(0, Math.min(all.length - 1, all.indexOf(current.group) + direction))]!);
  };
  const open = (item: Item, field: FieldEditor): void => { editor = { field, row: item, tab: state.tab }; field.focused = focused; request(); };
  const close = (): void => { editor = undefined; request(); };
  const commit = (item: Item) => (value: RowValue): void => { close(); options.onChange(item, value); request(); };
  const activate = (item: Item): void => {
    if (options.isSaving(state.tab)) { notify('Wait for the current save to finish.'); request(); return; }
    if (item.unavailable) { notify(`${rowLabel(item)}: ${item.unavailable}`); request(); return; }
    if (item.action === 'details') { details = !details; request(); return; }
    if (item.action) options.onAction(item.action);
    else if (item.kind === 'handoff') { if (item.command) options.onAction('handoff', item.command); else notify(`${rowLabel(item)}: its command is not available.`); }
    else if (item.kind === 'toggle') options.onChange(item, !item.value);
    else if (item.kind === 'action') options.onChange(item, item.value);
    else if (item.kind === 'choice' || item.kind === 'model') {
      const choices = item.kind === 'model' && !item.choices ? [...(item.optional ? [{ label: 'Off', value: '', description: 'Turn this off' }] : []), ...(options.getModelChoices?.() ?? [])] : item.choices ?? [];
      if (!choices.length) notify(`${rowLabel(item)}: no options are available${item.kind === 'model' ? ' (no signed-in model provider)' : ''}.`);
      else open(item, createPicker({ title: rowLabel(item), choices, value: item.value, onSubmit: commit(item), onCancel: close }));
      return;
    }
    else if (item.kind === 'list') { open(item, createPicker({ title: rowLabel(item), choices: item.choices ?? [], value: item.value, multiple: true, ordered: item.ordered, onSubmit: commit(item), onCancel: close })); return; }
    else if (item.kind === 'text' || item.kind === 'number' || item.kind === 'secret') { open(item, createInputEditor(item, commit(item), close)); return; }
    else if (item.id === 'empty') notify(item.help);
    else notify(`${rowLabel(item)} is read-only. ${item.changeHint ?? item.help}`.trim());
    request();
  };
  const move = (delta: number): void => {
    selected();
    const all = items(), index = all.findIndex(row => row.id === state.focus[state.tab]);
    state.focus[state.tab] = all[Math.max(0, Math.min(all.length - 1, index + delta))]!.id; reveal = true; request();
  };
  return {
    get focused() { return focused; },
    set focused(value: boolean) { focused = value; search.focused = value && editingSearch; if (editor) editor.field.focused = value; },
    invalidate() { last = undefined; search.invalidate(); },
    handleInput(data) {
      if (editor) { editor.field.handleInput(data); request(); return; }
      if (editingSearch) {
        if (matchesKey(data, 'escape') || matchesKey(data, 'enter') || matchesKey(data, 'tab')) { editingSearch = false; search.focused = false; reveal = true; request(); return; }
        search.handleInput(data); state.query[state.tab] = search.getValue(); reveal = true; request(); return;
      }
      if (matchesKey(data, 'ctrl+r') && options.reloadPending?.()) { options.onAction('reload'); return; }
      if (matchesKey(data, 'tab') || matchesKey(data, 'right')) { stepTab(1); return; }
      if (matchesKey(data, 'shift+tab') || matchesKey(data, 'left')) { stepTab(-1); return; }
      if (matchesKey(data, 'escape')) { if (details) { details = false; request(); } else options.onAction('close'); return; }
      if (data === '/') { editingSearch = true; search.setValue(state.query[state.tab]); search.focused = focused; request(); return; }
      if (details) {
        if (matchesKey(data, 'down') || matchesKey(data, 'pageDown')) help().scrollBy(matchesKey(data, 'pageDown') ? Math.max(1, help().viewportHeight) : 1);
        if (matchesKey(data, 'up') || matchesKey(data, 'pageUp')) help().scrollBy(matchesKey(data, 'pageUp') ? -Math.max(1, help().viewportHeight) : -1);
        if (matchesKey(data, 'enter')) details = false;
        request(); return;
      }
      if (matchesKey(data, 'ctrl+up') || matchesKey(data, 'ctrl+down')) { stepGroup(matchesKey(data, 'ctrl+up') ? -1 : 1); return; }
      if (matchesKey(data, 'up')) move(-1);
      else if (matchesKey(data, 'down')) move(1);
      else if (matchesKey(data, 'pageUp')) move(-Math.max(1, list().viewportHeight));
      else if (matchesKey(data, 'pageDown')) move(Math.max(1, list().viewportHeight));
      else if (matchesKey(data, 'home')) { state.focus[state.tab] = items()[0]!.id; reveal = true; request(); }
      else if (matchesKey(data, 'end')) { const all = items(); state.focus[state.tab] = all.at(-1)!.id; reveal = true; request(); }
      else if (matchesKey(data, 'enter') || matchesKey(data, 'space')) activate(selected());
    },
    handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
      const frame = last;
      if (event.shift || event.alt || event.ctrl) return;
      if (!frame || frame.key !== viewportKey() || event.width !== frame.layout.width) return event.type === 'wheel' ? { handled: true, render: false } : undefined;
      const hit = [...frame.hits].reverse().find(rect => inside(rect, event.x, event.y));
      if (event.type === 'move') {
        const next = hit?.kind === 'row' ? hit.item.id : '';
        if (next !== hover) { hover = next; options.requestRender(); return { handled: true, render: true }; }
        return;
      }
      if (event.type === 'wheel') {
        if (editor && inside(frame.layout.list, event.x, event.y)) editor.field.scroll(event.wheelDelta ?? 0);
        else if (inside(frame.help, event.x, event.y)) help().scrollBy(event.wheelDelta ?? 0);
        else if (inside(frame.layout.list, event.x, event.y)) { list().scrollBy(event.wheelDelta ?? 0); state.scroll[state.tab] = list().scrollTop; reveal = false; }
        else return { handled: true, render: false };
        // Pane bounds survive scrolling; row hit maps do not. Keep wheel bursts inside the hub.
        last = { ...frame, hits: [], frame: undefined, lines: undefined }; options.requestRender(); return { handled: true };
      }
      if (event.type === 'press' && event.button === 'left' && hit?.kind === 'search' && frame.search) {
        editingSearch = true; search.focused = focused;
        const result = search.handleMouse({ ...event, x: event.x - frame.search.x, y: 0, width: frame.search.width, height: 1 });
        options.requestRender(); return result;
      }
      if (event.type !== 'click' || event.button !== 'left' || !hit) return;
      if (hit.kind === 'editor') { editor?.field.click(hit.index, hit.part); request(); return { handled: true, focus: true }; }
      if (editor && hit.kind !== 'tab') return { handled: true };
      if (hit.kind === 'tab') switchTab(hit.tab);
      else if (hit.kind === 'section') jumpGroup(hit.group);
      else if (hit.kind === 'search') { editingSearch = true; search.focused = focused; request(); }
      else {
        // The ‹ › arrows of a squeezed button bar only move focus to the neighbouring button.
        selected(); state.focus[state.tab] = hit.item.id;
        if (hit.item.action || !hit.item.id.startsWith('action:')) activate(hit.item); else request();
      }
      return { handled: true, focus: true };
    },
    render(width) {
      const viewport = options.getViewport(), theme = options.getTheme();
      const layout = computeHubLayout(width, viewport.height, editingSearch);
      const hits: Hit[] = [];
      if (!layout.width || !layout.height) { last = undefined; return []; }
      const rows = dataRows();
      // Everything the frame reads; an open editor or search input has state of its own and bypasses the cache.
      // The key is taken again after drawing, since drawing settles focus, scroll and reveal.
      const rowsKey = editor || editingSearch ? undefined : JSON.stringify(rows);
      const frameKey = (): string | undefined => rowsKey === undefined ? undefined : JSON.stringify([width, viewport.width, viewport.height, theme.name, rowsKey,
        tabs.map(tab => state.isDirty(tab)), options.isSaving(state.tab), options.canUndo?.(state.tab), options.getNotice?.(),
        state.tab, state.focus[state.tab], state.query[state.tab], state.scroll[state.tab], help().scrollTop, lastSetting.get(state.tab)?.id, details, hover, focused, reveal]);
      if (rowsKey !== undefined && last?.lines && last.theme === theme && last.frame === frameKey()) return last.lines.slice();
      const { buttons, all } = collect(rows), current = all.find(row => row.id === state.focus[state.tab])!, sectionNames = groups(rows);
      if (!current.action) lastSetting.set(state.tab, current);
      const target = current.action ? lastSetting.get(state.tab) ?? current : current;
      const activeGroup = target.group;
      const bodyItems = layout.footerRows ? rows : all;
      const listRect = details ? { ...layout.list, height: 0 } : layout.list;
      const helpRect = details ? { x: layout.inset, y: layout.headerRows, width: Math.max(0, layout.width - 2 * layout.inset), height: layout.bodyHeight } : layout.help;
      // Each line is a list of non-overlapping column spans; a later put trims what it covers.
      // Slicing only happens on overlap, so a frame costs one pass per span instead of two per put.
      const spans: { x: number; end: number; text: string }[][] = Array.from({ length: layout.height }, () => []);
      // A line is exact when every span is exactly as wide as its columns; only a line with a wide
      // character cut at a span edge needs the final fit.
      const loose: boolean[] = [];
      const addHit = (hit: Hit): void => { if (hit.width > 0 && hit.height > 0) hits.push(hit); };
      const put = (x: number, y: number, text: string, size?: number): void => {
        if (y < 0 || y >= layout.height || x < 0 || x >= layout.width) return;
        const known = visibleWidth(text);
        size = Math.min(size ?? known, layout.width - x);
        if (size <= 0) return;
        const end = x + size, line = spans[y]!;
        let kept = line;
        if (line.some(span => span.x < end && span.end > x)) {
          kept = [];
          for (const span of line) {
            if (span.end <= x || span.x >= end) { kept.push(span); continue; }
            if (span.x < x) { const cut = sliceWithWidth(span.text, 0, x - span.x); if (cut.width !== x - span.x) loose[y] = true; kept.push({ x: span.x, end: x, text: cut.text }); }
            if (span.end > end) { const cut = sliceWithWidth(span.text, end - span.x, span.end - end); if (cut.width !== span.end - end) loose[y] = true; kept.push({ x: end, end: span.end, text: cut.text }); }
          }
          spans[y] = kept;
        }
        kept.push({ x, end, text: known === size ? text : fit(text, size, known) });
      };
      const compose = (line: { x: number; end: number; text: string }[]): string => {
        let text = '', column = 0;
        for (const span of line.sort((a, b) => a.x - b.x)) { text += ' '.repeat(Math.max(0, span.x - column)) + span.text; column = span.end; }
        return text + ' '.repeat(Math.max(0, layout.width - column));
      };
      const border = (y: number, left: string, right: string): void => put(0, y, theme.fg('border', left + '─'.repeat(layout.width - 2) + right));
      const highlight = (text: string): string => theme.bg?.('selectedBg', text) ?? text;
      if (layout.framed) {
        const bar = theme.fg('border', '│');
        for (let y = 1; y < layout.height - 1; y++) { put(0, y, bar); put(layout.width - 1, y, bar); }
        border(0, '┌', '┐'); put(2, 0, theme.bold(theme.fg('accent', ' Settings ')), Math.min(10, layout.width - 4));
        border(2, '├', '┤'); border(layout.height - 1, '└', '┘'); border(layout.height - 3, '├', '┤');
      }
      const tabTexts = tabs.map(tab => `${tab === state.tab ? '▸' : ' '}${icons[tab]} ${labels[tab]}${state.isDirty(tab) ? ' *' : ''} `);
      const tabsY = layout.framed ? 1 : 0, innerWidth = Math.max(0, layout.width - 2 * layout.inset);
      if (layout.headerRows) {
        if (visibleWidth(tabTexts.join('  ')) <= innerWidth) {
          let x = layout.inset;
          for (let i = 0; i < tabs.length; i++) {
            const text = tabTexts[i]!, size = visibleWidth(text), tab = tabs[i]!;
            put(x, tabsY, tab === state.tab ? highlight(theme.bold(theme.fg('accent', text))) : theme.fg('muted', text));
            addHit({ kind: 'tab', tab, x, y: tabsY, width: size, height: 1 }); x += size + 2;
          }
        } else if (tabWindow(tabTexts, tabs.indexOf(state.tab), innerWidth)) {
          // as many tabs as fit around the current one; ‹ › mark (and click to) the hidden ones
          const [first, last] = tabWindow(tabTexts, tabs.indexOf(state.tab), innerWidth)!;
          let x = layout.inset;
          if (first > 0) { put(x, tabsY, theme.fg('muted', '‹')); addHit({ kind: 'tab', tab: tabs[first - 1]!, x, y: tabsY, width: 1, height: 1 }); }
          x += 2;
          for (let i = first; i <= last; i++) {
            const text = tabTexts[i]!, size = visibleWidth(text), tab = tabs[i]!;
            put(x, tabsY, tab === state.tab ? highlight(theme.bold(theme.fg('accent', text))) : theme.fg('muted', text));
            addHit({ kind: 'tab', tab, x, y: tabsY, width: size, height: 1 }); x += size + 2;
          }
          if (last < tabs.length - 1) { const at = layout.width - layout.inset - 1; put(at, tabsY, theme.fg('muted', '›')); addHit({ kind: 'tab', tab: tabs[last + 1]!, x: at, y: tabsY, width: 1, height: 1 }); }
        } else {
          const size = Math.max(0, innerWidth - 2);
          put(layout.inset, tabsY, innerWidth < 2 ? '‹' : `‹${highlight(theme.bold(theme.fg('accent', fit(` ${labels[state.tab]}${state.isDirty(state.tab) ? ' *' : ''}`, size))))}›`, innerWidth);
          const i = tabs.indexOf(state.tab);
          addHit({ kind: 'tab', tab: tabs[(i + tabs.length - 1) % tabs.length]!, x: layout.inset, y: tabsY, width: 1, height: 1 });
          if (innerWidth >= 2) addHit({ kind: 'tab', tab: tabs[(i + 1) % tabs.length]!, x: layout.width - layout.inset - 1, y: tabsY, width: 1, height: 1 });
        }
      }
      let searchRect: HubRect | undefined;
      if (editingSearch || state.query[state.tab]) {
        const y = editingSearch && layout.framed ? 3 : tabsY;
        searchRect = { x: layout.inset, y, width: innerWidth, height: 1 };
        search.focused = focused && editingSearch;
        if (search.getValue() !== state.query[state.tab]) search.setValue(state.query[state.tab]);
        // A retained filter is shown in the tab line after leaving search; it never takes list space silently.
        if (editingSearch) { put(searchRect.x, y, search.render(innerWidth)[0] ?? '', innerWidth); for (let i = hits.length - 1; i >= 0; i--) if (hits[i]!.y === y) hits.splice(i, 1); }
        else { const text = `/ ${state.query[state.tab]}`; const size = Math.min(visibleWidth(text) + 1, Math.floor(innerWidth / 3)); searchRect = { ...searchRect, x: layout.width - layout.inset - size, width: size }; put(searchRect.x, y, theme.fg('muted', fit(text, size)), size); }
        addHit({ kind: 'search', ...searchRect });
      }
      if (!details && layout.sidebar.width) {
        const offset = Math.max(0, sectionNames.indexOf(activeGroup) - layout.sidebar.height + 1);
        const bar = theme.fg('border', '│');
        for (let y = 0; y < layout.sidebar.height; y++) {
          put(layout.sidebar.x + layout.sidebar.width, layout.sidebar.y + y, bar);
          const group = sectionNames[offset + y]; if (!group) continue;
          put(layout.sidebar.x, layout.sidebar.y + y, group === activeGroup ? theme.bold(theme.fg('accent', fit(group, layout.sidebar.width - 1))) : theme.fg('muted', fit(group, layout.sidebar.width - 1)));
          addHit({ kind: 'section', group, x: layout.sidebar.x, y: layout.sidebar.y + y, width: layout.sidebar.width, height: 1 });
        }
      } else if (!details && layout.sections.height && sectionNames.length) {
        const size = visibleWidth(sectionNames.join('  '));
        if (size <= layout.sections.width) {
          let x = layout.sections.x;
          for (const group of sectionNames) { const text = group === activeGroup ? theme.bold(theme.fg('accent', group)) : theme.fg('muted', group); put(x, layout.sections.y, text); addHit({ kind: 'section', group, x, y: layout.sections.y, width: visibleWidth(group), height: 1 }); x += visibleWidth(group) + 2; }
        } else {
          const i = Math.max(0, sectionNames.indexOf(activeGroup)), size = layout.sections.width;
          put(layout.sections.x, layout.sections.y, `‹${theme.fg('accent', fit(activeGroup, Math.max(0, size - 2)))}›`, size);
          addHit({ kind: 'section', group: sectionNames[(i + sectionNames.length - 1) % sectionNames.length]!, x: layout.sections.x, y: layout.sections.y, width: 1, height: 1 });
          addHit({ kind: 'section', group: sectionNames[(i + 1) % sectionNames.length]!, x: layout.sections.x + size - 1, y: layout.sections.y, width: 1, height: 1 });
        }
      }
      const lines: Line[] = [];
      for (const item of bodyItems) {
        if (listRect.height >= 3 && item.group && (!lines.length || ('item' in lines.at(-1)! && (lines.at(-1) as { item: Item }).item.group !== item.group))) lines.push({ group: item.group });
        lines.push({ item });
      }
      const contentWidth = Math.max(0, listRect.width - Number(layout.framed && listRect.width > 1));
      const valueColumn = Math.min(40, Math.max(2, Math.floor(contentWidth * 0.5)));
      const textFor = (row: Item): string => {
        const active = row.id === state.focus[state.tab];
        const size = contentWidth;
        const value = rowDisplay(row), locked = !row.action && row.id !== 'empty' && !EDITS.has(row.kind);
        const label = `${active ? '›' : ' '} ${rowLabel(row)}${row.unavailable ? ' (unavailable)' : locked ? ' (read-only)' : ''}`;
        const text = row.action || row.id === 'empty' ? fit(label, size) : size >= 20 ? fit(label, Math.min(valueColumn, size - 6) - 1) + ' ' + fit(value, Math.max(0, size - Math.min(valueColumn, size - 6))) : fit(`${label}: ${value}`, size);
        const styled = row.unavailable || locked || options.isSaving(state.tab) ? (active ? theme.bold(theme.fg('muted', text)) : theme.fg('dim', text)) : active ? theme.bold(theme.fg('accent', text)) : theme.fg('text', text);
        return row.id === hover ? highlight(styled) : styled;
      };
      lists.get(state.tab)!.content.lines = lines.map(line => {
        if ('item' in line) return textFor(line.item);
        const title = theme.underline?.(line.group) ?? line.group;
        return theme.fg('dim', fit(`  ${title}`, contentWidth));
      });
      list().updateLayout(lines.length, listRect.height, request); list().scrollTo(state.scroll[state.tab]);
      const index = lines.findIndex(line => 'item' in line && line.item.id === current.id);
      if (reveal && index >= 0 && listRect.height) {
        const first = index > 0 && 'group' in lines[index - 1]! ? index - 1 : index;
        if (first < list().scrollTop) list().scrollTo(first);
        if (index >= list().scrollTop + listRect.height) list().scrollTo(index - listRect.height + 1);
      }
      reveal = false; state.scroll[state.tab] = list().scrollTop;
      if (editor) {
        // The editor takes the list's place: header, sections, help and footer keep their rows.
        const frame = editor.field.render(contentWidth, listRect.height, theme);
        for (let y = 0; y < listRect.height; y++) put(listRect.x, listRect.y + y, frame.lines[y] ?? '', contentWidth);
        for (const hit of frame.hits) if (hit.y < listRect.height) addHit({ kind: 'editor', index: hit.index, part: hit.part, x: listRect.x + hit.x, y: listRect.y + hit.y, width: Math.min(hit.width, contentWidth - hit.x), height: 1 });
      }
      const listLines = editor ? [] : list().render(contentWidth);
      for (let y = 0; y < listRect.height && !editor; y++) {
        const line = lines[list().scrollTop + y]; if (!line) continue;
        put(listRect.x, listRect.y + y, listLines[list().scrollTop + y] ?? '', contentWidth);
        if ('item' in line) addHit({ kind: 'row', item: line.item, x: listRect.x, y: listRect.y + y, width: contentWidth, height: 1 });
      }
      if (!editor && layout.framed && listRect.width > 1 && listRect.height && lines.length > listRect.height) {
        const thumb = Math.max(1, Math.floor(listRect.height * listRect.height / lines.length));
        const top = Math.round((listRect.height - thumb) * list().scrollTop / Math.max(1, lines.length - listRect.height));
        for (let y = 0; y < listRect.height; y++) put(listRect.x + listRect.width - 1, listRect.y + y, theme.fg(y >= top && y < top + thumb ? 'accent' : 'border', y >= top && y < top + thumb ? '┃' : '│'));
      }
      const about = editor?.row ?? target, problem = editor?.field.error;
      const description = `${problem ? `✗ ${problem}\n` : ''}${details ? `DETAILS · ${about.label} · Escape returns\n` : ''}${about.unavailable ? about.unavailable + '\n' : ''}${about.help}\n${about.group} · ${about.scope}${about.source ? ' · Canonical source: ' + about.source : ''}`;
      const helpLines = wrapTextWithAnsi(description, Math.max(1, helpRect.width));
      helps.get(state.tab)!.content.lines = helpLines.map(line => theme.fg('muted', fit(line, helpRect.width)));
      help().updateLayout(helpLines.length, helpRect.height, request);
      const renderedHelp = help().render(helpRect.width);
      for (let y = 0; y < helpRect.height; y++) put(helpRect.x, helpRect.y + y, renderedHelp[help().scrollTop + y] ?? '', helpRect.width);
      if (layout.footerRows) {
        const y = layout.framed ? layout.height - 4 : layout.height - 1;
        const buttonText = (button: Item): string => `[${button.id === current.id ? '› ' : ''}${button.label}]`;
        const buttonStyle = (button: Item, text: string): string => button.unavailable ? theme.fg('muted', text) : button.id === current.id ? theme.bold(theme.fg('accent', text)) : theme.fg('text', text);
        const total = visibleWidth(buttons.map(buttonText).join('  '));
        if (total <= innerWidth) {
          let x = layout.inset;
          for (const button of buttons) { const text = buttonText(button); put(x, y, buttonStyle(button, text)); addHit({ kind: 'row', item: button, x, y, width: visibleWidth(text), height: 1 }); x += visibleWidth(text) + 2; }
        } else {
          const button = buttons.find(row => row.id === current.id) ?? buttons[0]!;
          put(layout.inset, y, innerWidth < 2 ? '‹' : `‹${buttonStyle(button, fit(buttonText(button), innerWidth - 2))}›`, innerWidth);
          addHit({ kind: 'row', item: button, x: layout.inset + 1, y, width: Math.max(0, innerWidth - 2), height: 1 });
          const index = buttons.indexOf(button);
          for (const [x, target] of [[layout.inset, buttons[(index + buttons.length - 1) % buttons.length]!], [layout.width - layout.inset - 1, buttons[(index + 1) % buttons.length]!]] as const) addHit({ kind: 'row', item: { ...target, action: undefined, kind: 'readonly' }, x, y, width: 1, height: 1 });
        }
        const status = options.isSaving(state.tab) ? 'Saving…' : options.reloadPending?.() ? '↻ Reload needed · Ctrl+R' : state.tab !== 'general' ? 'Changes apply immediately' : state.isDirty(state.tab) ? 'Unsaved · Save applies' : 'No pending changes';
        if (layout.framed) {
          if (total + visibleWidth(status) + 4 <= innerWidth) put(layout.width - layout.inset - visibleWidth(status), y, theme.fg('accent', status));
          const keys = editor ? `${editor.field.title} · ${editor.field.keys}` : '↑↓ select · Enter edit/open · Tab/←→ categories · Ctrl+↑↓ sections · / search · Esc close';
          put(layout.inset, layout.height - 2, theme.fg('muted', options.reloadPending?.() && !editor ? `${keys} · Ctrl+R reload` : keys), innerWidth);
          const notice = options.getNotice?.(); if (notice) put(layout.inset, layout.footerY, notice, innerWidth);
        } else if (layout.footerRows === 2) put(0, layout.footerY, options.getNotice?.() || theme.fg('muted', editor ? editor.field.keys : `${labels[state.tab]} · ${status} · Tab categories / search ↑↓ rows`), layout.width);
      }
      const output = spans.map((line, y) => loose[y] ? fit(compose(line), layout.width) : compose(line));
      last = { key: viewportKey(), layout, hits, help: helpRect, search: searchRect, frame: frameKey(), theme, lines: output };
      return output.slice();
    },
  };
}
