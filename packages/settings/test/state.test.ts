import { test, expect } from 'bun:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { agentDir, loadLocal, sdk } from './preload.ts';

test('settings hub state drafts General only, with undo/default and successful-save boundaries', async () => {
  const { createHubState }: any = await loadLocal.import(`../packages/settings/src/state.ts`);
  const snapshot = { general:{quietStartup:'header',collapseChangelog:false} };
  const defaults = { general:{quietStartup:false,collapseChangelog:true} };
  const state = createHubState(snapshot, defaults);
  state.change({tab:'general',patch:{collapseChangelog:true}});
  expect(state.read().general.collapseChangelog).toBe(true); expect(state.dirtyTabs()).toEqual(['general']); expect(state.isDirty('search')).toBe(false);
  state.undo('general'); expect(state.read().general.collapseChangelog).toBe(false); expect(state.dirtyTabs()).toEqual([]);
  state.restoreDefaults('general'); expect(state.read().general).toEqual(defaults.general); expect(state.isDirty('general')).toBe(true);
  state.markApplied('general', defaults.general); expect(state.dirtyTabs()).toEqual([]); expect(state.baseline().general).toEqual(defaults.general);
  const copy=state.read(); copy.general.quietStartup='header'; expect(state.read().general.quietStartup).toBe(false);
  expect(()=>state.change({tab:'models',patch:{model:'made-up'}})).toThrow();
  expect(()=>state.change({tab:'general',patch:{unknown:true}})).toThrow();
});

test('settings hub state native General settings stage before Save and retain all three quiet-startup values', async () => {
  const { createGeneralBackend }: any = await loadLocal.import(`../packages/settings/src/providers.ts`);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-general-'));
  try {
    const file=path.join(dir,'settings.json'); await fs.writeFile(file,JSON.stringify({quietStartup:'header',unrelated:{keep:true}}));
    const manager=sdk.SettingsManager.create(dir,dir,{projectTrusted:false}); const backend=createGeneralBackend(manager);
    expect(backend.read().values.quietStartup).toBe('header'); const before=await fs.readFile(file,'utf8');
    expect(await fs.readFile(file,'utf8')).toBe(before);
    for(const value of [false,true,'header']) {
      await backend.save({quietStartup:value,collapseChangelog:true,externalEditor:''});
      const saved=JSON.parse(await fs.readFile(file,'utf8')); expect(saved.quietStartup).toBe(value);expect(saved.unrelated).toEqual({keep:true});
    }
    await expect(backend.save({quietStartup:'bad',collapseChangelog:true,externalEditor:''})).rejects.toThrow();
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('settings hub state reports trusted project overrides without changing their scope', async () => {
  const { createGeneralBackend }: any = await loadLocal.import(`../packages/settings/src/providers.ts`);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-general-project-'));
  try {
    const user=path.join(dir,'user'), project=path.join(dir,'project'); await fs.mkdir(user);await fs.mkdir(path.join(project,'.pi'),{recursive:true});
    await fs.writeFile(path.join(user,'settings.json'),JSON.stringify({quietStartup:'header'}));
    const file=path.join(project,'.pi/settings.json');const bytes=JSON.stringify({quietStartup:false});await fs.writeFile(file,bytes);
    const backend=createGeneralBackend(sdk.SettingsManager.create(project,user,{projectTrusted:true}));
    expect(backend.read().values.quietStartup).toBe('header');expect(backend.read().effective.quietStartup).toBe(false);expect(backend.read().sources.quietStartup).toBe('Project');
    await backend.save({quietStartup:true,collapseChangelog:false,externalEditor:''});expect(await fs.readFile(file,'utf8')).toBe(bytes);expect(backend.read().effective.quietStartup).toBe(false);
    const untrusted=createGeneralBackend(sdk.SettingsManager.create(project,user,{projectTrusted:false}));expect(untrusted.read().sources.quietStartup).toBe('User');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('settings hub state native backend refuses malformed files and surfaces errors recorded by flush', async () => {
  const { createGeneralBackend }: any = await loadLocal.import(`../packages/settings/src/providers.ts`);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hub-general-bad-'));
  try {
    const file=path.join(dir,'settings.json');await fs.writeFile(file,'{broken');
    const backend=createGeneralBackend(sdk.SettingsManager.create(dir,dir,{projectTrusted:false}));
    await expect(backend.save({quietStartup:true,collapseChangelog:true,externalEditor:''})).rejects.toThrow();expect(await fs.readFile(file,'utf8')).toBe('{broken');
    await fs.writeFile(file,'SECRET-DO-NOT-DISPLAY');
    const redacted=createGeneralBackend(sdk.SettingsManager.create(dir,dir,{projectTrusted:false}));
    expect(redacted.read().error).not.toContain('SECRET');
    const manager=sdk.SettingsManager.inMemory({}); const broken=createGeneralBackend(manager);
    manager.flush=async()=>{}; manager.drainErrors=()=>[{scope:'global',error:new Error('disk full')}];
    await expect(broken.save({quietStartup:true,collapseChangelog:true,externalEditor:''})).rejects.toThrow('disk full');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('settings hub state reports partially persisted defaults rather than the optimistic manager cache', async () => {
  const { createGeneralBackend }: any = await loadLocal.import(`../packages/settings/src/providers.ts`);
  let bytes = JSON.stringify({ quietStartup: false, collapseChangelog: true, unrelated: 'keep' }), writes = 0;
  const manager = sdk.SettingsManager.fromStorage({ withLock(scope: string, update: (current: string | undefined) => string | undefined) {
    const next = update(scope === 'global' ? bytes : undefined);
    if (scope === 'global' && next !== undefined) { if (++writes === 2) throw new Error('disk full'); bytes = next; }
  } }, { projectTrusted: false });
  const backend = createGeneralBackend(manager); let failure: any;
  try { await backend.save({ quietStartup: true, collapseChangelog: false, externalEditor: '' }); } catch (error) { failure = error; }
  expect(failure).toBeInstanceOf(Error); expect(failure.message).toContain('disk full');
  expect(JSON.parse(bytes)).toEqual({ quietStartup: true, collapseChangelog: true, unrelated: 'keep' });
  expect(backend.read().values).toEqual({ quietStartup: true, collapseChangelog: true, externalEditor: '' });
  expect(failure.message).toContain('quietStartup=true'); expect(failure.message).toContain('collapseChangelog=true');
  await backend.save({ quietStartup: true, collapseChangelog: false, externalEditor: '' });
  expect(backend.read().values).toEqual({ quietStartup: true, collapseChangelog: false, externalEditor: '' }); expect(JSON.parse(bytes).unrelated).toBe('keep');
});
