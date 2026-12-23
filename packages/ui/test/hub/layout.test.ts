import { test, expect } from 'bun:test';
import { agentDir, loadLocal, tui } from './preload.ts';

test('settings hub layout switches only at the actual component viewport boundary', async () => {
  const { computeHubLayout }: any = await loadLocal.import(`../packages/ui/src/hub/layout.ts`);
  for (const [width, height, mode] of [[119,30,'compact'],[120,23,'compact'],[120,24,'split']] as const) {
    const layout = computeHubLayout(width,height); expect(layout.mode).toBe(mode);
    expect(layout.list.height).toBeGreaterThan(0); expect(layout.list.x + layout.list.width).toBeLessThanOrEqual(width);
  }
});

test('settings hub layout bounds Unicode, empty search and every very short viewport', async () => {
  const { createSettingsHubView }: any = await loadLocal.import(`../packages/ui/src/hub/view.ts`);
  const { createHubState }: any = await loadLocal.import(`../packages/ui/src/hub/state.ts`);
  const initial = { general: { quietStartup: false, collapseChangelog: true } };
  const state = createHubState(initial, initial); let viewport = { width: 80, height: 24 };
  const view = createSettingsHubView({ state, getViewport: () => viewport, getTheme: () => ({ fg: (_c: string,s: string) => s, bold: (s: string) => s }),
    getRows: () => [{ id: 'unicode', label: '長い設定🔧 é '.repeat(30), kind: 'readonly', value: '界'.repeat(200), scope: 'Owner', group: 'test', help: 'Help '.repeat(200) }],
    requestRender() {}, onChange() {}, onAction() {}, isSaving: () => false });
  for (const width of [0,1,8,40,80,120,180]) for (const height of [0,1,2,4,8,23,24,40]) {
    viewport = { width, height };
    const lines = view.render(width); expect(lines.length).toBeLessThanOrEqual(height);
    for (const line of lines) expect(tui.visibleWidth(line)).toBeLessThanOrEqual(width);
  }
  viewport = { width: 80, height: 24 }; state.query.general = 'no such setting';
  expect(tui.stripTerminalSequences(view.render(80).join('\n'))).toContain('No matching settings');
});

test("tabs that don't all fit show a window around the current tab", async () => {
  const { tabWindow } = await import("../../src/hub/view.ts");
  const texts = Array.from({ length: 10 }, (_, i) => `tab-${i}     `); // 10 columns each
  expect(tabWindow(texts, 0, 200)).toEqual([0, 9]);
  const [first, last] = tabWindow(texts, 5, 60)!;
  expect(first).toBeLessThanOrEqual(5); expect(last).toBeGreaterThanOrEqual(5);
  expect(4 + (last - first + 1) * 10 + (last - first) * 2).toBeLessThanOrEqual(60);
  expect(tabWindow(texts, 9, 60)![1]).toBe(9);
  expect(tabWindow(texts, 3, 15)).toBeUndefined();
});
