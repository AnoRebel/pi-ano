import { SettingsManager, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { onPath } from '@anorebel/pi-ano-shared';
import type { GeneralValues, HubTab, HubSnapshot, HubRow } from './contracts.js';
const message = (errors:ReturnType<SettingsManager['drainErrors']>):string => errors.map(entry=>entry.error instanceof SyntaxError?'Native settings contain invalid JSON':entry.error instanceof Error?entry.error.message:'Native settings could not be saved').join('; ');
/** Editors offered for Ctrl+G when their program is on PATH: the command Pi runs, and a name. */
export const EDITOR_PRESETS: readonly (readonly [string, string])[] = [
  ['nvim', 'Neovim'], ['vim', 'Vim'], ['nano', 'nano'], ['hx', 'Helix'], ['micro', 'micro'], ['emacs -nw', 'Emacs (terminal)'],
  ['kak', 'Kakoune'], ['code --wait', 'VS Code'], ['cursor --wait', 'Cursor'], ['zed --wait', 'Zed'], ['subl -w', 'Sublime Text'],
];
/** The Ctrl+G editor picker's "Custom…": a newline is never a valid command, so it cannot collide with one. */
export const CUSTOM_EDITOR = '\n';
/** What Pi runs when settings have no externalEditor: $VISUAL, then $EDITOR, then nano (notepad on Windows). */
export const fallbackEditor = (env: NodeJS.ProcessEnv = process.env, platform = process.platform): string =>
  env.VISUAL || env.EDITOR || (platform === 'win32' ? 'notepad' : 'nano');
/** Pi splits the command on single spaces (no shell), so runs of whitespace would become empty arguments. */
export const normalizeEditorCommand = (input: string): string => input.trim().replace(/[ \t]+/g, ' ');
export function validateEditorCommand(input: string): string | undefined {
  if (/[\n\r\0]/.test(input)) return 'one line, without NUL';
  if (!input.trim()) return 'enter a command, or choose Default in Ctrl+G editor';
  return undefined;
}
/** A warning that does not block saving: the program is missing, or quotes Pi will not interpret. */
export function editorWarning(command: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const program = command.split(' ')[0] ?? '';
  if (!onPath(program, env)) return `${program} is not on PATH`;
  if (/['"\\]/.test(command)) return 'Pi splits on spaces without a shell, so quotes reach the program as they are; use a wrapper script';
  return undefined;
}
const KEYS = ['quietStartup', 'collapseChangelog', 'externalEditor'];
const valid = (value:GeneralValues):boolean => [true,false,'header'].includes(value.quietStartup) && typeof value.collapseChangelog==='boolean'
  && typeof value.externalEditor==='string' && (value.externalEditor==='' || (!validateEditorCommand(value.externalEditor) && value.externalEditor===normalizeEditorCommand(value.externalEditor)));
const asEditor = (value: unknown): string => typeof value === 'string' ? value : '';

/** Writes (or removes) externalEditor in the User settings file through a temp file and a rename, keeping every other key. */
function writeExternalEditor(file: string, command: string): void {
  // A symlinked settings.json (dotfiles) keeps its link: the rename replaces the target.
  const path = existsSync(file) ? realpathSync(file) : file;
  let settings: Record<string, unknown> = {}, mode: number | undefined;
  if (existsSync(path)) {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('settings.json is not a JSON object');
    settings = parsed as Record<string, unknown>; mode = statSync(path).mode & 0o777;
  }
  if (command) settings.externalEditor = command; else delete settings.externalEditor;
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  // ponytail: no lock shared with Pi's own writer (proper-lockfile is Pi's dependency, not ours); a Pi write in the same instant can win.
  try { writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, mode === undefined ? undefined : { mode }); renameSync(temp, path); }
  catch (error) { rmSync(temp, { force: true }); throw error; }
}

export function createGeneralBackend(manager:SettingsManager, options: { settingsPath?: string; env?: NodeJS.ProcessEnv } = {}) {
  const env = options.env ?? process.env;
  const product=SettingsManager.inMemory({});
  const defaults:GeneralValues={quietStartup:product.getQuietStartup(),collapseChangelog:product.getCollapseChangelog(),externalEditor:''};
  const load = () => {
    const user=manager.getGlobalSettings() as { externalEditor?: unknown } & ReturnType<SettingsManager['getGlobalSettings']>, project=manager.getProjectSettings() as { externalEditor?: unknown } & ReturnType<SettingsManager['getProjectSettings']>;
    // The same precedence as Pi's getExternalEditorCommand: Project over User, a blank value falls back to the environment.
    const configured = asEditor(project.externalEditor !== undefined ? project.externalEditor : user.externalEditor).trim();
    return { values:{quietStartup:user.quietStartup??defaults.quietStartup,collapseChangelog:user.collapseChangelog??defaults.collapseChangelog,externalEditor:asEditor(user.externalEditor)},
      effective:{quietStartup:manager.getQuietStartup(),collapseChangelog:manager.getCollapseChangelog(),externalEditor:configured||fallbackEditor(env)},
      sources:{quietStartup:project.quietStartup!==undefined?'Project':user.quietStartup!==undefined?'User':'Product',collapseChangelog:project.collapseChangelog!==undefined?'Project':user.collapseChangelog!==undefined?'User':'Product',
        externalEditor:configured?(project.externalEditor!==undefined?'Project':'User'):env.VISUAL||env.EDITOR?'Environment':'Product'} };
  };
  let committed=load();
  // Parse errors may quote private file contents; the hub never exposes that text.
  const blocked=manager.drainErrors().length?'Native settings could not be read; fix the settings file before saving.':!valid(committed.values)?'Invalid native General settings':'';
  return {
    read:()=>structuredClone({...committed,defaults,error:blocked||undefined}),
    async save(draft:GeneralValues) {
      if (blocked) throw new Error(blocked);
      if (!draft || !valid(draft) || Object.keys(draft).some(key=>!KEYS.includes(key))) throw new Error('Invalid General settings');
      await manager.reload();
      const before = message(manager.drainErrors());
      if (before) throw new Error(before);
      // Pi has no externalEditor setter; write it ourselves, then reload so Pi's merge below keeps it.
      if ((manager.getGlobalSettings() as { externalEditor?: unknown }).externalEditor !== (draft.externalEditor || undefined)) {
        if (!options.settingsPath) throw new Error('Ctrl+G editor cannot be saved: the settings file is unknown');
        writeExternalEditor(options.settingsPath, draft.externalEditor);
        await manager.reload(); const reread = message(manager.drainErrors()); if (reread) throw new Error(reread);
      }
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
  /** PATH and $VISUAL/$EDITOR for the Ctrl+G editor rows; process.env by default. */
  env?: NodeJS.ProcessEnv;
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
  const editorRows = (): HubRow[] => {
    const env = options.env ?? process.env, current = snapshot.general.externalEditor, fallback = cleanLabel(fallbackEditor(env));
    const presets = EDITOR_PRESETS.filter(([command]) => onPath(command.split(' ')[0]!, env));
    const effective = cleanLabel(options.general?.effective.externalEditor ?? (current || fallback)), source = options.general?.sources.externalEditor;
    const warning = current ? editorWarning(current, env) : undefined;
    const help = `The program Ctrl+G opens to edit your message (Pi's externalEditor setting). Ctrl+G runs: ${effective}${source ? ` (${source})` : ''}.`
      + `${warning ? ` ⚠ ${cleanLabel(warning)}.` : ''} Pi reads it at startup and on /reload: Save, then Ctrl+R.`;
    const shared = { group: 'Editor', scope: 'User' as const, reload: true, source, unavailable: options.general?.error };
    return [
      { ...shared, id: 'externalEditor', label: 'Ctrl+G editor', kind: 'choice', help,
        value: current === '' || presets.some(([command]) => command === current) ? current : CUSTOM_EDITOR,
        choices: [{ label: `Default ($VISUAL/$EDITOR → ${fallback})`, value: '', description: 'Removes externalEditor from settings.json' },
          ...presets.map(([command, name]) => ({ label: command, value: command, description: name })),
          { label: 'Custom…', value: CUSTOM_EDITOR, description: 'Any command: type it in Ctrl+G command' }] },
      { ...shared, id: 'externalEditorCommand', label: 'Ctrl+G command', kind: 'text', value: current, placeholder: 'code --wait',
        validate: validateEditorCommand,
        help: `${help} Pi splits the command on spaces without a shell and adds the file path last; for quoting or pipes, point it at a script.` },
    ];
  };
  if (tab === 'general') {
    const help = 'User defaults for the next startup; this does not replay startup in the current session.';
    return [
      { id: 'quietStartup', label: 'Startup display', group, scope: 'User', kind: 'choice', value: snapshot.general.quietStartup,
        choices: [{ label: 'Full', value: false }, { label: 'Header only', value: 'header' }, { label: 'Quiet', value: true }], help,
        source: options.general?.sources.quietStartup, unavailable: options.general?.error },
      { id: 'collapseChangelog', label: 'Collapse changelog', group, scope: 'User', kind: 'toggle', value: snapshot.general.collapseChangelog,
        help, source: options.general?.sources.collapseChangelog, unavailable: options.general?.error },
      ...editorRows(),
      ...(options.general && Object.values(options.general.sources).includes('Project')
        ? [info('project-startup', 'Project precedence', 'Project overrides remain unchanged', 'Save edits User defaults only. The effective settings may still come from this Project.')] : []),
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
