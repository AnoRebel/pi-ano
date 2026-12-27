import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLensOwner } from '../../src/hub/owners/lens.ts';

test('pi-lens rows show its settings, save one key and keep the rest; broken JSON is left alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lens-')), previous = process.env.PI_LENS_CONFIG_PATH, file = join(dir, 'config.json');
  try {
    process.env.PI_LENS_CONFIG_PATH = file;
    writeFileSync(file, JSON.stringify({ startup: { mode: 'minimal', scans: { enabled: false } }, tools: { lazy: true } }));
    const owner = createLensOwner(), value = (id: string) => owner.rows().find(row => row.id === id)?.value;
    expect([value('lens:lens.enabled'), value('lens:startup.mode'), value('lens:startup.scans.enabled'), value('lens:widget.visible')]).toEqual([true, 'minimal', false, true]);
    expect(owner.set!('lens:widget.visible', false)).toContain('when Pi restarts');
    owner.set!('lens:lens.enabled', false);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ startup: { mode: 'minimal', scans: { enabled: false } }, tools: { lazy: true }, widget: { visible: false }, lens: { enabled: false } });
    expect(() => owner.set!('lens:startup.mode', 'fast')).toThrow('Invalid');
    expect(() => owner.set!('lens:tools.lazy', false)).toThrow('Invalid');
    writeFileSync(file, '{ broken');
    expect(owner.rows().map(row => row.kind)).toEqual(['readonly']);
    expect(() => owner.set!('lens:lens.enabled', true)).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('{ broken');
  } finally { if (previous === undefined) delete process.env.PI_LENS_CONFIG_PATH; else process.env.PI_LENS_CONFIG_PATH = previous; rmSync(dir, { recursive: true, force: true }); }
});
