import { expect, test } from "bun:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { SettingsRow } from "@anorebel/pi-ano-shared";
import { createHubState } from "../../src/hub/state";
import { createSettingsHubView } from "../../src/hub/view";

const setup = () => {
  let draws = 0, notice = "";
  const theme = { fg: (_color: string, text: string) => { draws++; return text; }, bold: (text: string) => text };
  const rows: SettingsRow[] = [
    { id: "a", label: "Alpha", group: "One", scope: "Owner", kind: "toggle", value: false, help: "Alpha help." },
    { id: "b", label: "Beta", group: "Two", scope: "Owner", kind: "text", value: "first", help: "Beta help." },
  ];
  const state = createHubState({ general: { quietStartup: false, collapseChangelog: true } }, { general: { quietStartup: false, collapseChangelog: true } }, ["general", "search"]);
  state.tab = "search";
  const view = createSettingsHubView({ state, tabs: ["general", "search"], getViewport: () => ({ width: 100, height: 30 }), getTheme: () => theme,
    getRows: () => rows.map((row) => ({ ...row })), isSaving: () => false, requestRender() {}, onChange() {}, onAction() {}, getNotice: () => notice });
  const text = () => view.render(100).map((line) => stripTerminalSequences(line)).join("\n");
  return { view, rows, state, text, draws: () => draws, setNotice: (value: string) => { notice = value; } };
};

test("an unchanged frame is served from the cache; invalidate() redraws it", () => {
  const hub = setup();
  const first = hub.text(), drawn = hub.draws();
  expect(hub.text()).toBe(first);
  expect(hub.draws()).toBe(drawn);
  hub.view.invalidate();
  expect(hub.text()).toBe(first);
  expect(hub.draws()).toBeGreaterThan(drawn);
});

test("a changed row value, focus or notice is never served stale", () => {
  const hub = setup();
  const first = hub.text();
  expect(hub.text()).toBe(first);
  hub.rows[1]!.value = "second";
  const changed = hub.text();
  expect(changed).toContain("second");
  expect(changed).not.toContain("first");
  // Focus moved without going through the view (no requestRender, no invalidate).
  hub.state.focus.search = "b";
  expect(hub.text()).toMatch(/› Beta/);
  hub.view.handleInput("\x1b[A");
  expect(hub.text()).toMatch(/› Alpha/);
  hub.setNotice("Saved.");
  expect(hub.text()).toContain("Saved.");
});

test("a label as long as its column still leaves a gap before the value", () => {
  for (const width of [60, 100, 160]) {
    const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
    const rows: SettingsRow[] = [{ id: "p", label: "Jobs keep running after Pi quits, and then some more", group: "Background jobs", scope: "Owner", kind: "toggle", value: true, help: "h" }];
    const state = createHubState({ general: { quietStartup: false, collapseChangelog: true } }, { general: { quietStartup: false, collapseChangelog: true } }, ["general", "search"]);
    state.tab = "search";
    const view = createSettingsHubView({ state, tabs: ["general", "search"], getViewport: () => ({ width, height: 30 }), getTheme: () => theme,
      getRows: () => rows, isSaving: () => false, requestRender() {}, onChange() {}, onAction() {}, getNotice: () => "" });
    const line = view.render(width).map((row) => stripTerminalSequences(row)).find((row) => row.includes("Jobs keep"))!;
    expect(line).toMatch(/\S \[x\] On/);
    expect(line).not.toMatch(/\S\[x\]/);
  }
});
