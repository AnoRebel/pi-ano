import { randomUUID } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import type { ExtensionAPI, ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { Key, matchesKey, sliceByColumn, truncateToWidth, type TUI, type TuiMouseEvent } from '@earendil-works/pi-tui';
import { DIFF_LAUNCHER_EVENT, DIFF_OPEN_EVENT, GIT_CHANGED_EVENT, mainColumn, registerOwner, type RegisteredOwner } from '@anorebel/pi-ano-shared';
import { displayText, listWorkingChanges, readFileDiff, repositoryRoot, type FileChange } from './git.ts';
import { createDiffOwner } from './settings.ts';
import { commandFor, handOff, loadDiffConfig, runFormatter, sanitizeAnsi, withWidth, type HandoffTui } from './tools.ts';

interface AskTarget { path: string; hunk?: string }
type ReviewTarget = AskTarget | { directory: true } | { viewer: true };
const directoryPath = (base: string, value: string) => resolve(base, value === '~' ? homedir() : value.startsWith('~/') ? homedir() + value.slice(1) : value);
const tildify = (path: string) => { const home = homedir(); return path === home ? '~' : path.startsWith(home + '/') ? '~' + path.slice(home.length) : path; };
const filename = (value: string) => displayText(value).replaceAll('\n', '↵');
/** The configured viewer app's argv; an Error when its command cannot be split (shown when it is opened). */
const viewerArgv = (): string[] | Error | undefined => { try { return commandFor(loadDiffConfig().config, 'viewer'); } catch (error) { return error as Error; } };

class DiffView {
  private files: FileChange[] = [];
  private selected = 0;
  private fileTop = 0;
  private lines = ['Select a changed file'];
  private top = 0;
  private left = 0;
  private focus: 'files' | 'diff' = 'files';
  private message = 'Loading Git changes…';
  private partial = false;
  private hunk?: string;
  private disposed = false;
  private controller?: AbortController;
  private detailController?: AbortController;
  private layout?: { fileRows: number; diffStart: number; diffRows: number; titleRow: number; askStart: number };
  /** Diff pane width of the last frame; the formatter's {width}. */
  private width?: number;
  /** Width the shown diff was formatted at, or undefined while it uses the built-in colouring. */
  private formattedAt?: number;
  /** Formatter program in use, the viewer app's name, and a one-line note for the summary row. */
  private formatter?: string;
  private viewer?: string;
  private note = '';

  constructor(private tui: TUI, private theme: Theme, private cwd: string, private done: (target?: ReviewTarget) => void) {
    void this.refresh();
  }

  async refresh() {
    this.controller?.abort();
    this.detailController?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const previous = this.files[this.selected]?.path;
    try {
      const result = await listWorkingChanges(this.cwd, controller.signal);
      if (controller.signal.aborted || this.disposed) return;
      this.files = result.files;
      this.partial = result.truncated;
      this.message = this.files.length ? '' : 'No Git changes';
      this.fileTop = 0;
      const index = this.files.findIndex(file => file.path === previous);
      // Tool results refresh the list; keep the reader's place when the same file stays selected.
      await this.select(Math.max(0, index), index >= 0);
    } catch (error) {
      if (!controller.signal.aborted && !this.disposed) { this.files = []; this.message = `Git review failed: ${String(error)}`; this.lines = [this.message]; }
    }
    if (!controller.signal.aborted && !this.disposed) this.tui.requestRender();
  }

  async select(index: number, keepPlace = false) {
    const viewer = viewerArgv();
    this.viewer = Array.isArray(viewer) ? basename(viewer[0]!) : undefined;
    this.selected = Math.max(0, Math.min(index, this.files.length - 1));
    if (!keepPlace) { this.top = 0; this.left = 0; this.hunk = undefined; }
    const rows = this.layout?.fileRows ?? 5;
    if (this.selected < this.fileTop) this.fileTop = this.selected;
    if (this.selected >= this.fileTop + rows) this.fileTop = this.selected - rows + 1;
    this.detailController?.abort();
    const controller = new AbortController();
    this.detailController = controller;
    const file = this.files[this.selected];
    if (!keepPlace || !file) this.lines = [file ? 'Loading file diff…' : 'No changes to inspect'];
    this.tui.requestRender();
    if (!file) return;
    try {
      const text = await this.read(file, controller.signal);
      if (!controller.signal.aborted && !this.disposed) this.lines = text.split('\n');
    } catch (error) {
      if (!controller.signal.aborted && !this.disposed) this.lines = [`Git review failed: ${String(error)}`];
    }
    if (!controller.signal.aborted && !this.disposed) this.tui.requestRender();
  }

  /** Reads the file's diff, through the configured formatter when there is one; any failure falls back with a note. */
  private async read(file: FileChange, signal: AbortSignal): Promise<string> {
    const { config, error } = loadDiffConfig();
    this.note = error ? `diff.json ignored: ${error}` : '';
    this.formatter = undefined;
    this.formattedAt = undefined;
    let argv: string[] | undefined;
    try { argv = commandFor(config, 'formatter'); } catch (cause) { return `Formatter skipped (${String(cause)}); built-in diff\n${await readFileDiff(this.cwd, file, signal)}`; }
    if (!argv || file.untracked) return readFileDiff(this.cwd, file, signal);
    const width = this.width ?? Math.max(20, Math.min(108, this.tui.terminal.columns - 4));
    this.formattedAt = width;
    try {
      const command = withWidth(argv, width);
      const text = sanitizeAnsi(await readFileDiff(this.cwd, file, signal, diff => runFormatter(command, diff, { cwd: this.cwd, signal })));
      this.formatter = basename(argv[0]!);
      return text;
    } catch (cause) {
      if (signal.aborted) throw cause;
      this.formattedAt = undefined;
      const reason = displayText(cause instanceof Error ? cause.message : String(cause)).replaceAll('\n', ' ');
      return `Formatter failed (${reason}); built-in diff\n${await readFileDiff(this.cwd, file, signal)}`;
    }
  }

  close(target?: ReviewTarget) {
    if (this.disposed) return;
    this.dispose();
    this.done(target);
  }
  private ask() {
    const file = this.files[this.selected];
    if (file) this.close({ path: file.path, ...(this.hunk ? { hunk: this.hunk } : {}) });
  }
  dispose() { this.disposed = true; this.controller?.abort(); this.detailController?.abort(); }
  invalidate() {}

  handleInput(data: string) {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c')) || data === 'q') return this.close();
    if (data === 'd') return this.close({ directory: true });
    if (data === 'r') { void this.refresh(); return; }
    if (data === 'a') return this.ask();
    if (data === 'o') {
      if (viewerArgv()) return this.close({ viewer: true });
      this.note = 'No viewer app set: choose one in /settings-hub (Appearance › Git diff)';
      this.tui.requestRender();
      return;
    }
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.enter)) this.focus = this.focus === 'files' ? 'diff' : 'files';
    else if (matchesKey(data, Key.left)) this.left = Math.max(0, this.left - 8);
    else if (matchesKey(data, Key.right)) this.left += 8;
    else {
      let next = this.focus === 'files' ? this.selected : this.top;
      const page = this.focus === 'files' ? this.layout?.fileRows ?? 5 : this.layout?.diffRows ?? 10;
      if (matchesKey(data, Key.up)) next--;
      else if (matchesKey(data, Key.down)) next++;
      else if (matchesKey(data, Key.pageUp)) next -= page;
      else if (matchesKey(data, Key.pageDown)) next += page;
      else if (matchesKey(data, Key.home)) next = 0;
      else if (matchesKey(data, Key.end)) next = this.focus === 'files' ? this.files.length - 1 : this.lines.length;
      else return;
      if (this.focus === 'files') { void this.select(next); return; }
      this.top = next;
    }
    this.tui.requestRender();
  }

  handleMouse(event: TuiMouseEvent) {
    const layout = this.layout;
    if (!layout) return;
    const inFiles = event.y >= 3 && event.y < 3 + layout.fileRows;
    if (event.type === 'wheel') {
      if (inFiles) this.fileTop += event.wheelDelta ?? 0;
      else { this.focus = 'diff'; this.top += event.wheelDelta ?? 0; }
      this.tui.requestRender();
      return { handled: true };
    }
    if ((event.type !== 'press' && event.type !== 'click') || event.button !== 'left') return;
    if (event.y === 0) { this.close({ directory: true }); return { handled: true }; }
    if (inFiles) { this.focus = 'files'; void this.select(this.fileTop + event.y - 3); }
    else if (event.y === layout.titleRow && event.x >= layout.askStart) { this.ask(); return { handled: true }; }
    else if (event.y >= layout.diffStart && event.y < layout.diffStart + layout.diffRows) {
      this.focus = 'diff';
      const line = this.top + event.y - layout.diffStart;
      // Formatted output has no reliable hunk headers: asking covers the whole file then.
      if (!this.formatter) this.hunk = this.lines.slice(0, line + 1).reverse().find(value => value.startsWith('@@'));
      this.tui.requestRender();
    }
    return { handled: true, focus: true };
  }

  render(width: number): string[] {
    const height = Math.max(1, this.tui.terminal.rows - 2);
    if (width < 12 || height < 10) { this.layout = undefined; return [truncateToWidth('Git diff · Esc closes', width)]; }
    const bodyWidth = width - 2;
    this.width = bodyWidth;
    if (this.formattedAt !== undefined && this.formattedAt !== bodyWidth) { this.formattedAt = bodyWidth; void this.select(this.selected, true); }
    const fileRows = Math.max(1, Math.min(8, Math.floor((height - 7) * 0.35)));
    const titleRow = fileRows + 4, diffStart = titleRow + 1, diffRows = height - diffStart - 2;
    this.layout = { fileRows, titleRow, diffStart, diffRows, askStart: width - 8 };
    this.fileTop = Math.max(0, Math.min(this.fileTop, Math.max(0, this.files.length - fileRows)));
    this.top = Math.max(0, Math.min(this.top, Math.max(0, this.lines.length - diffRows)));
    const box = (line: string) => `│${truncateToWidth(line, bodyWidth, '', true)}│`;
    const border = (left: string, right: string) => this.theme.fg('border', left + '─'.repeat(bodyWidth) + right);
    const added = this.files.reduce((sum, file) => sum + file.added, 0), removed = this.files.reduce((sum, file) => sum + file.removed, 0);
    const summary = this.message || this.note || `${this.partial ? 'Partial list · ' : ''}${this.files.length} files · +${added} -${removed} · staged + unstaged${this.formatter ? ` · ${this.formatter}` : ''}`;
    const rows = Array.from({ length: fileRows }, (_, row) => {
      const index = this.fileTop + row, file = this.files[index];
      if (!file) return box('');
      const stats = file.untracked ? 'untracked' : file.binary ? 'binary' : `+${file.added} -${file.removed}`;
      const label = `${index === this.selected ? '›' : ' '} ${filename(file.path)}`;
      const text = truncateToWidth(label, Math.max(0, bodyWidth - stats.length - 1), '…', true) + ' ' + stats;
      return box(this.theme.fg(index === this.selected ? 'accent' : 'text', text));
    });
    const name = this.files[this.selected] ? filename(this.files[this.selected]!.path) : 'No selected file';
    const title = truncateToWidth(`${this.focus === 'diff' ? '› ' : ''}${name}`, bodyWidth - 8, '…', true) + ' [ Ask ]';
    const body = Array.from({ length: diffRows }, (_, row) => {
      const line = this.lines[this.top + row] ?? '';
      // Formatter output carries its own (sanitised) SGR colours; reset before the border.
      if (this.formatter) return box(sliceByColumn(line, this.left, bodyWidth) + '\x1b[0m');
      const color = line.startsWith('+') ? 'success' : line.startsWith('-') ? 'error' : line.startsWith('@@') ? 'accent' : 'text';
      return box(this.theme.fg(color, sliceByColumn(line, this.left, bodyWidth)));
    });
    const directory = this.theme.fg('border', `╭${truncateToWidth(`─ Git: ${filename(tildify(this.cwd))} · d directory`, bodyWidth, '…', true)}╮`);
    return [directory, box(this.theme.fg('accent', summary)),
      box(this.theme.fg('muted', `${this.focus === 'files' ? '›' : ' '} FILES · click / ↑↓ · wheel scrolls this list`)),
      ...rows, border('├', '┤'), box(this.theme.fg('accent', title)), ...body,
      box(this.theme.fg('muted', `Tab files/diff · a ask${this.hunk ? ' hunk' : ''}${this.viewer ? ` · o ${filename(this.viewer)}` : ''} · d directory · r refresh · Esc close · ${this.top + 1}/${this.lines.length}`)), border('╰', '╯')];
  }
}

export default function (pi: ExtensionAPI) {
  let active: DiffView | undefined;
  let busy = false, sessionAlive = false;
  let reviewCwd: string | undefined;
  let lifetime = new AbortController();
  let owner: RegisteredOwner | undefined;
  const widget = 'git-diff-launcher';
  // Other pi-ano dialogs announce themselves here; a viewer app never takes the terminal from one.
  const leases = new Set<string>();
  pi.events.on('local-permissions:ui-lease', (event: any) => {
    if (!event || typeof event.id !== 'string' || event.id.startsWith('diff-review:')) return;
    if (event.active) leases.add(event.id); else leases.delete(event.id);
  });

  /** Hands the terminal to the configured viewer app in the repository root, then tells Git-state readers to refresh. */
  async function runViewer(ctx: ExtensionContext, cwd: string) {
    const argv = viewerArgv();
    if (argv instanceof Error) { ctx.ui.notify(`Git viewer app: ${argv.message}`, 'error'); return; }
    if (!argv) { ctx.ui.notify('No Git viewer app is set; choose one in /settings-hub (Appearance › Git diff).', 'info'); return; }
    if (leases.size) { ctx.ui.notify('Close the open dialog before opening the Git viewer app.', 'info'); return; }
    let root: string;
    try { root = await repositoryRoot(cwd); } catch { ctx.ui.notify(`Not a Git repository: ${filename(tildify(cwd))}`, 'warning'); return; }
    const notice = await ctx.ui.custom<string | undefined>((tui, _theme, _keys, done) => {
      queueMicrotask(() => { void handOff(tui as unknown as HandoffTui, argv, root).then(done); });
      return { render: () => [], invalidate() {} };
    }, { overlay: true });
    try { pi.events.emit(GIT_CHANGED_EVENT, {}); } catch { /* stale runtime */ }
    if (notice) ctx.ui.notify(notice, 'warning');
  }

  async function openDiff(ctx: ExtensionContext, args = '') {
    if (active) { active.close(); return; }
    if (busy) return;
    if (!ctx.hasUI || ctx.mode !== 'tui') { ctx.ui.notify('/diff requires the terminal UI', 'warning'); return; }
    const prompt = { active: false };
    pi.events.emit('local-permissions:prompt-state', prompt);
    if (prompt.active) { ctx.ui.notify('Finish the active approval or question before opening Git diff.', 'info'); return; }
    // `/diff --builtin [directory]` always opens the built-in view, even with a viewer app set.
    const builtin = /^--builtin(\s|$)/.test(args.trim());
    const directory = builtin ? args.trim().slice('--builtin'.length) : args;
    const lease = `diff-review:${randomUUID()}`;
    busy = true;
    pi.events.emit('local-permissions:ui-lease', { id: lease, active: true });
    const signal = lifetime.signal;
    let cwd = directory?.trim() ? directoryPath(ctx.cwd, directory.trim()) : reviewCwd ?? ctx.cwd;
    try {
      if (!builtin && viewerArgv()) { reviewCwd = cwd; await runViewer(ctx, cwd); return; }
      for (;;) {
      if (signal.aborted) return;
      reviewCwd = cwd;
      let view: DiffView | undefined;
      let terminal: TUI['terminal'] | undefined;
      let target: ReviewTarget | undefined;
      try {
        target = await ctx.ui.custom<ReviewTarget | undefined>((tui, theme, _keys, done) => {
          terminal = tui.terminal;
          view = new DiffView(tui, theme, cwd, done);
          active = view;
          return view;
        }, { overlay: true, overlayOptions: () => {
          const columns = terminal?.columns ?? 80, rows = terminal?.rows ?? 24;
          // Beside the pi-ano sidebar, center in the main column instead of covering the sidebar.
          const main = mainColumn(columns);
          if (main.offsetX !== 0) return { anchor: 'center', width: Math.max(1, Math.min(110, main.columns - 2)), offsetX: main.offsetX,
            maxHeight: Math.max(1, rows - 2), margin: 1 };
          return { anchor: columns >= 120 ? 'right-center' : 'center',
            width: columns >= 120 ? Math.min(110, Math.floor(columns * 0.48)) : Math.max(1, columns - 2),
            maxHeight: Math.max(1, rows - 2), margin: 1 };
        } });
      } finally { view?.dispose(); if (active === view) active = undefined; }
      if (signal.aborted) return;
      if (target && 'viewer' in target) { await runViewer(ctx, cwd); continue; }
      if (target && 'directory' in target) {
        const next = await ctx.ui.input(`Git repository directory (relative to ${filename(cwd)})`, cwd, { signal });
        if (signal.aborted) return;
        if (next?.trim()) cwd = directoryPath(cwd, next.trim());
        continue;
      }
      if (target) {
        const question = await ctx.ui.input(`Ask about ${filename(target.path)}`, 'What would you like explained?', { signal });
        if (!signal.aborted && question?.trim()) pi.sendUserMessage(`Repository: ${JSON.stringify(cwd)}\nExplain the Git changes in ${JSON.stringify(target.path)}.${target.hunk ? ` Focus on hunk ${JSON.stringify(target.hunk)}.` : ''}\n\n${question.trim()}\n\nExplain only; do not modify files.`, { deliverAs: 'followUp' });
      }
      return;
      }
    } finally {
      busy = false;
      // After shutdown/reload this runtime is invalidated and emit throws; the new runtime starts lease-free.
      try { pi.events.emit('local-permissions:ui-lease', { id: lease, active: false }); } catch { /* stale runtime */ }
    }
  }

  pi.registerCommand('diff', {
    description: 'Review Git files and diffs: /diff [--builtin] [directory]; opens your viewer app when one is set',
    handler: (args, ctx) => openDiff(ctx, args),
  });
  let launcherCtx: ExtensionContext | undefined;
  const launch = (ctx: ExtensionContext): void => {
    void openDiff(ctx).catch(() => {
      if (sessionAlive) ctx.ui.notify('Unable to open Git review. Try /diff.', 'error');
    });
  };
  // The UI status line's [Git diff] button.
  pi.events.on(DIFF_OPEN_EVENT, () => { if (sessionAlive && launcherCtx) launch(launcherCtx); });
  pi.on('session_start', (_event, ctx) => {
    lifetime.abort(); lifetime = new AbortController(); reviewCwd = undefined;
    sessionAlive = ctx.hasUI && ctx.mode === 'tui';
    launcherCtx = sessionAlive ? ctx : undefined;
    try {
      owner?.dispose();
      owner = registerOwner(pi, ctx.sessionManager.getSessionId(), createDiffOwner());
    } catch { owner = undefined; /* no settings hub: diff.json still works */ }
    if (!sessionAlive) return;
    ctx.ui.setWidget(widget, (_tui, theme) => {
      const label = '[Git diff]';
      let clickWidth = 0, mounted = true;
      return {
        render(width) {
          // When the UI status line shows the button beside its command hints, this row is not needed.
          const query = { claimed: false };
          pi.events.emit(DIFF_LAUNCHER_EVENT, query);
          if (query.claimed) { clickWidth = 0; return []; }
          clickWidth = Math.max(0, Math.min(width, label.length));
          return [theme.fg('accent', truncateToWidth(label, width, ''))];
        },
        handleMouse(event: TuiMouseEvent) {
          if (!mounted || !sessionAlive || event.type !== 'press' || event.button !== 'left'
            || event.y !== 0 || event.x < 0 || event.x >= clickWidth) return;
          launch(ctx);
          // The overlay owns focus; never move it back to this launcher.
          return { handled: true, render: false };
        },
        invalidate() {},
        dispose() { mounted = false; clickWidth = 0; },
      };
    }, { placement: 'belowEditor' });
  });
  pi.on('tool_result', event => { if (active && ['write', 'edit', 'bash'].includes(event.toolName)) void active.refresh(); });
  pi.on('session_shutdown', (_event, ctx) => {
    sessionAlive = false; launcherCtx = undefined; lifetime.abort();
    owner?.dispose(); owner = undefined;
    active?.close();
    if (ctx.hasUI && ctx.mode === 'tui') ctx.ui.setWidget(widget, undefined);
  });
}
