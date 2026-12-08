import { expect, test } from "bun:test";
import { HUB_TABS, type HubRow } from "../src/contracts";
import { buildHubRows } from "../src/providers";

const snapshot = { general: { quietStartup: false, collapseChangelog: true }, appearance: null, helpers: null };
const ownerRow = (id: string, tabLabel: string): HubRow => ({
  id,
  label: tabLabel,
  group: "Owner",
  scope: "Owner",
  kind: "readonly",
  value: "on",
  help: "Owned by the package.",
});

test("the hub exposes owner tabs beside the native ones", () => {
  for (const tab of ["ui", "ask", "search", "automode", "subagents"] as const) {
    expect(HUB_TABS).toContain(tab);
  }
});

test("owner rows render in their tab with one handoff row", () => {
  const rows = buildHubRows({
    tab: "ask",
    snapshot,
    commands: [{ name: "ask-settings" }],
    ownerRows: [ownerRow("ask:background", "Background panel")],
  });
  expect(rows.map((row) => row.id)).toContain("ask:background");
  const handoffs = rows.filter((row) => row.kind === "handoff");
  expect(handoffs).toHaveLength(1);
  expect(handoffs[0]?.command).toBe("/ask-settings");
});

test("a missing owner command is shown as unavailable, not silently dropped", () => {
  const rows = buildHubRows({ tab: "automode", snapshot, commands: [], ownerRows: [] });
  const handoff = rows.find((row) => row.kind === "handoff");
  expect(handoff?.unavailable).toBeDefined();
  expect(handoff?.command).toBeUndefined();
});

test("owner rows never appear in a native tab", () => {
  const rows = buildHubRows({
    tab: "general",
    snapshot,
    commands: [],
    ownerRows: [ownerRow("ask:background", "Background panel")],
  });
  expect(rows.map((row) => row.id)).not.toContain("ask:background");
});
