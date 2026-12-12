import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import { loadConfig, saveConfig, splitCommand } from '@anorebel/pi-ano-shared';

/** Formatters read a diff on stdin and print ANSI; `{width}` becomes the diff pane's width. */
export const FORMATTERS = { none: '', delta: 'delta --paging=never --width {width}', 'diff-so-fancy': 'diff-so-fancy', custom: '' } as const;
/** Full-screen Git apps that take over the terminal, run in the repository root. */
export const VIEWERS = { none: '', lazygit: 'lazygit', hunk: 'hunk diff', tig: 'tig status', gitui: 'gitui', custom: '' } as const;
export type FormatterName = keyof typeof FORMATTERS;
export type ViewerName = keyof typeof VIEWERS;

export interface DiffConfig { formatter: FormatterName; formatterCommand: string; viewer: ViewerName; viewerCommand: string }
export const DEFAULT_DIFF_CONFIG: DiffConfig = { formatter: 'none', formatterCommand: '', viewer: 'none', viewerCommand: '' };

/** Parses diff.json; a missing file gives the defaults (built-in colouring, no viewer app). */
export function parseDiffConfig(raw: unknown): DiffConfig {
  if (raw === undefined) return { ...DEFAULT_DIFF_CONFIG };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('expected a JSON object');
  const value = raw as Record<string, unknown>;
  const pick = <T extends string>(key: string, names: readonly T[]): T => {
    const v = value[key] ?? 'none';
    if (!names.includes(v as T)) throw new Error(`${key} must be one of ${names.join(', ')}`);
    return v as T;
  };
  const command = (key: string): string => {
    const v = value[key] ?? '';
    if (typeof v !== 'string') throw new Error(`${key} must be a string`);
    splitCommand(v);
    return v.trim();
  };
  return {
    formatter: pick('formatter', Object.keys(FORMATTERS) as FormatterName[]), formatterCommand: command('formatterCommand'),
    viewer: pick('viewer', Object.keys(VIEWERS) as ViewerName[]), viewerCommand: command('viewerCommand'),
  };
}

/** Read at use time so every settings change applies at once; an invalid file falls back to the defaults. */
export function loadDiffConfig(): { config: DiffConfig; error?: string } {
  try { return { config: loadConfig('diff', parseDiffConfig) }; }
  catch (error) { return { config: { ...DEFAULT_DIFF_CONFIG }, error: error instanceof Error ? error.message : String(error) }; }
}
export const saveDiffConfig = (config: DiffConfig): void => saveConfig('diff', config);

/** The argv of the configured formatter or viewer, or undefined when it is off (or custom with no command). */
export function commandFor(config: DiffConfig, kind: 'formatter' | 'viewer'): string[] | undefined {
  const name = config[kind];
  const template = name === 'custom' ? config[`${kind}Command`] : (kind === 'formatter' ? FORMATTERS : VIEWERS)[name as never] as string;
  const argv = template ? splitCommand(template) : [];
  return argv.length ? argv : undefined;
}
export const withWidth = (argv: string[], width: number): string[] => argv.map(arg => arg.replaceAll('{width}', String(Math.max(1, Math.floor(width)))));

/** True when `program` is an executable path or found on PATH. */
export function onPath(program: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const executable = (path: string) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };
  if (program.includes('/')) return executable(program);
  return (env.PATH ?? '').split(delimiter).some(dir => dir && executable(join(dir, program)));
}

const SGR = /^\x1b\[[0-9;:]*m$/;
// ESC sequences (CSI, OSC, DCS/SOS/PM/APC, two-byte) or any single control character.
const CONTROL = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[PX^_][^\x1b]*(?:\x1b\\)?|[ -/]*[0-~])?|\p{Cc}/gu;
/** Keeps SGR colour escapes, newlines and tabs (as spaces); strips every other control or escape sequence. */
export const sanitizeAnsi = (text: string): string =>
  text.replace(CONTROL, match => match === '\n' ? match : match === '\t' ? '    ' : SGR.test(match) ? match : '');

const missing = (program: string, what: string) => `${program} not found; install it or choose another ${what} in /settings-hub (Appearance › Git diff)`;

/** Pipes `input` through the formatter (no shell) and resolves its stdout; rejects on failure, timeout or too much output. */
export function runFormatter(argv: string[], input: string, options: { cwd?: string; signal?: AbortSignal; timeoutMs?: number; maxOutput?: number } = {}): Promise<string> {
  const { timeoutMs = 5000, maxOutput = 1 << 20 } = options;
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) { reject(new Error('aborted')); return; }
    // Its own process group, so a timeout also stops whatever the formatter started.
    const child = spawn(argv[0]!, argv.slice(1), { cwd: options.cwd, stdio: ['pipe', 'pipe', 'pipe'], shell: false, detached: true });
    let stdout = '', stderr = '', size = 0, settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer); options.signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(stdout);
    };
    const kill = (reason: string) => {
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
      finish(new Error(`${argv[0]} ${reason}`));
    };
    const abort = () => kill('aborted');
    const timer = setTimeout(() => kill(`timed out after ${timeoutMs / 1000}s`), timeoutMs);
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutput) kill(`printed more than ${Math.round(maxOutput / 1024)} KiB`);
      else stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => { if (stderr.length < 4096) stderr += chunk.toString('utf8'); });
    child.on('error', (error: NodeJS.ErrnoException) => finish(new Error(error.code === 'ENOENT' ? missing(argv[0]!, 'formatter') : `${argv[0]}: ${error.message}`)));
    child.on('close', code => {
      if (code !== 0) finish(new Error(`${argv[0]} exited ${code}${stderr.trim() ? `: ${sanitizeAnsi(stderr).trim().split('\n').at(-1)!.slice(0, 200)}` : ''}`));
      else finish();
    });
    child.stdin.on('error', () => { /* closed stdin early; the exit code tells */ });
    child.stdin.end(input);
  });
}

/** The TUI methods a handoff needs; Pi-Bolt (Pi 1.7) may lack stop/start. */
export interface HandoffTui { stop?(): void; start?(): void; requestRender(force?: boolean): void }

/**
 * Hands the terminal to a full-screen app the way Pi does for its external editor: stop the TUI, run the
 * child with inherited stdio, then always restart and fully repaint. Resolves a notice on failure.
 */
export async function handOff(tui: HandoffTui, argv: string[], cwd: string): Promise<string | undefined> {
  if (typeof tui.stop !== 'function' || typeof tui.start !== 'function') return 'The Git viewer app needs a newer Pi (one whose TUI can stop and start); use /diff --builtin.';
  tui.stop();
  try {
    const exit = await new Promise<number | string | Error>(resolve => {
      const child = spawn(argv[0]!, argv.slice(1), { cwd, stdio: 'inherit', shell: false });
      child.on('error', resolve);
      child.on('close', (code, signal) => resolve(code ?? signal ?? 0));
    });
    if (exit instanceof Error) return (exit as NodeJS.ErrnoException).code === 'ENOENT' ? missing(argv[0]!, 'viewer app') : `${argv[0]}: ${exit.message}`;
    return exit === 0 ? undefined : `${argv[0]} exited ${typeof exit === 'number' ? `with code ${exit}` : `on ${exit}`}`;
  } catch (error) {
    return `${argv[0]}: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    tui.start();
    tui.requestRender(true);
  }
}
