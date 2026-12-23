import { normalizeContext } from '@earendil-works/pi-ai';
import { convertToLlm, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Key, matchesKey, stripTerminalSequences, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { registerOwner, type RegisteredOwner } from '@anorebel/pi-ano-shared';
import type { FeedbackAddon } from './feedback.js';
import type { SettingsRow } from '@anorebel/pi-ano-shared';

// Prompts follow Pringled's MIT-licensed helpers; policy/UI are local to this setup.
const PROMPTS = {
  recap: 'The user is returning to this session. In at most 40 words recap what was worked on, what got done, and what is next or waiting on them. Plain text, no preamble.',
  'heads-up': 'Look back at the last task. Flag one important tradeoff, assumption, unchecked result or out-of-scope change the user might have missed. Exclude anything already clear in the final reply and anything minor. At most 40 plain-text words, or exactly NONE.',
  next: 'Predict the obvious next message the user will type, in their language and tone, under 12 words. Return only that suggestion, no quotes or markdown. If no next step is obvious return NONE.',
};
type Helper = keyof typeof PROMPTS;
const names = Object.keys(PROMPTS) as Helper[];
const isHelper = (s: string): s is Helper => names.some(n => n === s);
const HEADS_UP = '✦ heads-up: ';
/** `"headsUp": { "send": true }` in Pi's settings.json (pi-heads-up's key) hands automatic notes to Pi instead of showing them. */
const sendHeadsUp = (pi: ExtensionAPI): boolean => {
  try { return (pi.getSettings?.() as { headsUp?: { send?: unknown } } | undefined)?.headsUp?.send === true; } catch { return false; }
};
type FocusTui = { focusedComponent?: { getText?: () => unknown }; hasOverlay?: () => boolean; requestRender?: () => void };

export default function helpers(pi: ExtensionAPI, addon?: Pick<FeedbackAddon, 'rows' | 'confirm' | 'set'>): void {
  const enabled = new Set<Helper>(), leases = new Set<string>();
  const requests = new Map<Helper, AbortController>();
  let alive = false, generation = 0, suggestion = '', userWork = false;
  let lastRequest: Parameters<typeof convertToLlm>[0] = [], reply: any, toolCount = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: ExtensionContext | undefined;
  let tui: FocusTui | undefined, stopInput: (() => void) | undefined, fromHeadsUp = false;
  let settingsOwner: RegisteredOwner | undefined;
  const setAutomatic = (name: Helper, value: boolean): void => {
    if (value) enabled.add(name);
    else { enabled.delete(name); requests.get(name)?.abort(); if (name === 'recap') clearTimeout(timer); }
  };
  const key = (name: Helper) => `pringled-${name}`;
  const blocked = () => {
    const query = { active: false }; pi.events.emit('local-permissions:prompt-state', query);
    return query.active || leases.size > 0;
  };
  const clear = (ctx?: ExtensionContext) => {
    generation++; clearTimeout(timer); timer = undefined;
    for (const request of requests.values()) request.abort(); requests.clear(); suggestion = '';
    if (ctx?.mode === 'tui') for (const name of names) ctx.ui.setWidget(key(name), undefined);
  };
  pi.events.on('local-permissions:ui-lease', (event: any) => {
    if (typeof event?.id !== 'string' || typeof event.active !== 'boolean') return;
    if (event.active) { leases.add(event.id); clear(current); } else leases.delete(event.id);
  });
  const show = (ctx: ExtensionContext, name: Helper, text?: string) => ctx.ui.setWidget(key(name), text ? (host, theme) => ({
    invalidate() {},
    render(width: number) {
      tui = host as FocusTui;
      // Like pi-next-prompt: typing hides the suggestion and clearing the draft brings it back.
      if (width < 1 || (name === 'next' && (suggestion !== text || ctx.ui.getEditorText() !== ''))) return [];
      const label = name === 'next' ? 'Next · Tab: ' : name === 'heads-up' ? HEADS_UP : `${name}: `;
      return wrapTextWithAnsi(label + text, width).slice(0, 4).map(row => truncateToWidth(theme.fg(name === 'heads-up' ? 'warning' : 'dim', row), width, ''));
    },
  }) : undefined);

  async function request(name: Helper, ctx: ExtensionContext, automatic = false): Promise<void> {
    if (!alive || ctx.mode !== 'tui' || !ctx.model || !ctx.isIdle() || ctx.hasPendingMessages() || blocked()) {
      ctx.ui.notify('Helpers need an idle local terminal with no active approval or dialog.', 'info'); return;
    }
    requests.get(name)?.abort();
    const controller = new AbortController(); requests.set(name, controller);
    const identity = [ctx.sessionManager.getSessionId(), ctx.sessionManager.getLeafId()] as const;
    const version = generation;
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
      const source = lastRequest.length && reply ? [...lastRequest, reply] : ctx.sessionManager.buildSessionProjection().messages;
      const ask = { role: 'user' as const, content: [{ type: 'text' as const, text: PROMPTS[name] }], timestamp: Date.now() };
      const level = pi.getThinkingLevel();
      const answer = await ctx.modelRegistry.streamSimple(ctx.model, normalizeContext({ messages: convertToLlm([...source, ask]) }), {
        reasoning: ctx.model.reasoning && level !== 'off' ? level : undefined,
        maxTokens: 2000, sessionId: identity[0], signal: controller.signal,
      }).result();
      if (!alive || controller.signal.aborted || generation !== version || requests.get(name) !== controller ||
          identity[0] !== ctx.sessionManager.getSessionId() || identity[1] !== ctx.sessionManager.getLeafId() ||
          !ctx.isIdle() || ctx.hasPendingMessages() || blocked() || answer.stopReason !== 'stop') return;
      let text = stripTerminalSequences(answer.content.map(part => part.type === 'text' ? part.text : '').join(''))
        .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["'`]|["'`]$/g, '');
      if (/^none\.?$/i.test(text)) text = '';
      if (name === 'next' && text.length > 100) text = '';
      if (name === 'next') suggestion = text;
      if (name === 'heads-up' && text && automatic && sendHeadsUp(pi)) { pi.sendUserMessage(HEADS_UP + text.slice(0, 1000)); return; }
      show(ctx, name, text.slice(0, 1000) || undefined);
    } catch {
      if (!controller.signal.aborted && alive && generation === version) ctx.ui.notify(`${name}: no helper result (provider unavailable or request failed).`, 'warning');
    } finally {
      clearTimeout(timeout); if (requests.get(name) === controller) requests.delete(name);
    }
  }
  for (const name of names) pi.registerCommand(name, {
    description: name === 'next' ? 'Suggest a next prompt; Tab or → (or /next accept) fills an empty draft without submitting' : `Request a ${name} (one extra current-model call)`,
    handler: async (args, ctx) => {
      if (name === 'next' && args.trim() === 'accept') {
        if (ctx.mode !== 'tui' || !alive || !ctx.isIdle() || ctx.hasPendingMessages() || blocked() || ctx.ui.getEditorText() !== '') {
          ctx.ui.notify('Suggestion not accepted: keep drafts and active dialogs unchanged.', 'info'); return;
        }
        if (suggestion) { ctx.ui.setEditorText(suggestion); suggestion = ''; show(ctx, 'next'); }
        return;
      }
      if (args.trim()) { ctx.ui.notify(`Usage: /${name}${name === 'next' ? ' [accept]' : ''}`, 'info'); return; }
      await request(name, ctx);
    },
  });
  pi.registerCommand('helpers', {
    description: 'Manual by default; /helpers <recap|heads-up|next> <on|off> opts in for this session (extra model usage)',
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/);
      if (args.trim()) {
        const [name = "", value = ""] = parts;
        if (parts.length !== 2 || !isHelper(name) || !['on', 'off'].includes(value)) { ctx.ui.notify('Usage: /helpers <recap|heads-up|next> <on|off>', 'info'); return; }
        setAutomatic(name, value === 'on');
      }
      ctx.ui.notify(`Helpers (extra model usage): ${names.map(n => `${n} ${enabled.has(n) ? 'automatic' : 'manual'}`).join(' · ')}. Opt-in resets on reload/session replacement.`, 'info');
    },
  });
  pi.on('context_with_system', async event => { lastRequest = event.messages; });
  pi.on('before_agent_start', async event => { userWork = event.messageType === 'user'; });
  pi.on('agent_start', async (_event, ctx) => { clear(ctx); reply = undefined; toolCount = 0; });
  pi.on('agent_end', async event => {
    reply = event.messages.at(-1); toolCount = event.messages.filter(m => m.role === 'toolResult').length;
    const first = event.messages.find(m => m.role === 'user');
    fromHeadsUp = JSON.stringify(first?.content ?? '').includes(HEADS_UP);
  });
  pi.on('agent_settled', async (_event, ctx) => {
    if (!alive || !userWork || ctx.mode !== 'tui' || reply?.role !== 'assistant' || reply.stopReason !== 'stop' || blocked()) return;
    if (enabled.has('next')) void request('next', ctx, true);
    // A run that answers a sent heads-up gets no second look, so notes can't loop.
    if (enabled.has('heads-up') && toolCount >= 3 && !fromHeadsUp) void request('heads-up', ctx, true);
    if (enabled.has('recap') && ctx.sessionManager.getBranch().filter(e => e.type === 'message' && e.message.role === 'user').length >= 3) {
      clearTimeout(timer); const version = generation;
      timer = setTimeout(() => { if (alive && generation === version && enabled.has('recap')) void request('recap', ctx); }, 180_000);
    }
  });
  pi.on('input', async (_event, ctx) => { clear(ctx); });
  pi.on('session_tree', async (_event, ctx) => { clear(ctx); lastRequest = []; reply = undefined; userWork = false; });
  pi.on('session_start', async (_event, ctx) => {
    clear(ctx); current = ctx; alive = true; enabled.clear(); leases.clear(); lastRequest = []; reply = undefined; userWork = false;
    stopInput?.(); stopInput = undefined;
    if (ctx.mode === 'tui' && typeof ctx.ui.onTerminalInput === 'function') stopInput = ctx.ui.onTerminalInput(data => {
      if (!suggestion || !alive) return undefined;
      // Only when the empty prompt editor itself has focus: dialogs, overlays and the settings hub keep Tab.
      const focused = tui?.focusedComponent;
      if (typeof focused?.getText !== 'function' || focused.getText() !== '' || tui?.hasOverlay?.() || blocked()) return undefined;
      if (matchesKey(data, Key.escape)) { suggestion = ''; show(ctx, 'next'); return undefined; }
      if (!matchesKey(data, Key.tab) && !matchesKey(data, Key.right)) return undefined;
      ctx.ui.setEditorText(suggestion); suggestion = ''; show(ctx, 'next');
      return { consume: true };
    });
    settingsOwner?.dispose();
    try {
      // The hub's Helpers tab; flags stay session-only and shared with /helpers.
      settingsOwner = registerOwner(pi, ctx.sessionManager.getSessionId(), {
        id: 'helpers', title: 'Helpers', tabs: ['helpers'],
        rows: () => names.map(name => ({ id: `helpers:${name}`, label: `Automatic ${name}`, group: 'Session opt-ins', scope: 'Session' as const, kind: 'toggle' as const,
          value: enabled.has(name), help: 'Automatic helpers use extra current-model requests. Manual by default; resets on reload or session replacement.' }) as SettingsRow).concat(addon?.rows() ?? []),
        confirm: (id, value) => addon?.confirm(id, value),
        set(id, value) {
          if (addon && id.startsWith('helpers:feedback-')) return addon.set(id, value);
          const name = id.slice('helpers:'.length);
          if (!id.startsWith('helpers:') || !isHelper(name) || typeof value !== 'boolean') throw new Error('Invalid helper setting');
          setAutomatic(name, value);
        },
      });
    } catch { settingsOwner = undefined; /* the settings hub is optional */ }
  });
  pi.on('session_shutdown', async (_event, ctx) => { alive = false; stopInput?.(); stopInput = undefined; tui = undefined; settingsOwner?.dispose(); settingsOwner = undefined; clear(ctx); current = undefined; leases.clear(); });
}
