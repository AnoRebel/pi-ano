import { getAgentDir, SettingsManager, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Editor, SelectList, stripTerminalSequences, truncateToWidth, wrapTextWithAnsi, type Component, type Focusable, type SelectItem } from '@earendil-works/pi-tui';

/** The host's editor: `instanceof Editor` fails when this package resolves its own pi-tui copy. */
const isEditorLike = (focus: unknown): boolean =>
  focus instanceof Editor || (!!focus && typeof (focus as { getText?: unknown }).getText === 'function' && typeof (focus as { setText?: unknown }).setText === 'function');
import { getDisplaySettingsViewportHeight } from './layout.js';
import { mountDialog } from '../index.js';
import { dialogPlacement, type SettingsOwner } from '@anorebel/pi-ano-shared';
import { createGeneralBackend, buildHubRows, resolveHubHandoff, CUSTOM_EDITOR, editorWarning, normalizeEditorCommand } from './providers.js';
import { join } from 'node:path';
import { createModelsOwner, createToolsOwner } from './owners/native.js';
import { createMcpOwner, MCP_STATUS_EVENT, type McpStatusServer } from './owners/mcp.js';
import { createJobsOwner } from './owners/jobs.js';
import { createHoarderOwner } from './owners/hoarder.js';
import { createLensOwner } from './owners/lens.js';
import { availableHubTabs, createOwnerRegistry, registerOwner, OWNER_REGISTER_EVENT } from './owners/v2.js';
import { createHubState } from './state.js';
import { createSettingsHubView, type HubAction } from './view.js';
import type { HubEdit, HubRow, HubTab, RowValue } from './contracts.js';
import { modelChoices } from './editors.js';

const safeError = (error: unknown): string => error instanceof SyntaxError ? 'Invalid settings JSON; fix the file before saving.'
  : stripTerminalSequences(error instanceof Error ? error.message : 'Settings operation failed').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 240);
const inert: Component = { render: () => [], invalidate() {} };
/** The confirmation line's value: choice labels, On/Off, never a secret. */
export function describeValue(row: HubRow, value: RowValue): string {
  if (row.kind === 'secret') return value ? 'saved (hidden)' : 'cleared';
  const label = (entry: RowValue): string => String(row.choices?.find(choice => choice.value === entry)?.label ?? entry);
  if (Array.isArray(value)) return value.length ? value.map(label).join(row.ordered ? ' → ' : ', ') : 'none';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (value === '' && (row.kind === 'model' || row.optional)) return 'Off';
  return label(value as RowValue);
}
export default function settingsHub(pi: ExtensionAPI, dependencies: { createGeneral?: (ctx: ExtensionContext) => ReturnType<typeof createGeneralBackend> } = {}): void {
  let generation = 0, active: { id: string; sessionId: string; cancel(): void } | undefined, question = false;
  const leases = new Set<string>();
  let mcpServers: McpStatusServer[] | undefined;
  pi.events.on(MCP_STATUS_EVENT, (snapshot: any) => { mcpServers = Array.isArray(snapshot?.servers) ? snapshot.servers.filter((server: any) => typeof server?.name === 'string' && typeof server?.status === 'string') : undefined; });
  pi.events.on('local-permissions:ui-lease', (event: any) => {
    if (typeof event?.id !== 'string' || typeof event.active !== 'boolean') return;
    if (event.active) { leases.add(event.id); if (active && active.id !== event.id) active.cancel(); }
    else leases.delete(event.id);
  });
  pi.events.on('rpiv:ask-user:blocked', (event: any) => { if (typeof event?.active === 'boolean') { question = event.active; if (question) active?.cancel(); } });
  const registry = createOwnerRegistry();
  const ownerSessions = new Set<string>();
  pi.events.on(OWNER_REGISTER_EVENT, (request: any) => {
    if (request && typeof request === 'object' && request.result === undefined) {
      request.result = registry.register(request);
      if (typeof request.sessionId === 'string') ownerSessions.add(request.sessionId);
    }
  });
  const waits = new Map<string, string>();
  pi.events.on('local-permissions:human-wait:v1', (event: any) => {
    if (event?.version !== 1 || typeof event.sessionId !== 'string' || typeof event.waitId !== 'string' ||
        !['permission', 'question'].includes(event.kind) || typeof event.active !== 'boolean') return;
    if (event.active) { waits.set(event.waitId, event.sessionId); if (active && active.sessionId === event.sessionId) active.cancel(); }
    else if (waits.get(event.waitId) === event.sessionId) waits.delete(event.waitId);
  });
  const blocked = (sessionId: string): boolean => { const query = { active: false }; pi.events.emit('local-permissions:prompt-state', query); return query.active || question || [...waits.values()].includes(sessionId); };
  const retire = (reset = false): void => { generation++; active?.cancel(); if (reset) { leases.clear(); waits.clear(); question = false; } };
  let nativeOwners: { dispose(): void }[] = [];
  pi.on('session_start', (_event, ctx) => {
    nativeOwners.forEach(entry => entry.dispose());
    nativeOwners = [];
    let sessionId: string | undefined;
    try { sessionId = ctx.sessionManager.getSessionId(); } catch { /* unknown session: every owner is stale */ }
    // Packages that load before the hub register in their own session_start; keep the current session's owners.
    for (const stale of [...ownerSessions]) if (stale !== sessionId) { registry.clear(stale); ownerSessions.delete(stale); }
    if (sessionId === undefined) { retire(true); return; }
    try {
      const jobs = createJobsOwner(pi, ctx);
      // Rows of third-party packages appear only while the package is in Pi's settings.
      const inPackages = (name: string): boolean => {
        try { return JSON.stringify((pi.getSettings?.() as { packages?: unknown } | undefined)?.packages ?? []).includes(name); } catch { return false; }
      };
      const hoarderInstalled = (): boolean => inPackages('pi-session-hoarder');
      const hoarder = createHoarderOwner(hoarderInstalled);
      nativeOwners.push(registerOwner(pi, sessionId, createModelsOwner(pi, ctx, () => SettingsManager.create(ctx.cwd, getAgentDir(), { projectTrusted: ctx.isProjectTrusted() }) as never)), registerOwner(pi, sessionId, createToolsOwner(pi)), registerOwner(pi, sessionId, createMcpOwner(pi, ctx.cwd, () => mcpServers)), registerOwner(pi, sessionId, jobs), { dispose: () => jobs.dispose() });
      void jobs.start();
      if (hoarderInstalled()) { nativeOwners.push(registerOwner(pi, sessionId, hoarder)); hoarder.start(); }
      if (inPackages('pi-lens')) nativeOwners.push(registerOwner(pi, sessionId, createLensOwner()));
    } catch { /* owners are optional */ }
    retire(true);
  });
  pi.on('session_shutdown', () => retire(true));
  pi.on('session_tree', () => retire());
  pi.on('input', () => retire());
  pi.on('agent_start', () => retire());
  pi.registerCommand('settings-hub', {
    description: 'Unified native settings: explicit User Save, Session Apply and safe command preparation',
    handler: async (args, ctx) => {
      if (args.trim()) { ctx.ui.notify('Usage: /settings-hub', 'info'); return; }
      if (ctx.mode !== 'tui' || !ctx.hasUI || !ctx.isIdle() || ctx.hasPendingMessages() || blocked(ctx.sessionManager.getSessionId()) || leases.size || active) {
        ctx.ui.notify('Settings hub needs an idle local terminal with no active approval, question or owned dialog.', 'info'); return;
      }
      const token = generation, sessionId = ctx.sessionManager.getSessionId();
      // Metadata appends advance the leaf too; only actual tree/session lifecycle events retire preferences.
      const current = (): boolean => generation === token && ctx.sessionManager.getSessionId() === sessionId;
      const id = `settings-hub:${crypto.randomUUID()}`;
      let closed = false, leased = false, done: (() => void) | undefined, handoff: string | undefined, reloadAfter = false;
      let settle!: () => void; const settlement = new Promise<void>(resolve => { settle = resolve; });
      const saving = new Set<HubTab>();
      const complete = (command?: string): void => {
        if (closed) return; closed = true; handoff = command;
        if (leased) { leased = false; pi.events.emit('local-permissions:ui-lease', { id, active: false }); }
        if (active === run) active = undefined;
        try { done?.(); } catch { handoff = undefined; /* Never prepare a command over a host that failed to close. */ }
        settle();
      };
      const run = { id, sessionId, cancel: () => complete() }; active = run;
      try {
        const general = dependencies.createGeneral?.(ctx) ?? createGeneralBackend(SettingsManager.create(ctx.cwd, getAgentDir(), { projectTrusted: ctx.isProjectTrusted() }), { settingsPath: join(getAgentDir(), 'settings.json') });
        const nativeTabs: HubTab[] = ['general', 'models', 'tools'];
        const tabs = availableHubTabs(registry, sessionId);
        // Only General is drafted here; every owner tab applies its rows through the owner's set().
        const state = createHubState({ general: general.read().values }, { general: general.read().defaults }, tabs);
        let confirmation: SelectList | undefined, confirmationRows = 2, notice = '', requestRender = (): void => {}, reloadPending = false;
        // The open question: the discard prompt or an owner's confirmation before a change that relaxes a protection.
        let question: { title: string; message: string; items: SelectItem[]; preselect: number; onSelect(value: string): void } | undefined;
        const live = (): boolean => !closed && active === run && current();
        const rows = (tab = state.tab) => {
          const ownerRows = registry.rows(sessionId, tab);
          if (!nativeTabs.includes(tab)) return ownerRows;
          if ((tab === 'models' || tab === 'tools') && ownerRows.length > 0) return ownerRows;
          return buildHubRows({ tab, snapshot: state.read(), commands: pi.getCommands(), general: general.read(), ownerRows,
            model: ctx.model ? { id: ctx.model.id, provider: ctx.model.provider, thinkingLevel: pi.getThinkingLevel() } : undefined });
        };
        const listFor = (capacity: number): SelectList => {
          const theme = ctx.ui.theme, list = new SelectList(question!.items, capacity,
            { selectedPrefix: text => theme.fg('accent', text), selectedText: text => theme.fg('accent', text), description: text => theme.fg('muted', text), scrollInfo: text => text, noMatch: text => text });
          list.onCancel = () => { confirmation = undefined; question = undefined; requestRender(); };
          list.onSelect = item => { const pending = question; confirmation = undefined; question = undefined; requestRender(); pending?.onSelect(item.value); };
          return list;
        };
        const ask = (next: NonNullable<typeof question>): void => {
          question = next; confirmationRows = 2; confirmation = listFor(2); confirmation.setSelectedIndex(next.preselect); requestRender();
        };
        const headerLines = (width: number, height: number): string[] => height <= 1 || !question ? []
          : [ctx.ui.theme.bold(question.title), ...(question.message ? wrapTextWithAnsi(question.message, Math.max(1, width)).map(line => ctx.ui.theme.fg('muted', line)) : [])]
            .slice(0, Math.max(1, height - Math.min(question.items.length, 2)));
        const applyEdit = (edit: HubEdit): void => {
          state.change(edit); requestRender();
        };
        const close = (command?: string): void => {
          if (saving.size) { notice = 'Wait for the current save before closing.'; requestRender(); return; }
          if (state.dirtyTabs().length === 0) { complete(command); return; }
          ask({ title: 'Discard unsaved changes?', message: '', preselect: 0,
            items: [{ value: 'keep', label: 'Keep editing' }, { value: 'discard', label: 'Discard pending changes', description: 'Persisted User defaults and applied session choices remain.' }],
            onSelect: value => { if (value === 'discard') complete(command); } });
        };
        // Owner tabs apply at once; the last change per tab can be undone through the same owner and confirmation.
        const undoable = new Map<HubTab, { owner: SettingsOwner; row: HubRow; previous: RowValue }>();
        const ownerOf = (tab: HubTab, id: string): SettingsOwner | undefined =>
          registry.list(sessionId).find(entry => entry.tabs.includes(tab) && entry.rows().some(item => item.id === id));
        const applyOwner = (tab: HubTab, owner: SettingsOwner, row: HubRow, value: RowValue, undo = false): void => {
          const apply = (): void => {
            void Promise.resolve().then(() => owner.set!(row.id, value)).then(message => {
              if (!live()) return;
              if (undo) undoable.delete(tab);
              else if (row.kind !== 'action' && row.kind !== 'secret') undoable.set(tab, { owner, row, previous: row.value });
              if (row.reload) reloadPending = true;
              notice = `✓ ${typeof message === 'string' && message ? (row.reload ? message.replace(/\s*[·;]\s*applies after \/reload/i, '') : message) : `${row.label}: ${describeValue(row, value)}`}${undo ? ' (undone)' : ''}${row.reload ? ' · ↻ Ctrl+R reloads now' : ''}`;
              requestRender();
            }).catch((error: unknown) => { if (live()) { notice = `✗ ${row.label}: ${safeError(error)}`; requestRender(); } });
          };
          const confirm = owner.confirm?.(row.id, value);
          if (!confirm) { apply(); return; }
          ask({ title: confirm.title, message: confirm.message, preselect: 0,
            items: [{ value: 'cancel', label: 'Cancel', description: 'Nothing changes' }, { value: 'confirm', label: 'Confirm' }],
            onSelect: choice => { if (choice === 'confirm' && live()) apply(); else { notice = `${row.label} unchanged.`; requestRender(); } } });
        };
        const perform = async (action: HubAction, command?: string): Promise<void> => {
          if (!live()) { complete(); return; }
          try {
            if (action === 'close') { close(); return; }
            if (action === 'reload') {
              if (state.dirtyTabs().length) { notice = 'Save or undo the General changes before reloading.'; requestRender(); return; }
              reloadAfter = true; close(); return;
            }
            if (action === 'handoff') {
              const allowed = command && resolveHubHandoff(command, pi.getCommands());
              if (!allowed) throw new Error('Command owner is no longer available');
              close(allowed); return;
            }
            const tab = state.tab;
            if (tab !== 'general' && action === 'undo') {
              const last = undoable.get(tab);
              if (!last) { notice = 'Nothing to undo on this tab.'; requestRender(); return; }
              const row = rows(tab).find(item => item.id === last.row.id) ?? last.row;
              applyOwner(tab, last.owner, row, last.previous, true); return;
            }
            if (tab !== 'general' || saving.has(tab)) return;
            if (action === 'undo') state.markApplied(tab, general.read().values);
            else if (action === 'defaults') state.restoreDefaults(tab);
            else if (action === 'save') {
              saving.add(tab); requestRender();
              try {
                const before = general.read().values.externalEditor;
                const saved = await general.save(state.read().general); if (live()) state.markApplied(tab, saved.values);
                // Pi reads externalEditor into its own SettingsManager at startup and on /reload only.
                if (saved.values.externalEditor !== before) reloadPending = true;
                if (live()) notice = `User defaults saved; higher-priority overrides remain unchanged.${saved.values.externalEditor !== before ? ' · ↻ Ctrl+R reloads now so Ctrl+G uses the new editor' : ''}`;
              } catch (error) {
                if (live()) {
                  const draft = state.read().general;
                  state.markApplied(tab, general.read().values);
                  state.change({ tab, patch: draft });
                }
                throw error;
              } finally { saving.delete(tab); }
            }
            if (live()) requestRender();
          } catch (error) { if (live()) { notice = `Settings operation failed: ${safeError(error)}`; requestRender(); } }
        };
        const hostPromise = mountDialog<void>(ctx.ui, (tui, _theme, _keys, hostDone) => {
          done = () => hostDone();
          const focus = 'getFocusedComponent' in tui && typeof tui.getFocusedComponent === 'function' ? tui.getFocusedComponent() : null;
          const ownColumn = (tui as unknown as Record<string, unknown>).__piAnoColumnLease === true;
          if (!live() || blocked(sessionId) || leases.size || (tui.hasOverlay() && !ownColumn && !isEditorLike(focus))) {
            ctx.ui.notify('Another owned modal is active; close it before opening settings.', 'info'); complete(); return inert;
          }
          leased = true; pi.events.emit('local-permissions:ui-lease', { id, active: true });
          let view!: Component & Focusable;
          requestRender = () => { view?.invalidate(); if (live()) tui.requestRender(); };
          view = createSettingsHubView({ state, tabs, getTheme: () => ctx.ui.theme,
            getViewport: () => ({ width: tui.terminal.columns, height: getDisplaySettingsViewportHeight(tui.terminal.rows) }),
            getRows: tab => rows(tab), isSaving: tab => saving.has(tab), requestRender: () => tui.requestRender(), getNotice: () => notice,
            onAction: (action, command) => { void perform(action, command); },
            notify(text) { notice = text; requestRender(); },
            getModelChoices() {
              try { return modelChoices(ctx.modelRegistry.getAvailable()); } catch { return []; }
            },
            canUndo: tab => undoable.has(tab),
            reloadPending: () => reloadPending,
            onChange(row, value) {
              if (!live() || saving.has(state.tab)) return;
              try {
                const tab = state.tab, actual = rows().find(item => item.id === row.id);
                if (!actual) { notice = `${row.label} is no longer available.`; requestRender(); return; }
                if (actual.unavailable) { notice = `${actual.label}: ${actual.unavailable}`; requestRender(); return; }
                if (actual.kind === 'readonly' || actual.kind === 'handoff') return;
                const owner = ownerOf(tab, actual.id);
                if (owner) {
                  if (!owner.set) { notice = `${actual.label} is read-only. ${actual.changeHint ?? actual.help}`; requestRender(); return; }
                  applyOwner(tab, owner, actual, value);
                  return;
                }
                if (tab === 'general') {
                  if (actual.id === 'externalEditor' && value === CUSTOM_EDITOR) {
                    state.focus.general = 'externalEditorCommand';
                    notice = 'Custom editor: press Enter on Ctrl+G command and type it.'; requestRender(); return;
                  }
                  const editor = actual.id === 'externalEditor' || actual.id === 'externalEditorCommand';
                  const next = editor ? normalizeEditorCommand(String(value)) : value, warning = editor && next ? editorWarning(String(next)) : undefined;
                  applyEdit({ tab: 'general', patch: { [editor ? 'externalEditor' : row.id]: next } });
                  notice = `${actual.label}: ${editor ? next || 'Default' : describeValue(actual, value)} · unsaved, Save applies${warning ? ` · ⚠ ${warning}` : ''}`; requestRender();
                }
              } catch (error) { notice = `✗ ${safeError(error)}`; requestRender(); }
            },
          });
          const check = (): boolean => { if (!live()) { complete(); return false; } return true; };
          return {
            get focused() { return view.focused; }, set focused(value: boolean) { view.focused = value; },
            render(width) {
              if (!check()) return [];
              if (!confirmation || !question) return view.render(width);
              const height = getDisplaySettingsViewportHeight(tui.terminal.rows), header = headerLines(width, height);
              const capacity = Math.min(question.items.length, Math.max(1, height - header.length));
              if (capacity !== confirmationRows) {
                const selected = confirmation.getSelectedItem()?.value;
                confirmationRows = capacity; confirmation = listFor(capacity);
                confirmation.setSelectedIndex(Math.max(0, question.items.findIndex(item => item.value === selected)));
              }
              return [...header, ...confirmation.render(width)].slice(0, height).map(line => truncateToWidth(line, width, ''));
            },
            handleInput(data) { if (check()) { if (confirmation) confirmation.handleInput(data); else view.handleInput!(data); } },
            handleMouse(event) {
              if (!check()) return;
              if (!confirmation) return view.handleMouse?.(event);
              if (event.shift || event.alt || event.ctrl) return;
              const header = headerLines(event.width, getDisplaySettingsViewportHeight(tui.terminal.rows)).length;
              if (event.y < header) return event.type === 'wheel' ? { handled: true, render: false } : undefined;
              return confirmation.handleMouse({ ...event, y: event.y - header, height: Math.max(0, event.height - header) });
            },
            invalidate: () => { view.invalidate(); confirmation?.invalidate(); },
            dispose: () => complete(),
          };
        }, { placement: dialogPlacement('settings') });
        await Promise.race([hostPromise, settlement]);
      } catch (error) { if (current() && !closed) ctx.ui.notify(safeError(error), 'error'); }
      finally { complete(handoff); }
      // Ctrl+R / Reload now: the hub is closed first, then Pi reloads (the same as /reload).
      if (reloadAfter && current() && !active) {
        const reload = (ctx as { reload?: () => Promise<void> }).reload;
        if (typeof reload === 'function') { try { await reload.call(ctx); } catch (error) { ctx.ui.notify(`Reload failed: ${safeError(error)}`, 'error'); } }
        else if (ctx.ui.getEditorText() === '') ctx.ui.setEditorText('/reload');
        else ctx.ui.notify('Run /reload to apply the ↻ changes.', 'info');
        return;
      }
      if (handoff && current() && !active) {
        if (!resolveHubHandoff(handoff, pi.getCommands())) ctx.ui.notify('Command owner unavailable; no command prepared.', 'info');
        else if (leases.size || blocked(sessionId) || !ctx.isIdle() || ctx.hasPendingMessages()) ctx.ui.notify(`No command prepared. Run ${handoff} when ready.`, 'info');
        else if (ctx.ui.getEditorText() === '') ctx.ui.setEditorText(handoff);
        else ctx.ui.notify(`Draft preserved. Run ${handoff} when ready.`, 'info');
      }
    },
  });
}
