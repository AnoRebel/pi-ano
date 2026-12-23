import { test, expect, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { splitCommand, GIT_CHANGED_EVENT } from '@anorebel/pi-ano-shared';
import { sdk, tui } from '../../../../tests/preload.ts';
import { DEFAULT_DIFF_CONFIG, commandFor, handOff, loadDiffConfig, parseDiffConfig, runFormatter, sanitizeAnsi, saveDiffConfig, withWidth } from '../../src/diff-review/tools.ts';
import { createDiffOwner } from '../../src/diff-review/settings.ts';
import { listWorkingChanges, readFileDiff } from '../../src/diff-review/git.ts';

const { visibleWidth } = tui;
const temps: string[] = [];
const temp = (prefix: string) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
beforeEach(() => { process.env.PI_CODING_AGENT_DIR = temp('pi-diff-agent-'); });
afterEach(() => { delete process.env.PI_CODING_AGENT_DIR; for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

/** An executable script in a temp dir; returns its path. */
function script(body: string, name = 'fake') {
  const file = path.join(temp('pi-diff-bin-'), name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
}
function repository() {
  const dir = temp('pi-diff-repo-');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir });
  git('init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'before\n');
  git('add', '.');
  git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'init');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'after\n');
  return dir;
}
const theme = { fg: (_color: string, text: string) => text };

test('config: defaults, presets, custom commands and invalid files', () => {
  expect(parseDiffConfig(undefined)).toEqual(DEFAULT_DIFF_CONFIG);
  expect(parseDiffConfig({ formatter: 'delta', viewer: 'hunk' })).toEqual({ formatter: 'delta', formatterCommand: '', viewer: 'hunk', viewerCommand: '' });
  expect(() => parseDiffConfig({ formatter: 'bat' })).toThrow(/formatter must be one of/);
  expect(() => parseDiffConfig({ viewerCommand: 3 })).toThrow(/string/);
  expect(() => parseDiffConfig({ viewerCommand: "tig 'open" })).toThrow(/unterminated/);
  expect(() => parseDiffConfig([])).toThrow();
  saveDiffConfig({ ...DEFAULT_DIFF_CONFIG, viewer: 'custom', viewerCommand: 'lazygit --screen-mode half' });
  expect(loadDiffConfig().config.viewerCommand).toBe('lazygit --screen-mode half');
  fs.writeFileSync(path.join(process.env.PI_CODING_AGENT_DIR!, 'pi-ano', 'diff.json'), '{ broken');
  const broken = loadDiffConfig();
  expect(broken.config).toEqual(DEFAULT_DIFF_CONFIG);
  expect(broken.error).toContain('invalid JSON');
});

test('command splitting, presets and the {width} placeholder', () => {
  expect(splitCommand(`delta --paging=never --width {width} "a b"`)).toEqual(['delta', '--paging=never', '--width', '{width}', 'a b']);
  expect(commandFor(DEFAULT_DIFF_CONFIG, 'formatter')).toBeUndefined();
  expect(commandFor(DEFAULT_DIFF_CONFIG, 'viewer')).toBeUndefined();
  expect(commandFor({ ...DEFAULT_DIFF_CONFIG, viewer: 'tig' }, 'viewer')).toEqual(['tig', 'status']);
  expect(commandFor({ ...DEFAULT_DIFF_CONFIG, viewer: 'hunk' }, 'viewer')).toEqual(['hunk', 'diff']);
  expect(commandFor({ ...DEFAULT_DIFF_CONFIG, formatter: 'custom' }, 'formatter')).toBeUndefined();
  const delta = commandFor({ ...DEFAULT_DIFF_CONFIG, formatter: 'delta' }, 'formatter')!;
  expect(withWidth(delta, 87.6)).toEqual(['delta', '--paging=never', '--width', '87']);
  expect(withWidth(['x', '--cols={width}x{width}'], 40)).toEqual(['x', '--cols=40x40']);
});

test('sanitising keeps SGR colours and strips every other control or escape sequence', () => {
  const sgr = '\x1b[1;38;2;10;20;30m+add\x1b[0m \x1b[38:5:196mred\x1b[m';
  expect(sanitizeAnsi(sgr)).toBe(sgr);
  const hostile = [
    '\x1b]8;;https://evil.example\x07link\x1b]8;;\x07', '\x1b]0;title\x1b\\', '\x1b[2J\x1b[H\x1b[?25l\x1b[5A', '\x1bPq#0;2;0;0;0\x1b\\',
    '\x1b_apc\x1b\\', '\x1bc', '\x1b7\x1b8', '\x07\r\x00\x7f', '\x9b31m\x9d', '\x1b[31', '\x1b',
  ].join('');
  const clean = sanitizeAnsi(hostile + '\tend\n');
  expect(clean).toBe('link31m31    end\n'); // a lone C1 byte goes; its harmless parameters stay as text
  expect(clean).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
});

test('formatter pipeline: success, non-zero exit, timeout, huge output and missing program', async () => {
  const upper = script('tr a-z A-Z');
  expect(await runFormatter([upper], 'diff text\n')).toBe('DIFF TEXT\n');
  const width = script('echo "w=$1"');
  expect(await runFormatter(withWidth([width, '{width}'], 66), '')).toBe('w=66\n');
  await expect(runFormatter([script('echo broken >&2; exit 3')], 'x')).rejects.toThrow(/exited 3: broken/);
  const started = Date.now();
  await expect(runFormatter([script('sleep 5')], 'x', { timeoutMs: 200 })).rejects.toThrow(/timed out/);
  expect(Date.now() - started).toBeLessThan(3000);
  await expect(runFormatter([script('head -c 3000000 /dev/zero')], 'x')).rejects.toThrow(/more than 1024 KiB/);
  await expect(runFormatter(['pi-ano-no-such-formatter'], 'x')).rejects.toThrow(/not found; install it/);
});

test('the formatter receives coloured Git output; the built-in path stays uncoloured', async () => {
  const dir = repository();
  const [file] = (await listWorkingChanges(dir)).files;
  let input = '';
  const text = await readFileDiff(dir, file!, undefined, async diff => { input = diff; return diff; });
  expect(input).toContain('\x1b[');
  expect(sanitizeAnsi(text)).toContain('after');
  expect(await readFileDiff(dir, file!)).not.toContain('\x1b');
});

test('viewer handoff stops and always restarts the TUI, even when the child fails or is missing', async () => {
  const fake = () => { const calls: string[] = []; return { calls, stop: () => calls.push('stop'), start: () => calls.push('start'), requestRender: (force?: boolean) => calls.push(`render:${force}`) }; };
  const dir = temp('pi-diff-cwd-');
  const ok = fake();
  const pwd = path.join(dir, 'pwd');
  expect(await handOff(ok, [script(`pwd > "${pwd}"`)], dir)).toBeUndefined();
  expect(ok.calls).toEqual(['stop', 'start', 'render:true']);
  expect(fs.realpathSync(fs.readFileSync(pwd, 'utf8').trim())).toBe(fs.realpathSync(dir));
  const failed = fake();
  expect(await handOff(failed, [script('exit 4')], dir)).toContain('exited with code 4');
  expect(failed.calls).toEqual(['stop', 'start', 'render:true']);
  const missing = fake();
  expect(await handOff(missing, ['pi-ano-no-such-viewer'], dir)).toMatch(/pi-ano-no-such-viewer not found; install it/);
  expect(missing.calls).toEqual(['stop', 'start', 'render:true']);
  const badCwd = fake();
  expect(await handOff(badCwd, [script('true')], path.join(dir, 'gone'))).toBeDefined();
  expect(badCwd.calls).toEqual(['stop', 'start', 'render:true']);
  const old = { calls: [] as string[], requestRender() { this.calls.push('render'); } };
  expect(await handOff(old, ['lazygit'], dir)).toContain('needs a newer Pi');
  expect(old.calls).toEqual([]);
});

test('settings owner: Git diff rows on Appearance show PATH status and save at once', async () => {
  const bin = path.dirname(script('exit 0', 'delta'));
  const owner = createDiffOwner({ PATH: bin });
  expect(owner.tabs).toEqual(['appearance']);
  let rows = owner.rows();
  expect(rows.map(row => [row.id, row.kind, row.group])).toEqual([
    ['diff:formatter', 'choice', 'Git diff'], ['diff:formatter-command', 'text', 'Git diff'],
    ['diff:viewer', 'choice', 'Git diff'], ['diff:viewer-command', 'text', 'Git diff']]);
  expect(rows[0]!.value).toBe('none');
  const labels = (rows[0]!.choices ?? []).map(choice => choice.label);
  expect(labels).toContain('delta · delta on PATH');
  expect(labels).toContain('diff-so-fancy · diff-so-fancy not found');
  expect((rows[2]!.choices ?? []).map(choice => choice.label)).toContain('lazygit · lazygit not found');
  await owner.set!('diff:formatter', 'delta');
  await owner.set!('diff:viewer-command', "gitui -d 'my dir'");
  await owner.set!('diff:viewer', 'custom');
  expect(loadDiffConfig().config).toEqual({ formatter: 'delta', formatterCommand: '', viewer: 'custom', viewerCommand: "gitui -d 'my dir'" });
  rows = owner.rows();
  expect(rows[0]!.help).toContain('delta on PATH');
  expect(rows[2]!.help).toContain('gitui not found');
  expect(rows[1]!.validate!("x 'open")).toMatch(/unterminated/);
  await expect(async () => owner.set!('diff:formatter-command', "x 'open")).toThrow(/unterminated/);
  await expect(async () => owner.set!('diff:viewer', 'emacs')).toThrow();
  fs.writeFileSync(path.join(process.env.PI_CODING_AGENT_DIR!, 'pi-ano', 'diff.json'), '[]');
  expect(owner.rows().every(row => row.kind === 'readonly' && row.changeHint?.includes('invalid'))).toBe(true);
  await expect(async () => owner.set!('diff:formatter', 'none')).toThrow(/invalid/);
});

async function extension() {
  const bus = sdk.createEventBus();
  const events: string[] = [];
  bus.on(GIT_CHANGED_EVENT, () => events.push('git-changed'));
  const loaded = await sdk.discoverAndLoadExtensions([`${import.meta.dir}/../../src/diff-review/index.ts`], '/tmp', '/tmp/pi-diff-tools-loader', bus);
  expect(loaded.errors).toEqual([]);
  return { command: loaded.extensions[0]!.commands.get('diff')!, events, bus };
}

test('built-in view shows formatter ANSI output; a failing formatter falls back with a note; hunks stay off', async () => {
  const dir = repository();
  saveDiffConfig({ ...DEFAULT_DIFF_CONFIG, formatter: 'custom', formatterCommand: `${script('printf "\\033[32mFORMATTED $1\\033[0m \\033]0;t\\007\\033[2J\\n"; cat >/dev/null')} {width}` });
  const { command } = await extension();
  const terminal = { columns: 120, rows: 30 };
  const shown: string[][] = [];
  await command.handler('', { hasUI: true, mode: 'tui', cwd: dir, ui: { notify() {}, input: async () => undefined,
    custom: async (factory: any) => {
      let result: any;
      const view = factory({ terminal, requestRender() {} }, theme, {}, (value: any) => { result = value; });
      try {
        await view.refresh();
        let lines = view.render(100);
        await view.select(0, true); // the first frame set the pane width
        lines = view.render(100);
        shown.push(lines);
        expect(lines.join('\n')).toContain('\x1b[32mFORMATTED 98');
        expect(lines.join('\n')).not.toContain('\x1b]0;');
        expect(lines.join('\n')).not.toContain('\x1b[2J');
        for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(100);
        expect(lines[1]).toContain('· ' + path.basename(view.formatter));
        view.handleMouse({ type: 'press', button: 'left', x: 3, y: view.layout.diffStart + 1 });
        expect(view.hunk).toBeUndefined();
        view.left = 4;
        expect(view.render(100).join('\n')).toContain('ATTED');
        saveDiffConfig({ ...DEFAULT_DIFF_CONFIG, formatter: 'custom', formatterCommand: script('exit 9') });
        await view.select(0);
        lines = view.render(100);
        expect(lines.join('\n')).toMatch(/Formatter failed \(.*exited 9\); built-in diff/);
        expect(lines.join('\n')).toContain('+after');
        view.close();
        return result;
      } finally { view.dispose(); }
    } } } as any);
  expect(shown).toHaveLength(1);
});

test('with a viewer app, /diff hands off the terminal in the repo root; --builtin and o open/return to the built-in view', async () => {
  const dir = repository();
  const nested = path.join(dir, 'sub');
  fs.mkdirSync(nested);
  const log = path.join(temp('pi-diff-log-'), 'log');
  saveDiffConfig({ ...DEFAULT_DIFF_CONFIG, viewer: 'custom', viewerCommand: `${script(`pwd >> "${log}"`)}` });
  const { command, events, bus } = await extension();
  const calls: string[] = [];
  const opened: string[] = [];
  const tuiStub = { terminal: { columns: 120, rows: 30 }, stop: () => calls.push('stop'), start: () => calls.push('start'), requestRender: (force?: boolean) => { if (force) calls.push('render'); } };
  let keys: string[] = [];
  const ui = { notify: (message: string) => opened.push(`notify:${message}`), input: async () => undefined,
    custom: (factory: any, options: any) => new Promise(resolve => {
      const view = factory(tuiStub, theme, {}, resolve);
      if (!options?.overlayOptions) { opened.push('viewer'); return; }
      opened.push('builtin');
      void view.refresh().then(() => {
        view.render(100);
        expect(view.render(100).at(-2)).toContain('o fake');
        view.handleInput(keys.shift() ?? 'q');
      });
    }) };
  const ctx: any = { hasUI: true, mode: 'tui', cwd: nested, ui };
  await command.handler('', ctx);
  expect(opened).toEqual(['viewer']);
  expect(calls).toEqual(['stop', 'start', 'render']);
  expect(fs.realpathSync(fs.readFileSync(log, 'utf8').trim())).toBe(fs.realpathSync(dir));
  expect(events).toEqual(['git-changed']);

  opened.length = 0; calls.length = 0; keys = ['o', 'q'];
  await command.handler('--builtin', ctx);
  expect(opened).toEqual(['builtin', 'viewer', 'builtin']);
  expect(calls).toEqual(['stop', 'start', 'render']);
  expect(events).toEqual(['git-changed', 'git-changed']);

  // Another pi-ano dialog holds the ui-lease: the viewer app waits for it.
  opened.length = 0;
  bus.emit('local-permissions:ui-lease', { id: 'settings:x', active: true });
  await command.handler('', ctx);
  expect(opened).toEqual(['notify:Close the open dialog before opening the Git viewer app.']);
  bus.emit('local-permissions:ui-lease', { id: 'settings:x', active: false });

  // A missing program is reported with an install hint; non-TUI modes never run it.
  saveDiffConfig({ ...DEFAULT_DIFF_CONFIG, viewer: 'custom', viewerCommand: 'pi-ano-no-such-viewer' });
  opened.length = 0;
  await command.handler('', ctx);
  expect(opened).toEqual(['viewer', expect.stringMatching(/^notify:pi-ano-no-such-viewer not found; install it/)]);
  opened.length = 0; calls.length = 0;
  await command.handler('', { ...ctx, mode: 'rpc' });
  expect(opened).toEqual(['notify:/diff requires the terminal UI']);
  expect(calls).toEqual([]);
});
