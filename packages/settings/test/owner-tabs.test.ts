import { expect, test } from "bun:test";
import { HUB_TABS, type HubRow } from "../src/contracts";
import { buildHubRows, resolveHubHandoff } from "../src/providers";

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

test("the hub lists only tabs a native or registered owner can fill", () => {
  for (const tab of ["appearance", "ask", "search", "automode", "helpers"] as const) expect(HUB_TABS).toContain(tab);
  // No package registers these; listing them only produced empty, unreachable tabs.
  for (const tab of ["ui", "subagents"]) expect(HUB_TABS as readonly string[]).not.toContain(tab);
});

test("handoffs to commands no pi-ano package or documented companion provides are refused", () => {
  const everything = ["atelier", "permissions", "remote", "ui", "subagents-fleet"].map((name) => ({ name }));
  for (const command of ["/atelier display", "/atelier panels", "/permissions", "/remote", "/ui settings"]) {
    expect(resolveHubHandoff(command, everything)).toBeUndefined();
  }
});

test("native tabs hand off only to real commands", () => {
  const commands = ["diff", "feedback", "lens-toggle", "lens-context-toggle", "lens-widget-toggle", "lens-health", "remote", "permissions"].map((name) => ({ name }));
  for (const tab of ["general", "models", "tools"] as const) {
    const handoffs = buildHubRows({ tab, snapshot, commands }).filter((row) => row.kind === "handoff").map((row) => row.id);
    for (const dead of ["command:/remote", "command:/permissions", "command:/atelier display"]) expect(handoffs).not.toContain(dead);
  }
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
