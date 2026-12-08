import { applyDisplayTemplate } from "@anorebel/pi-ano-shared";

/** Appearance fixture used by the hub tests where the old Atelier DEFAULT_CONFIG was imported. */
export const DEFAULT_CONFIG = {
  ...applyDisplayTemplate("editorial"),
  nerdFont: true,
  showSidebarOnStartup: true,
  showInlineTodos: true,
  showInlineDiagnostics: true,
  sidebarPanelLayout: [
    { id: "agent", visible: true },
    { id: "activity", visible: true },
    { id: "todos", visible: true },
    { id: "context", visible: true },
    { id: "workspace", visible: true },
    { id: "usage", visible: true },
    { id: "subagents", visible: true },
    { id: "tools", visible: true },
    { id: "alerts", visible: true },
  ],
};
