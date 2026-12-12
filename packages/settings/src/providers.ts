import { SettingsManager, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import type { GeneralValues, HubTab, HubSnapshot, HubRow } from './contracts.js';
const message = (errors:ReturnType<SettingsManager['drainErrors']>):string => errors.map(entry=>entry.error instanceof SyntaxError?'Native settings contain invalid JSON':entry.error instanceof Error?entry.error.message:'Native settings could not be saved').join('; ');
const valid = (value:GeneralValues):boolean => [true,false,'header'].includes(value.quietStartup) && typeof value.collapseChangelog==='boolean';
export function createGeneralBackend(manager:SettingsManager) {
  const product=SettingsManager.inMemory({});
  const defaults:GeneralValues={quietStartup:product.getQuietStartup(),collapseChangelog:product.getCollapseChangelog()};
  const load = () => {
    const user=manager.getGlobalSettings(), project=manager.getProjectSettings();
    return { values:{quietStartup:user.quietStartup??defaults.quietStartup,collapseChangelog:user.collapseChangelog??defaults.collapseChangelog},
      effective:{quietStartup:manager.getQuietStartup(),collapseChangelog:manager.getCollapseChangelog()},
      sources:{quietStartup:project.quietStartup!==undefined?'Project':user.quietStartup!==undefined?'User':'Product',collapseChangelog:project.collapseChangelog!==undefined?'Project':user.collapseChangelog!==undefined?'User':'Product'} };
  };
  let committed=load();
  // Parse errors may quote private file contents; the hub never exposes that text.
  const blocked=manager.drainErrors().length?'Native settings could not be read; fix the settings file before saving.':!valid(committed.values)?'Invalid native startup settings':'';
  return {
    read:()=>structuredClone({...committed,defaults,error:blocked||undefined}),
    async save(draft:GeneralValues) {
      if (blocked) throw new Error(blocked);
      if (!draft || !valid(draft) || Object.keys(draft).some(key=>!['quietStartup','collapseChangelog'].includes(key))) throw new Error('Invalid General settings');
      await manager.reload();
      const before = message(manager.drainErrors());
      if (before) throw new Error(before);
      manager.setQuietStartup(draft.quietStartup); manager.setCollapseChangelog(draft.collapseChangelog);
      await manager.flush(); const errors=message(manager.drainErrors());
      if (errors) {
        // Setters update memory before disk; never report that cache as persisted after a failed write.
        await manager.reload();
        const unreadable = message(manager.drainErrors()), persisted = load();
        if (unreadable || !valid(persisted.values)) throw new Error(`${errors}; persisted defaults could not be read. Fix the file and reopen settings.`);
        committed = persisted;
        throw new Error(`${errors}; persisted User defaults: quietStartup=${committed.values.quietStartup}, collapseChangelog=${committed.values.collapseChangelog}. Draft retained for retry.`);
      }
      committed=load(); return this.read();
    },
  };
}

const NATIVE_HANDOFFS = ['/settings', '/model', '/login', '/logout'];
const EXTENSION_HANDOFFS: Record<string, string> = {
  '/helpers': 'helpers', '/recap': 'recap', '/heads-up': 'heads-up', '/next': 'next',
  '/diff': 'diff', '/feedback': 'feedback', '/ask-settings': 'ask-settings', '/search': 'search', '/sleep review': 'sleep',
  '/automode': 'automode', '/automode rules': 'automode', '/automode logs': 'automode', '/subagents-fleet': 'subagents-fleet', '/mcp': 'mcp',
  '/lens-toggle': 'lens-toggle', '/lens-context-toggle': 'lens-context-toggle',
  '/lens-widget-toggle': 'lens-widget-toggle', '/lens-health': 'lens-health',
};
export const MCP_TOGGLE = /^\/mcp-adapter (?:enable|disable) [A-Za-z0-9][\w.@-]{0,63}$/;
export function resolveHubHandoff(command: string, commands: readonly { name: string }[]): string | undefined {
  if (NATIVE_HANDOFFS.includes(command)) return command;
  // pi-mcp-adapter owns server enable/disable; only a plain server name is ever prepared.
  if (MCP_TOGGLE.test(command)) return commands.some(entry => entry.name === 'mcp-adapter') ? command : undefined;
  const owner = Object.hasOwn(EXTENSION_HANDOFFS, command) ? EXTENSION_HANDOFFS[command] : undefined;
  return owner && commands.some(entry => entry.name === owner) ? command : undefined;
}

export interface HubRowsOptions {
  tab: HubTab;
  snapshot: HubSnapshot;
  commands: readonly { name: string }[];
  model?: { id: string; provider: string; thinkingLevel: string };
  general?: { sources: Record<keyof GeneralValues, string>; effective: GeneralValues; error?: string };
  ownerRows?: readonly HubRow[];
}
const cleanLabel = (value: string): string => stripTerminalSequences(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 256);

/** Fixed owner-backed controls only; building rows does not read files, apply settings or call a model. */
export function buildHubRows(options: HubRowsOptions): HubRow[] {
  const { tab, snapshot, commands } = options;
  const group = ({ general: 'Startup', models: 'Current model', tools: 'Safety' } as Partial<Record<HubTab, string>>)[tab] ?? 'Settings';
  const info = (id: string, label: string, value: string, help: string, scope: HubRow['scope'] = 'Owner', section = group): HubRow =>
    ({ id, label, group: section, scope, kind: 'readonly', value: cleanLabel(value), help });
  const commandLabels: Record<string, string> = {
    '/settings': tab === 'models' ? 'Other model settings' : 'Other core settings',
    '/model': 'Choose model', '/login': 'Sign in', '/logout': 'Sign out',
    '/diff': 'Changes', '/feedback': 'Feedback', '/lens-health': 'Diagnostics',
  };
  const handoff = (command: string, help: string, scope: HubRow['scope'] = 'Owner', section = 'Owner settings'): HubRow => {
    const allowed = resolveHubHandoff(command, commands);
    return { id: `command:${command}`, label: commandLabels[command] ?? `Prepare ${command}`, group: section, scope, kind: 'handoff', value: allowed ? command : 'Unavailable',
      help: `${help} Closes the hub and prepares an empty editor only; you press Enter.`,
      ...(allowed ? { command: allowed } : { unavailable: 'Command owner is not registered; use its existing settings when available.' }) };
  };
  if (tab === 'general') {
    const help = 'User defaults for the next startup; this does not replay startup in the current session.';
    return [
      { id: 'quietStartup', label: 'Startup display', group, scope: 'User', kind: 'choice', value: snapshot.general.quietStartup,
        choices: [{ label: 'Full', value: false }, { label: 'Header only', value: 'header' }, { label: 'Quiet', value: true }], help,
        source: options.general?.sources.quietStartup, unavailable: options.general?.error },
      { id: 'collapseChangelog', label: 'Collapse changelog', group, scope: 'User', kind: 'toggle', value: snapshot.general.collapseChangelog,
        help, source: options.general?.sources.collapseChangelog, unavailable: options.general?.error },
      ...(options.general && Object.values(options.general.sources).includes('Project')
        ? [info('project-startup', 'Project precedence', 'Project overrides remain unchanged', 'Save edits User defaults only. The effective startup settings may still come from this Project.')] : []),
      handoff('/settings', 'Other core settings stay in the native settings dialog.'),
    ];
  }
  if (tab === 'models') return [
    info('model', 'Current model', options.model?.id ?? 'Unavailable', 'Read-only current model; no provider request is made.'),
    info('provider', 'Provider', options.model?.provider ?? 'Unavailable', 'Authentication remains with the native owner.'),
    info('thinking', 'Thinking', options.model?.thinkingLevel ?? 'Unavailable', 'Use native model/settings controls to change thinking.'),
    handoff('/model', 'Choose a model using the native selector.'), handoff('/settings', 'Other native model settings.'),
    info('credentials', 'Credentials', 'Not displayed', 'No credential values are read, displayed or stored by this hub.', 'Private', 'Authentication'),
    handoff('/login', 'Native authentication; no credentials are copied into this hub.', 'Private', 'Authentication'), handoff('/logout', 'Native authentication management.', 'Private', 'Authentication'),
  ];
  if (tab === 'tools') return [
    info('authority', 'Permissions and tool routing', 'Existing owners remain authoritative', 'The hub cannot silently broaden permissions or replace execution/tool owners.'),
    handoff('/diff', 'Review changes with the existing diff owner.', 'Owner', 'Review'), handoff('/feedback', 'Open feedback through its existing owner.', 'Owner', 'Review'),
    ...['/lens-toggle', '/lens-context-toggle', '/lens-widget-toggle', '/lens-health']
      .filter(command => resolveHubHandoff(command, commands)).map(command => handoff(command, 'This control remains with its existing owner.')),
  ];
  // Every other tab is filled by its registered owner.
  return [];
}
