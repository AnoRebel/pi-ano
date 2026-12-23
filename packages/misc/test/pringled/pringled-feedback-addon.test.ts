import { afterEach, beforeEach, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadLocal, sdk } from '../../../../tests/preload.ts';
import { fakeNpmBin } from '../../../../tests/harness/fake-npm.ts';

let agent: string, bin: string, savedPath: string | undefined;
beforeEach(() => {
  agent = fs.mkdtempSync(path.join(os.tmpdir(), 'pringled-addon-')); bin = fakeNpmBin();
  savedPath = process.env.PATH; process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
  delete process.env.FAKE_NPM_FAIL;
});
afterEach(() => {
  process.env.PATH = savedPath; delete process.env.FAKE_NPM_FAIL;
  fs.rmSync(agent, { recursive: true, force: true }); fs.rmSync(bin, { recursive: true, force: true });
});
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 10)); expect(ok()).toBe(true); };
const vendorDifit = () => path.join(agent, 'pi-ano', 'vendor', 'feedback', 'node_modules', 'difit', 'package.json');
const npmRan = () => fs.existsSync(path.join(bin, 'npm.log'));

async function fixture(confirm = true) {
  const { default: feedback, createFeedbackAddon }: any = await loadLocal.import(`../packages/misc/src/pringled/feedback.ts`);
  const { default: helpers }: any = await loadLocal.import(`../packages/misc/src/pringled/helpers.ts`);
  const { createOwnerRegistry, OWNER_REGISTER_EVENT }: any = await loadLocal.import(`../packages/ui/src/hub/owners/v2.ts`);
  const handlers = new Map<string, Function[]>(), commands = new Map<string, any>(), events = sdk.createEventBus();
  const registry = createOwnerRegistry(); events.on(OWNER_REGISTER_EVENT, (request: any) => { request.result = registry.register(request); });
  const notices: string[] = [], confirms: string[] = [], inputs: string[] = [], status: (string | undefined)[] = [];
  const pi: any = { events, on: (n: string, f: Function) => handlers.set(n, [...handlers.get(n) ?? [], f]), registerCommand: (n: string, v: any) => commands.set(n, v),
    // Not a Git tree, so /feedback asks for a directory: reaching that prompt means it got past difit.
    exec: async () => ({ code: 1, stdout: '', stderr: '' }), sendUserMessage() { throw Error('No feedback sent'); },
    getThinkingLevel: () => 'off', getSettings: () => ({}) };
  // An empty local root: nothing beside pringled, so only the add-on folder can provide difit.
  const addon = createFeedbackAddon(pi, { agentDir: agent, local: path.join(agent, 'pringled', 'index.js') });
  helpers(pi, feedback(pi, addon));
  const ctx: any = { mode: 'tui', hasUI: true, cwd: agent, isIdle: () => true, hasPendingMessages: () => false,
    sessionManager: { buildContextEntries: () => [], getSessionId: () => 's', getLeafId: () => 'a', getBranch: () => [] },
    ui: { notify: (s: string) => notices.push(s), confirm: async (title: string) => { confirms.push(title); return confirm; },
      input: async (title: string) => { inputs.push(title); return ''; }, setStatus: (_k: string, t?: string) => status.push(t), setWidget() {}, onTerminalInput: () => () => {} } };
  for (const f of handlers.get('session_start')!) await f({}, ctx);
  const owner = () => registry.list('s').find((o: any) => o.id === 'helpers');
  const row = (id: string) => owner().rows().find((r: any) => r.id === id);
  return { addon, notices, confirms, inputs, status, owner, row, run: () => commands.get('feedback').handler('', ctx),
    shutdown: async () => { for (const f of handlers.get('session_shutdown')!) await f({}, ctx); } };
}

test('difit resolves beside pringled first, then from the add-on folder, else not at all', async () => {
  const { createFeedbackAddon }: any = await loadLocal.import(`../packages/misc/src/pringled/feedback.ts`);
  const pi: any = { on() {} };
  const local = path.join(agent, 'pringled');
  fs.mkdirSync(path.join(local, 'node_modules', 'pi-feedback', 'node_modules', 'difit'), { recursive: true });
  fs.writeFileSync(path.join(local, 'node_modules', 'pi-feedback', 'package.json'), '{}');
  fs.writeFileSync(path.join(local, 'node_modules', 'pi-feedback', 'node_modules', 'difit', 'package.json'), '{}');
  fs.mkdirSync(path.dirname(vendorDifit()), { recursive: true }); fs.writeFileSync(vendorDifit(), '{}');
  expect(createFeedbackAddon(pi, { agentDir: agent, local: path.join(local, 'index.js') }).difit()).toBe(path.join(local, 'node_modules', 'pi-feedback', 'node_modules', 'difit', 'package.json'));
  expect(createFeedbackAddon(pi, { agentDir: agent, local: path.join(agent, 'nowhere', 'index.js') }).difit()).toBe(vendorDifit());
  expect(createFeedbackAddon(pi, { agentDir: path.join(agent, 'empty'), local: path.join(agent, 'nowhere', 'index.js') }).difit()).toBeUndefined();
  // The repo's own checkout keeps working through its dev copy of pi-feedback.
  expect(createFeedbackAddon(pi, { agentDir: path.join(agent, 'empty') }).difit()).toMatch(/difit[\\/]package\.json$/);
});

test('/feedback without difit explains the optional add-on, and declining installs nothing', async () => {
  const f = await fixture(false);
  await f.run();
  expect(f.notices.join(' ')).toMatch(/optional ~195 MB add-on/);
  expect(f.notices.join(' ')).toContain('pi-ano feedback install');
  expect(f.confirms).toHaveLength(1);
  expect(npmRan()).toBe(false); expect(f.inputs).toEqual([]);
  await f.shutdown();
});

test('/feedback confirm installs the add-on in the background and then continues', async () => {
  const f = await fixture(true);
  await f.run();
  expect(f.notices.join(' ')).toMatch(/Installing the browser review add-on/);
  await until(() => f.inputs.length > 0);
  expect(f.inputs).toEqual(['Local Git repository directory']);
  expect(fs.existsSync(vendorDifit())).toBe(true);
  expect(f.notices.join(' ')).toContain('Browser review add-on installed.');
  expect(f.status.at(-1)).toBeUndefined();
  await f.shutdown();
});

test('a failed add-on install reports npm\'s error and does not open the review', async () => {
  process.env.FAKE_NPM_FAIL = '1';
  const f = await fixture(true);
  await f.run();
  await until(() => !f.addon.installing && f.notices.some(n => /install failed/.test(n)));
  expect(f.notices.join(' ')).toMatch(/404 Not Found/);
  expect(f.inputs).toEqual([]);
  await f.shutdown();
});

test('the Helpers tab shows the add-on status and installs and removes it without a reload', async () => {
  const f = await fixture();
  await until(() => f.row('helpers:feedback-addon').value === 'not installed');
  expect(f.row('helpers:feedback-addon').kind).toBe('readonly');
  expect(f.row('helpers:feedback-install').unavailable).toBeUndefined();
  expect(f.row('helpers:feedback-remove').unavailable).toBeTruthy();
  expect(f.owner().confirm('helpers:feedback-install', 'install').title).toMatch(/~195 MB/);
  expect(f.owner().confirm('helpers:feedback-remove', 'remove').title).toMatch(/Remove/);
  expect(await f.owner().set('helpers:feedback-install', 'install')).toMatch(/background/);
  await until(() => !f.addon.installing && String(f.row('helpers:feedback-addon').value).startsWith('installed at'));
  expect(f.row('helpers:feedback-addon').value).toContain(path.join(agent, 'pi-ano', 'vendor', 'feedback'));
  expect(f.row('helpers:feedback-install').unavailable).toBeTruthy();
  expect(f.addon.difit()).toBe(vendorDifit());
  expect(await f.owner().set('helpers:feedback-remove', 'remove')).toMatch(/removed/);
  expect(f.addon.difit()).toBeUndefined();
  await until(() => f.row('helpers:feedback-addon').value === 'not installed');
  // The helper toggles are untouched.
  expect(f.row('helpers:recap').kind).toBe('toggle');
  await f.shutdown();
});
