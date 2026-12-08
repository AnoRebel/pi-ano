import { test, expect } from 'bun:test';
import { agentDir, loadLocal, runtimeNodeModules, tui } from './preload.ts';
// Owner-style rows: the view hands changes to onChange and the owner keeps the value.
const ownerRows = (values: Record<string, any>) => [
  { id: 'density', label: 'Density', group: 'Display', scope: 'Owner', kind: 'choice', value: values.density,
    choices: [{ label: 'Comfortable', value: 'comfortable' }, { label: 'Compact', value: 'compact' }], help: 'Owner choice.' },
  ...Array.from({ length: 30 }, (_, i) => ({ id: `item:${i}`, label: `Item ${i}`, group: i < 15 ? 'First' : 'Second', scope: 'Owner', kind: 'toggle', value: Boolean(values[`item:${i}`]), help: 'Owner toggle.' })),
];
async function fixture() {
  const { createSettingsHubView }: any = await loadLocal.import(`../packages/settings/src/view.ts`);
  const { createHubState }: any = await loadLocal.import(`../packages/settings/src/state.ts`);
  const { buildHubRows }: any = await loadLocal.import(`../packages/settings/src/providers.ts`);
  const initial: any = { general: { quietStartup: false, collapseChangelog: true } };
  const tabs = ['general', 'search'], owner: Record<string, any> = { density: 'comfortable' };
  const state = createHubState(initial, initial, tabs), actions: string[] = [];
  const viewport = { width: 80, height: 24 }; let saving = false;
  const view = createSettingsHubView({ state, tabs, getViewport: () => viewport, getTheme: () => ({ fg: (_c: string,s: string) => s, bold: (s: string) => s }),
    getRows: (tab: any) => tab === 'search' ? ownerRows(owner) : buildHubRows({ tab, snapshot: state.read(), commands: [] }),
    requestRender() {}, isSaving: () => saving,
    onAction: (action: string) => { actions.push(action); if (action === 'undo') state.undo(state.tab); if (action === 'defaults') state.restoreDefaults(state.tab); },
    onChange: (row: any, value: any) => { if (state.tab === 'search') owner[row.id] = value; else state.change({ tab: state.tab, patch: { [row.id]: value } }); },
  });
  const render = () => tui.stripTerminalSequences(view.render(viewport.width).join('\n'));
  return { state, view, viewport, actions, owner, render, saving: (value: boolean) => { saving = value; view.invalidate(); } };
}

test('settings hub input keyboard retains tab drafts and native search semantics through resize', async () => {
  const f = await fixture(); f.view.focused = true;
  expect(f.state.tab).toBe('general'); f.render(); f.view.handleInput('\r');
  // Enter opens the picker; ↓ Enter picks the next option.
  expect(f.state.read().general.quietStartup).toBe(false); f.view.handleInput('\x1b[B'); f.view.handleInput('\r');
  expect(f.state.read().general.quietStartup).toBe('header');
  f.view.handleInput('\t'); expect(f.state.tab).toBe('search');
  f.render(); f.view.handleInput('/'); f.view.handleInput('s'); expect(f.actions).toEqual([]);
  expect(f.state.query.search).toBe('s'); f.view.handleInput('\x15'); f.view.handleInput('density');
  const marker = f.view.render(80).join('\n'); expect(marker).toContain(tui.CURSOR_MARKER);
  f.view.handleInput('\x1b'); f.render(); f.view.handleInput(' '); f.view.handleInput('\x1b[B'); f.view.handleInput('\r');
  expect(f.owner.density).toBe('compact');
  const focus = f.state.focus.search;
  for (const width of [180,80,180]) { f.viewport.width = width; f.render(); expect(f.state.focus.search).toBe(focus); }
  expect(f.state.query.search).toBe('density'); expect(f.state.isDirty('general')).toBe(true); expect(f.state.isDirty('search')).toBe(false);
  f.view.handleInput('\x1b[Z'); expect(f.state.tab).toBe('general'); expect(f.state.read().general.quietStartup).toBe('header');
});

test('settings hub input disables edits while saving and keeps actions keyboard accessible on tiny screens', async () => {
  const f = await fixture(); f.render(); f.saving(true); f.view.handleInput('\r'); expect(f.state.read().general.quietStartup).toBe(false);
  f.saving(false); f.view.handleInput('\r'); f.view.handleInput('\x1b[B'); f.view.handleInput('\r'); expect(f.state.read().general.quietStartup).toBe('header');
  f.viewport.width = 8; f.viewport.height = 1;
  for (let i=0;i<20;i++) { f.view.handleInput('\x1b[B'); f.render(); if (f.state.focus.general === 'action:undo') break; }
  expect(f.state.focus.general).toBe('action:undo'); f.view.handleInput('\r'); expect(f.state.read().general.quietStartup).toBe(false);
});

test('settings hub input fullscreen real mouse click toggles once and preserves modified selection, drag and stale geometry', async () => {
  const f = await fixture();
  const { TuiAltScreen } = await import(`${runtimeNodeModules}/@earendil-works/pi-tui/dist/tui-alt-screen.js`);
  const terminal: any = { rows: 24, columns: 80, write() {}, showCursor() {}, hideCursor() {} };
  const host: any = new TuiAltScreen(terminal, false, undefined, { copyOnSelect: false });
  host.requestRender = () => {}; host.requestImmediateRender = () => {}; host.altScreenActive = true;
  const transcript = new tui.ScrollView(new tui.Text(Array.from({ length: 100 }, (_, index) => `transcript-${index}`).join('\n'),0,0), { primary: true });
  host.setLayoutRoot(transcript);
  const overlay = host.showOverlay(f.view,{ width: 80, maxHeight: 24, row: 0, col: 0, margin: 0 });
  const render = () => { host.doRender(); return tui.stripTerminalSequences(host.getScreenLines().join('\n')); };
  const input = (data: string) => host.handleTerminalInput(data);
  try {
    const lines = render().split('\n'); const y = lines.findIndex((line: string) => line.includes('Collapse changelog')) + 1;
    expect(y).toBeGreaterThan(0);
    input(`\x1b[<0;5;${y}M`); expect(f.state.read().general.collapseChangelog).toBe(true);
    input(`\x1b[<0;5;${y}m`); expect(f.state.read().general.collapseChangelog).toBe(false);
    render(); input(`\x1b[<4;5;${y}M`); input(`\x1b[<4;5;${y}m`); expect(f.state.read().general.collapseChangelog).toBe(false);
    render(); input(`\x1b[<0;5;${y}M`); input(`\x1b[<32;12;${y}M`); input(`\x1b[<0;12;${y}m`); expect(f.state.read().general.collapseChangelog).toBe(false);
    f.viewport.width = 40; terminal.columns = 40;
    input(`\x1b[<0;5;${y}M`); input(`\x1b[<0;5;${y}m`); expect(f.state.read().general.collapseChangelog).toBe(false);
    render(); expect(f.state.read().general.collapseChangelog).toBe(false);
    f.viewport.width = 80; terminal.columns = 80;
    const footerLines = render().split('\n');
    const undoY = footerLines.findIndex((line: string) => line.includes('Undo'));
    const undoX = footerLines[undoY].indexOf('Undo');
    input(`\x1b[<0;${undoX + 1};${undoY + 1}M`); input(`\x1b[<0;${undoX + 1};${undoY + 1}m`);
    expect(f.state.read().general.collapseChangelog).toBe(true);
    f.state.tab = 'search';
    const ownerLines = render().split('\n');
    const rowY = ownerLines.findIndex((line: string) => line.includes('Item 2 '));
    input(`\x1b[<0;5;${rowY + 1}M`); input(`\x1b[<0;5;${rowY + 1}m`);
    expect(f.owner['item:2']).toBe(true);
    render(); const transcriptTop = transcript.scrollTop;
    input(`\x1b[<65;5;${rowY + 1}M`); const firstScroll = f.state.scroll.search; expect(firstScroll).toBeGreaterThan(0);
    input(`\x1b[<65;5;${rowY + 1}M`); expect(f.state.scroll.search).toBeGreaterThan(firstScroll); expect(transcript.scrollTop).toBe(transcriptTop);
    render(); input('\x1b[<65;5;24M'); expect(transcript.scrollTop).toBe(transcriptTop);
    render(); const previous = f.state.focus.search; input('\x1b[6~'); expect(f.state.focus.search).not.toBe(previous);
  } finally { overlay.hide(); }
});

test('settings hub input Details retains the last setting help rather than describing its own button', async () => {
  const f = await fixture(); f.viewport.height = 8;
  f.state.focus.general = 'collapseChangelog'; f.render();
  f.state.focus.general = 'action:details'; f.view.handleInput('\r');
  expect(f.render()).toContain('Collapse changelog');
  f.view.handleInput('\x1b'); expect(f.actions).toEqual([]);
});

test('settings hub input delegates search click caret placement to native Input', async () => {
  const f = await fixture(); f.state.query.general = 'abc'; f.view.focused = true; f.view.handleInput('/');
  const lines = f.render().split('\n'), y = lines.findIndex((line: string) => line.includes('/ abc'));
  const x = lines[y].indexOf('/ abc') + 2;
  f.view.handleMouse({ type: 'press', button: 'left', x, y, screenX: x, screenY: y, width: 80, height: 24, shift: false, alt: false, ctrl: false });
  f.view.handleInput('x'); expect(f.state.query.general).toBe('xabc');
});

test('settings hub input works through the real regular-mode keyboard host without mouse capture', async () => {
  const f = await fixture();
  const { TuiMainScreen } = await import(`${runtimeNodeModules}/@earendil-works/pi-tui/dist/tui-main-screen.js`);
  const writes: string[] = [], terminal: any = { rows: 24, columns: 80, write: (value: string) => writes.push(value), showCursor() {}, hideCursor() {} };
  const host: any = new TuiMainScreen(terminal); host.requestRender = () => {};
  const overlay = host.showOverlay(f.view, { width: 80, maxHeight: 24, row: 0, col: 0, margin: 0 });
  try {
    f.render(); host.handleTerminalInput('\r'); host.handleTerminalInput('\x1b[B'); host.handleTerminalInput('\r'); expect(f.state.read().general.quietStartup).toBe('header');
    host.handleTerminalInput('\t'); expect(f.state.tab).toBe('search');
    expect(writes.join('')).not.toContain('\x1b[?1002h'); expect(writes.join('')).not.toContain('\x1b[?1006h');
  } finally { overlay.hide(); }
});
