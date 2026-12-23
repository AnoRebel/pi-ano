import { Input, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import type { SettingsChoice, SettingsRow, SettingsRowValue } from '@anorebel/pi-ano-shared';
import type { ThemeLike } from './contracts.js';

/** A click target inside an editor frame, relative to the frame's top-left corner. */
export interface EditorHit { x: number; y: number; width: number; index: number; part: 'item' | 'up' | 'down' }
export interface EditorFrame { lines: string[]; hits: EditorHit[] }

/** An inline editor the hub shows in place of the row list. */
export interface FieldEditor {
  readonly title: string;
  /** The key help line while the editor is open. */
  readonly keys: string;
  /** The last validation error, or ''. */
  readonly error: string;
  focused: boolean;
  render(width: number, height: number, theme: ThemeLike): EditorFrame;
  handleInput(data: string): void;
  click(index: number, part: EditorHit['part']): void;
  scroll(delta: number): void;
}

const clean = (text: string): string => stripTerminalSequences(text).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
const fit = (text: string, width: number): string => {
  if (width <= 0) return '';
  const known = visibleWidth(text);
  // Text that already fits skips truncateToWidth's grapheme walk.
  if (known <= width) return text + ' '.repeat(width - known);
  const clipped = truncateToWidth(text, width, '…');
  return clipped + ' '.repeat(Math.max(0, width - visibleWidth(clipped)));
};
const key = (value: SettingsRowValue): string => (Array.isArray(value) ? value.join('\n') : String(value));

/** Model choices grouped by provider; the value is `provider/id`, the form owners store. */
export function modelChoices(models: readonly { provider: string; id: string; name?: string }[]): SettingsChoice[] {
  return [...models]
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id))
    .map((model) => ({
      label: clean(model.id),
      value: `${model.provider}/${model.id}`,
      group: clean(model.provider),
      ...(model.name && model.name !== model.id ? { description: clean(model.name) } : {}),
    }));
}

export interface PickerOptions {
  title: string;
  choices: readonly SettingsChoice[];
  /** single: the current value; multiple: the enabled values in order. */
  value: SettingsRowValue;
  multiple?: boolean;
  ordered?: boolean;
  onSubmit(value: SettingsRowValue): void;
  onCancel(): void;
}

/**
 * Searchable picker. Single: Enter selects, the current value is marked. Multiple: Space toggles,
 * Shift/Alt+↑↓ reorders enabled items (ordered), Enter saves. Typing filters; Esc clears the filter, then cancels.
 */
export function createPicker(options: PickerOptions): FieldEditor {
  const search = new Input({ prompt: '⌕ ', placeholder: 'type to filter' });
  const multiple = options.multiple === true, ordered = multiple && options.ordered === true;
  const initial = multiple && Array.isArray(options.value) ? options.value.map(String) : [];
  const known = new Set(options.choices.map((choice) => key(choice.value)));
  // Values the catalogue no longer lists stay visible, so saving never drops them silently.
  const extra = (multiple ? initial : [key(options.value)]).filter((value) => value !== '' && !known.has(value))
    .map((value): SettingsChoice => ({ label: clean(value), value, description: 'not in the current list' }));
  const all = [...options.choices, ...extra];
  const enabled = new Set(initial);
  let order: SettingsChoice[] = multiple
    ? [...initial.map((value) => all.find((choice) => key(choice.value) === value)!).filter(Boolean), ...all.filter((choice) => !enabled.has(key(choice.value)))]
    : all;
  const current = multiple ? undefined : key(options.value);
  let at: SettingsChoice | undefined = order.find((choice) => key(choice.value) === current) ?? order[0];
  let top = 0, focused = false, lastVisible: SettingsChoice[] = [];
  // The filtered list, kept while the query and the order stay the same.
  let memo: { query: string; order: SettingsChoice[]; list: SettingsChoice[] } | undefined;
  const visible = (): SettingsChoice[] => {
    const query = search.getValue().trim().toLocaleLowerCase();
    if (memo?.query === query && memo.order === order) return memo.list;
    const list = query ? order.filter((choice) => `${choice.label} ${key(choice.value)} ${choice.group ?? ''} ${choice.description ?? ''}`.toLocaleLowerCase().includes(query)) : order;
    memo = { query, order, list };
    return list;
  };
  const step = (delta: number): void => {
    const list = visible(); if (!list.length) return;
    const index = Math.max(0, list.indexOf(at!));
    at = list[Math.max(0, Math.min(list.length - 1, index + delta))];
  };
  const toggle = (choice: SettingsChoice): void => {
    const value = key(choice.value);
    if (enabled.has(value)) enabled.delete(value); else enabled.add(value);
    // Enabled items form the saved order; a newly enabled one joins at the end of it.
    order = [...order.filter((entry) => enabled.has(key(entry.value)) && entry !== choice), ...(enabled.has(value) ? [choice] : []),
      ...order.filter((entry) => !enabled.has(key(entry.value)) && entry !== choice), ...(enabled.has(value) ? [] : [choice])];
  };
  const shift = (choice: SettingsChoice, direction: -1 | 1): void => {
    if (!ordered || !enabled.has(key(choice.value))) return;
    const active = order.filter((entry) => enabled.has(key(entry.value)));
    const index = active.indexOf(choice), target = index + direction;
    if (target < 0 || target >= active.length) return;
    [active[index], active[target]] = [active[target]!, active[index]!];
    order = [...active, ...order.filter((entry) => !enabled.has(key(entry.value)))];
  };
  const submit = (): void => {
    if (multiple) options.onSubmit(order.filter((choice) => enabled.has(key(choice.value))).map((choice) => key(choice.value)));
    else if (at) options.onSubmit(at.value);
  };
  return {
    title: options.title,
    get keys() {
      return multiple
        ? `↑↓ move · Space ${ordered ? 'enable · Shift+↑↓ reorder' : 'toggle'} · type to filter · Enter save · Esc cancel`
        : '↑↓ move · type to filter · Enter select · Esc cancel';
    },
    error: '',
    get focused() { return focused; },
    set focused(value: boolean) { focused = value; search.focused = value; },
    handleInput(data) {
      if (matchesKey(data, 'enter')) { submit(); return; }
      if (matchesKey(data, 'escape')) { if (search.getValue()) search.setValue(''); else options.onCancel(); return; }
      if (ordered && at && (matchesKey(data, 'shift+up') || matchesKey(data, 'alt+up'))) { shift(at, -1); return; }
      if (ordered && at && (matchesKey(data, 'shift+down') || matchesKey(data, 'alt+down'))) { shift(at, 1); return; }
      if (matchesKey(data, 'up')) { step(-1); return; }
      if (matchesKey(data, 'down')) { step(1); return; }
      if (matchesKey(data, 'pageUp')) { step(-10); return; }
      if (matchesKey(data, 'pageDown')) { step(10); return; }
      if (multiple && data === ' ') { if (at) toggle(at); return; }
      search.handleInput(data);
      const list = visible();
      if (!list.includes(at!)) at = list[0];
    },
    click(index, part) {
      const choice = lastVisible[index]; if (!choice) return;
      at = choice;
      if (part === 'up' || part === 'down') shift(choice, part === 'up' ? -1 : 1);
      else if (multiple) toggle(choice);
      else submit();
    },
    scroll(delta) { top = Math.max(0, top + delta); },
    render(width, height, theme) {
      const list = lastVisible = visible();
      const lines: string[] = [], hits: EditorHit[] = [];
      const showSearch = height >= 2;
      if (showSearch) lines.push(search.render(width)[0] ?? '');
      const body = Math.max(0, height - lines.length);
      // Rows: a header whenever the group changes, then the item.
      const rows: ({ header: string } | { index: number })[] = [];
      list.forEach((choice, index) => {
        if (body >= 3 && choice.group && choice.group !== list[index - 1]?.group) rows.push({ header: choice.group });
        rows.push({ index });
      });
      const cursorRow = rows.findIndex((row) => 'index' in row && list[row.index] === at);
      if (cursorRow >= 0) {
        if (cursorRow < top) top = Math.max(0, cursorRow - (cursorRow > 0 && 'header' in rows[cursorRow - 1]! ? 1 : 0));
        if (cursorRow >= top + body) top = cursorRow - body + 1;
      }
      top = Math.max(0, Math.min(top, rows.length - body));
      if (!list.length && body) lines.push(theme.fg('muted', fit('  No matching options. Esc clears the filter.', width)));
      const arrows = ordered ? ' ↑ ↓' : '';
      for (const row of rows.slice(top, top + body)) {
        if ('header' in row) { lines.push(theme.fg('dim', fit(`  ${row.header}`, width))); continue; }
        const choice = list[row.index]!, cursor = choice === at, value = key(choice.value);
        const on = enabled.has(value);
        const mark = multiple ? (on ? '[x]' : '[ ]') : value === current ? '●' : '○';
        const position = ordered && on ? `${order.filter((entry) => enabled.has(key(entry.value))).indexOf(choice) + 1}. ` : '';
        const tag = !multiple && value === current ? ' (current)' : '';
        const showArrows = ordered && on && width >= 24;
        const main = width - (showArrows ? arrows.length : 0);
        const full = `${cursor ? '›' : ' '} ${mark} ${position}${choice.label}${tag}`;
        const head = visibleWidth(full) > main ? truncateToWidth(full, main, '…') : full;
        const room = main - visibleWidth(head);
        const description = choice.description && room > 4 ? fit(`  ${choice.description}`, room) : ' '.repeat(Math.max(0, room));
        const y = lines.length;
        lines.push((cursor ? theme.bold(theme.fg('accent', head)) : head) + theme.fg('muted', description) + (showArrows ? theme.fg('accent', arrows) : ''));
        hits.push({ x: 0, y, width: main, index: row.index, part: 'item' });
        if (showArrows) {
          hits.push({ x: main + 1, y, width: 1, index: row.index, part: 'up' });
          hits.push({ x: main + 3, y, width: 1, index: row.index, part: 'down' });
        }
      }
      if (showSearch) lines[0] = truncateToWidth(lines[0]!, width, '');
      return { lines, hits };
    },
  };
}

/** Inline text, number or secret input with validation; a secret is masked and starts empty. */
export function createInputEditor(row: SettingsRow, onSubmit: (value: SettingsRowValue) => void, onCancel: () => void): FieldEditor {
  const secret = row.kind === 'secret', number = row.kind === 'number';
  const input = new Input({ prompt: '', placeholder: row.placeholder ?? (secret ? 'paste the value · empty clears it' : '') });
  if (!secret) input.setValue(typeof row.value === 'string' || typeof row.value === 'number' ? String(row.value) : '');
  let error = '', focused = false;
  const check = (text: string): string | undefined => {
    if (number) {
      const value = Number(text.trim());
      if (!text.trim() || !Number.isFinite(value)) return 'Enter a number.';
      if (row.integer && !Number.isInteger(value)) return 'Enter a whole number.';
      if (row.min !== undefined && value < row.min) return `Must be at least ${row.min}.`;
      if (row.max !== undefined && value > row.max) return `Must be at most ${row.max}.`;
    }
    return row.validate?.(text);
  };
  const range = number ? [row.min !== undefined ? `min ${row.min}` : '', row.max !== undefined ? `max ${row.max}` : '', row.integer ? 'whole numbers' : ''].filter(Boolean).join(' · ') : '';
  return {
    title: row.label,
    keys: `type to edit · Enter save · Esc cancel${secret ? ' · the value is masked' : ''}`,
    get error() { return error; },
    get focused() { return focused; },
    set focused(value: boolean) { focused = value; input.focused = value && !secret; },
    handleInput(data) {
      if (matchesKey(data, 'escape')) { onCancel(); return; }
      if (matchesKey(data, 'enter')) {
        const text = input.getValue(), problem = check(text);
        if (problem) { error = problem; return; }
        error = '';
        onSubmit(number ? Number(text.trim()) : secret ? text.trim() : text);
        return;
      }
      input.handleInput(data); error = '';
    },
    click() {},
    scroll() {},
    render(width, height, theme) {
      const label = `${row.label}: `;
      const field = Math.max(1, width - visibleWidth(label));
      const value = secret
        ? (input.getValue() ? '•'.repeat(Math.min(input.getValue().length, field - 1)) : theme.fg('dim', row.placeholder ?? 'paste the value · empty clears it')) + '▏'
        : (input.render(field)[0] ?? '');
      const lines = [truncateToWidth(theme.bold(theme.fg('accent', label)) + value, width, '')];
      if (height >= 2) lines.push(error ? theme.fg('error', fit(`✗ ${error}`, width)) : theme.fg('muted', fit(secret ? `Current: ${String(row.value)}` : range, width)));
      return { lines: lines.slice(0, Math.max(1, height)), hits: [] };
    },
  };
}
