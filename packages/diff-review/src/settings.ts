import { splitCommand, type SettingsOwner, type SettingsRow, type SettingsRowValue } from '@anorebel/pi-ano-shared';
import { FORMATTERS, VIEWERS, commandFor, loadDiffConfig, onPath, saveDiffConfig, type DiffConfig, type FormatterName, type ViewerName } from './tools.ts';

const FORMATTER_LABELS: Record<FormatterName, string> = { none: 'Built-in', delta: 'delta', 'diff-so-fancy': 'diff-so-fancy', custom: 'Custom' };
const VIEWER_LABELS: Record<ViewerName, string> = { none: 'Off', lazygit: 'lazygit', hunk: 'hunk', tig: 'tig', gitui: 'gitui', custom: 'Custom' };
const GROUP = 'Git diff';

const validate = (input: string) => { try { return input.trim() && !splitCommand(input).length ? 'enter a command' : undefined; } catch (e) { return (e as Error).message; } };

/** Git diff rows on the Appearance tab; each change writes diff.json and the next /diff reads it. */
export function createDiffOwner(env: NodeJS.ProcessEnv = process.env): SettingsOwner {
  const status = (config: DiffConfig, kind: 'formatter' | 'viewer') => {
    let argv: string[] | undefined;
    try { argv = commandFor(config, kind); } catch { return 'invalid command'; }
    return argv ? `${argv[0]} ${onPath(argv[0]!, env) ? 'on PATH' : 'not found'}` : 'no command';
  };
  const choices = <T extends string>(config: DiffConfig, kind: 'formatter' | 'viewer', presets: Record<T, string>, labels: Record<T, string>) =>
    (Object.keys(presets) as T[]).map(name => {
      const preview = { ...config, [kind]: name };
      const off = name === 'none';
      return { label: off ? labels[name] : `${labels[name]} · ${status(preview, kind)}`, value: name,
        description: off ? (kind === 'formatter' ? 'Pi colours the diff itself' : '/diff opens the built-in view') : name === 'custom' ? `uses the ${kind === 'formatter' ? 'Formatter' : 'Viewer'} command row` : presets[name] };
    });
  return {
    id: 'diff-review',
    title: 'Git diff',
    tabs: ['appearance'],
    rows(): SettingsRow[] {
      const { config, error } = loadDiffConfig();
      const rows: SettingsRow[] = [
        { id: 'diff:formatter', label: 'Formatter', group: GROUP, scope: 'Owner', kind: 'choice', value: config.formatter,
          choices: choices(config, 'formatter', FORMATTERS, FORMATTER_LABELS),
          help: `Pipes each file's diff through this program in /diff (${status(config, 'formatter')}). Falls back to the built-in colouring on any failure; hunk asking is off while a formatter is used.` },
        { id: 'diff:formatter-command', label: 'Formatter command', group: GROUP, scope: 'Owner', kind: 'text', value: config.formatterCommand,
          placeholder: 'delta --side-by-side --width {width}', validate,
          help: 'Used when Formatter is Custom. Reads the diff on stdin, prints ANSI. {width} becomes the diff pane width. Split without a shell (quotes group words).' },
        { id: 'diff:viewer', label: 'Viewer app', group: GROUP, scope: 'Owner', kind: 'choice', value: config.viewer,
          choices: choices(config, 'viewer', VIEWERS, VIEWER_LABELS),
          help: `/diff and the [Git diff] button hand the terminal to this app in the repository root (${status(config, 'viewer')}); o opens it from the built-in view, /diff --builtin skips it.` },
        { id: 'diff:viewer-command', label: 'Viewer command', group: GROUP, scope: 'Owner', kind: 'text', value: config.viewerCommand,
          placeholder: 'lazygit --screen-mode half', validate,
          help: 'Used when Viewer app is Custom. A full-screen terminal program; split without a shell (quotes group words).' },
      ];
      return error ? rows.map(row => ({ ...row, kind: 'readonly', changeHint: `diff.json is invalid and is not overwritten; fix it first: ${error}` })) : rows;
    },
    set(id: string, value: SettingsRowValue) {
      const { config, error } = loadDiffConfig();
      if (error) throw new Error(`diff.json is invalid and is not overwritten; fix it first: ${error}`);
      if (id === 'diff:formatter' && typeof value === 'string' && value in FORMATTERS) saveDiffConfig({ ...config, formatter: value as FormatterName });
      else if (id === 'diff:viewer' && typeof value === 'string' && value in VIEWERS) saveDiffConfig({ ...config, viewer: value as ViewerName });
      else if ((id === 'diff:formatter-command' || id === 'diff:viewer-command') && typeof value === 'string') {
        const message = validate(value);
        if (message) throw new Error(message);
        saveDiffConfig({ ...config, [id === 'diff:formatter-command' ? 'formatterCommand' : 'viewerCommand']: value.trim() });
      } else throw new Error(`${id} cannot be set to that value`);
      return undefined;
    },
  };
}
