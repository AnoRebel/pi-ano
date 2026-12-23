import { test, expect } from 'bun:test';
import { agentDir, loadLocal, sdk, tui } from '../../../../tests/preload.ts';
async function fixture() {
  const { default: helpers }: any = await loadLocal.import(`../packages/misc/src/pringled/helpers.ts`);
  const handlers = new Map<string, Function[]>(), commands = new Map<string, any>(), widgets = new Map<string, any>();
  const requests: any[] = [], notices: string[] = [], sent: string[] = []; let draft = '', leaf = 'a', approval = false, send = false;
  const inputs: Function[] = []; const editor = { getText: () => draft }; const host: any = { focusedComponent: editor, hasOverlay: () => false };
  const events = sdk.createEventBus(); events.on('local-permissions:prompt-state', (q: any) => { q.active = approval; });
  const { createOwnerRegistry, OWNER_REGISTER_EVENT }: any = await loadLocal.import(`../packages/ui/src/hub/owners/v2.ts`);
  const registry = createOwnerRegistry(); events.on(OWNER_REGISTER_EVENT, (request: any) => { request.result = registry.register(request); });
  const pi: any = { events, on: (n: string, f: Function) => handlers.set(n, [...handlers.get(n) ?? [], f]),
    registerCommand: (n: string, v: any) => commands.set(n, v), getThinkingLevel: () => 'off',
    getSettings: () => ({ headsUp: { send } }), sendUserMessage: (t: string) => sent.push(t),
    registerShortcut() { throw Error('No new shortcuts'); }, registerTool() { throw Error('No new tools'); } };
  const reply: any = { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], stopReason: 'stop', timestamp: 1 };
  const ctx: any = { mode: 'tui', hasUI: true, isIdle: () => true, hasPendingMessages: () => false,
    model: { id: 'fake', reasoning: false },
    sessionManager: { getSessionId: () => 's', getLeafId: () => leaf,
      getBranch: () => [1,2,3].map(() => ({ type: 'message', message: { role: 'user' } })),
      buildSessionProjection: () => ({ messages: [reply] }) },
    modelRegistry: { streamSimple: (_m: any, _c: any, opts: any) => {
      let resolve!: (v: any) => void; const result = new Promise(r => { resolve = r; }); requests.push({ opts, resolve }); return { result: () => result };
    } },
    ui: { setWidget: (k: string, f: any) => widgets.set(k, f), getEditorText: () => draft, setEditorText: (v: string) => { draft = v; },
      notify: (s: string) => notices.push(s), onTerminalInput: (f: Function) => { inputs.push(f); return () => inputs.splice(inputs.indexOf(f), 1); }, setEditorComponent() { throw Error('Must keep Atelier editor'); },
      setWorkingMessage() { throw Error('Must keep Atelier activity'); } } };
  helpers(pi);
  const emit = async (n: string, e: any = {}) => { for (const f of handlers.get(n)!) await f(e, ctx); };
  await emit('session_start');
  const command = (n: string, args = '') => commands.get(n).handler(args, ctx);
  const settle = async () => { await emit('before_agent_start', { messageType: 'user' }); await emit('agent_start'); await emit('agent_end', { messages: [...Array(3).fill({ role: 'toolResult' }), reply] }); await emit('agent_settled'); };
  const answer = async (text: string, index = requests.length - 1) => { requests[index].resolve({ stopReason: 'stop', content: [{ type: 'text', text }] }); for (let i=0;i<8;i++) await Promise.resolve(); };
  const key = (data: string) => inputs.map(f => f(data)).find(Boolean);
  const render = (name: string) => widgets.get(name)?.(host, { fg: (_: string, t: string) => t }).render(80) ?? [];
  return { emit, command, settle, requests, widgets, answer, notices, events, registry, sent, key, render, host, send: (v: boolean) => { send = v; },
    draft: (v?: string) => v === undefined ? draft : (draft = v), leaf: (v: string) => { leaf = v; }, approval: (v: boolean) => { approval = v; } };
}

test('Pringled helpers make zero model requests by default, and opt-in resets on reload', async () => {
  const f = await fixture();
  try {
    await f.settle(); expect(f.requests).toHaveLength(0);
    await f.command('helpers', 'next on'); await f.settle(); expect(f.requests).toHaveLength(1); await f.answer('Run the tests');
    await f.emit('session_start'); await f.settle(); expect(f.requests).toHaveLength(1);
  } finally { await f.emit('session_shutdown'); }
});

test('Pringled helpers accept suggestions only explicitly into empty drafts, never during approval', async () => {
  const f = await fixture();
  try {
    const pending = f.command('next'); expect(f.requests).toHaveLength(1); await f.answer('Review the changes'); await pending;
    f.draft('my draft'); await f.command('next', 'accept'); expect(f.draft()).toBe('my draft');
    f.draft(''); f.approval(true); await f.command('next', 'accept'); expect(f.draft()).toBe('');
    f.approval(false); await f.command('next', 'accept'); expect(f.draft()).toBe('Review the changes');
    expect(f.widgets.get('pringled-next')).toBeUndefined();
  } finally { await f.emit('session_shutdown'); }
});

test('Pringled helpers abort requests and reject late publication after input, tree changes and shutdown', async () => {
  for (const event of ['input', 'session_tree', 'session_shutdown']) {
    const f = await fixture(); const pending = f.command('recap');
    await f.emit(event); expect(f.requests[0].opts.signal.aborted).toBe(true);
    await f.answer('stale recap'); await pending; expect(f.widgets.get('pringled-recap')).toBeUndefined();
    await f.emit('session_shutdown');
  }
});

test('Pringled helpers reject late results when leaf identity changed without an event', async () => {
  const f = await fixture(); const pending = f.command('heads-up'); f.leaf('b'); await f.answer('stale warning'); await pending;
  expect(f.widgets.get('pringled-heads-up')).toBeUndefined(); await f.emit('session_shutdown');
});

test('Pringled helpers bound widgets on narrow screens and do not render NONE notes', async () => {
  const f = await fixture();
  try {
    let pending = f.command('recap'); await f.answer('A long recap '.repeat(30)); await pending;
    const factory = f.widgets.get('pringled-recap'); expect(factory).toBeFunction();
    const view = factory({}, { fg: (_c: string, s: string) => s });
    for (const width of [1, 5, 20, 80]) for (const row of view.render(width)) expect(tui.visibleWidth(row)).toBeLessThanOrEqual(width);
    pending = f.command('heads-up'); await f.answer('NONE'); await pending; expect(f.widgets.get('pringled-heads-up')).toBeUndefined();
  } finally { await f.emit('session_shutdown'); }
});

test('Pringled helpers skip default/background completion and active UI leases', async () => {
  const f = await fixture();
  try {
    await f.command('helpers', 'next on');
    await f.emit('before_agent_start', { messageType: 'custom' }); await f.emit('agent_end', { messages: [{ role: 'assistant', stopReason: 'stop' }] }); await f.emit('agent_settled');
    expect(f.requests).toHaveLength(0);
    f.events.emit('local-permissions:ui-lease', { id: 'some-dialog', active: true });
    await f.command('recap'); expect(f.requests).toHaveLength(0);
  } finally { await f.emit('session_shutdown'); }
});

test('helpers register a settings owner so the hub shows a Helpers tab sharing the manual command flags', async () => {
  const f = await fixture();
  const { availableHubTabs }: any = await loadLocal.import(`../packages/ui/src/hub/owners/v2.ts`);
  const owner = () => f.registry.list('s').find((entry: any) => entry.id === 'helpers');
  const values = () => Object.fromEntries(owner().rows().map((row: any) => [row.id, row.value]));
  try {
    expect(availableHubTabs(f.registry, 's')).toContain('helpers');
    expect(owner().rows().every((row: any) => row.kind === 'toggle' && row.scope === 'Session')).toBe(true);
    expect(values()).toEqual({ 'helpers:recap': false, 'helpers:heads-up': false, 'helpers:next': false });
    f.events.emit('local-permissions:ui-lease', { id: 'settings-hub', active: true });
    owner().set('helpers:recap', true); owner().set('helpers:next', true);
    await f.command('helpers', 'heads-up on');
    expect(values()).toEqual({ 'helpers:recap': true, 'helpers:heads-up': true, 'helpers:next': true });
    await f.command('helpers'); expect(f.notices.at(-1)).toContain('next automatic'); expect(f.requests).toHaveLength(0);
    for (const [id, value] of [['helpers:unknown', true], ['helpers:next', 'yes']] as const) expect(() => owner().set(id, value)).toThrow();
    await f.emit('session_start'); expect(f.registry.list('s').filter((entry: any) => entry.id === 'helpers')).toHaveLength(1);
    expect(values()).toEqual({ 'helpers:recap': false, 'helpers:heads-up': false, 'helpers:next': false });
    await f.emit('session_shutdown'); expect(owner()).toBeUndefined();
  } finally { await f.emit('session_shutdown'); }
});

test('settings hub owners helper off cancels optional work without scheduling new provider requests', async () => {
  const f = await fixture();
  try {
    const owner = f.registry.list('s').find((entry: any) => entry.id === 'helpers');
    owner.set('helpers:next', true);
    expect(f.requests).toHaveLength(0); await f.settle(); expect(f.requests).toHaveLength(1);
    owner.set('helpers:next', false);
    expect(f.requests[0].opts.signal.aborted).toBe(true);
    await f.answer('late optional suggestion'); expect(f.widgets.get('pringled-next')).toBeUndefined();
    await f.command('helpers'); expect(f.notices.at(-1)).toContain('next manual'); expect(f.requests).toHaveLength(1);
  } finally { await f.emit('session_shutdown'); }
});

test('Tab or → takes the next suggestion into the empty focused editor; typing hides it, Esc dismisses', async () => {
  const f = await fixture();
  try {
    const pending = f.command('next'); await f.answer('Run the tests'); await pending;
    expect(f.render('pringled-next').join('')).toContain('Next · Tab: Run the tests');
    f.draft('x'); expect(f.render('pringled-next')).toEqual([]); expect(f.key('\t')).toBeUndefined(); f.draft('');
    expect(f.render('pringled-next').join('')).toContain('Run the tests');
    const editor = f.host.focusedComponent; f.host.focusedComponent = { other: true };
    expect(f.key('\t')).toBeUndefined(); f.host.focusedComponent = editor;
    f.approval(true); expect(f.key('\t')).toBeUndefined(); f.approval(false);
    expect(f.key('\t')).toEqual({ consume: true }); expect(f.draft()).toBe('Run the tests');
    expect(f.key('\t')).toBeUndefined();
    f.draft(''); const again = f.command('next'); await f.answer('Commit it'); await again; f.render('pringled-next');
    expect(f.key('\x1b')).toBeUndefined(); expect(f.key('\x1b[C')).toBeUndefined(); expect(f.draft()).toBe('');
  } finally { await f.emit('session_shutdown'); }
});

test('heads-up send mode hands automatic notes to Pi once, never manual ones or answers to a note', async () => {
  const f = await fixture();
  try {
    f.send(true); await f.command('helpers', 'heads-up on');
    await f.settle(); await f.answer('The rename broke an import.');
    expect(f.sent).toEqual(['✦ heads-up: The rename broke an import.']); expect(f.widgets.get('pringled-heads-up')).toBeUndefined();
    const manual = f.command('heads-up'); await f.answer('Shown, not sent.'); await manual;
    expect(f.sent).toHaveLength(1); expect(f.render('pringled-heads-up').join('')).toContain('Shown, not sent.');
    const count = f.requests.length;
    await f.emit('before_agent_start', { messageType: 'user' }); await f.emit('agent_start');
    await f.emit('agent_end', { messages: [{ role: 'user', content: '✦ heads-up: x' }, ...Array(3).fill({ role: 'toolResult' }), { role: 'assistant', stopReason: 'stop', content: [] }] });
    await f.emit('agent_settled'); expect(f.requests.length).toBe(count);
  } finally { await f.emit('session_shutdown'); }
});
