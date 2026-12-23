import { test, expect } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHoarderOwner } from '../../src/hub/owners/hoarder.ts';

const digest = (c: string) => c.repeat(64);

test('session hoarder rows: toggle and interval write its config; prune keeps referenced and recent copies', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hoarder-')), previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  try {
    const root = join(dir, 'session-hoarder'), objects = join(root, 'objects', 'sha256');
    mkdirSync(objects, { recursive: true }); mkdirSync(join(root, 'catalog', 'x'), { recursive: true });
    writeFileSync(join(dir, 'session-hoarder.json'), JSON.stringify({ enabled: true, debounceMs: 30000, storageTarget: 'local' }));
    writeFileSync(join(root, 'catalog', 'x', 's.json'), JSON.stringify({ sessionObject: { digest: digest('a') } }));
    const old = Date.now() / 1000 - 7200;
    for (const [c, bytes, aged] of [['a', 100, true], ['b', 5000, true], ['c', 300, false]] as const) {
      const path = join(objects, `${digest(c)}.gz`); writeFileSync(path, 'x'.repeat(bytes)); if (aged) utimesSync(path, old, old);
    }
    expect(createHoarderOwner(() => false).rows()).toEqual([]);
    const owner = createHoarderOwner(() => true); owner.start();
    await new Promise(r => setTimeout(r, 50));
    const rows = Object.fromEntries(owner.rows().map(r => [r.id, r]));
    expect(rows['hoarder:location'].value).toBe(root);
    // hoarder reads its config once per session start: on/off and the interval need a reload (↻), prune is live
    expect(Object.values(rows).filter(r => r.reload).map(r => r.id)).toEqual(['hoarder:enabled', 'hoarder:interval']);
    expect(String(rows['hoarder:prune'].value)).toContain('1 copies');
    expect(await owner.set!('hoarder:enabled', false)).toContain('/reload');
    expect(await owner.set!('hoarder:interval', 600000)).toContain('/reload');
    expect(JSON.parse(readFileSync(join(dir, 'session-hoarder.json'), 'utf8'))).toEqual({ enabled: false, debounceMs: 600000, storageTarget: 'local' });
    expect(await owner.set!('hoarder:prune', true)).toBe('freed 5 KB');
    expect(existsSync(join(objects, `${digest('a')}.gz`))).toBe(true);
    expect(existsSync(join(objects, `${digest('b')}.gz`))).toBe(false);
    expect(existsSync(join(objects, `${digest('c')}.gz`))).toBe(true);
    expect(owner.rows().find(r => r.id === 'hoarder:prune')!.value).toBe('nothing to prune');
  } finally { if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous; }
});
