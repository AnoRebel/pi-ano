import type { SettingsOwner, SettingsRowValue } from "@anorebel/pi-ano-shared";
import { dialogPlacement } from "@anorebel/pi-ano-shared";
import { parseUiConfig, type UiConfig } from "./config.js";
import { paletteChoices } from "./theme/palettes.js";

const WIDTHS = [20, 24, 30, 40] as const;

/** UI tab rows; changed values are applied by the extension through `write`. */
export function createUiOwner(read: () => UiConfig, write?: (next: UiConfig) => void): SettingsOwner {
  return {
    id: "ui",
    title: "UI",
    tabs: ["appearance"],
    rows: () => {
      const config = read();
      return [
        {
          id: "ui:side",
          label: "Sidebar side",
          group: "Sidebar",
          scope: "Owner",
          kind: "choice",
          value: config.side,
          choices: [{ label: "Left", value: "left" }, { label: "Right", value: "right" }],
          help: "Which edge holds the sidebar; applies immediately.",
        },
        {
          id: "ui:width",
          label: "Sidebar width",
          group: "Sidebar",
          scope: "Owner",
          kind: "choice",
          value: String(config.width),
          choices: WIDTHS.map((width) => ({ label: `${width}%`, value: String(width) })),
          help: "Bounded by the terminal; auto mode switches to focused on narrow screens.",
        },
        {
          id: "ui:mode",
          label: "Layout mode",
          group: "Sidebar",
          scope: "Owner",
          kind: "choice",
          value: config.mode,
          choices: [
            { label: "Auto", value: "auto" },
            { label: "Full workbench", value: "full" },
            { label: "Focused", value: "focused" },
            { label: "Wide", value: "wide" },
          ],
          help: "Auto follows the terminal width; the others pin the layout.",
        },
        {
          id: "ui:pane",
          label: "Mount",
          group: "Sidebar",
          scope: "Owner",
          kind: "choice",
          value: config.pane,
          choices: [{ label: "Column", value: "column" }, { label: "Widget", value: "widget" }],
          help: "Column splits the screen; widget stacks the panels above the composer.",
        },
        {
          id: "ui:dialogs",
          label: "Dialog placement",
          group: "Dialogs",
          scope: "Owner",
          kind: "readonly",
          value: dialogPlacement("settings") === "centered" ? "inline (hub centered)" : dialogPlacement("settings"),
          help: "Inline above the composer by default; per-dialog overrides live in dialogs.json.",
          changeHint: "Edit dialogs.json in the agent dir's pi-ano folder; the Ask tab sets the question form's placement.",
        },
        {
          id: "ui:palette",
          label: "Theme",
          group: "Theme",
          scope: "Owner",
          kind: "choice",
          value: config.palette,
          choices: paletteChoices(),
          help: "A catalog theme sets Pi's theme and the sidebar together; System default restores Pi's own colors; sidebar-only palettes leave Pi's theme alone.",
        },
        {
          id: "ui:appearance",
          label: "Light or dark",
          group: "Theme",
          scope: "Owner",
          kind: "choice",
          value: config.appearance,
          choices: [
            { label: "Follow the terminal", value: "auto" },
            { label: "Always light", value: "light" },
            { label: "Always dark", value: "dark" },
          ],
          help: "Follow saves a light/dark pair in Pi's theme setting, so Pi switches with the terminal; light and dark pin one side.",
        },
        {
          id: "ui:themes",
          label: "Browse themes",
          group: "Theme",
          scope: "Owner",
          kind: "handoff",
          value: "live preview",
          command: "/ui theme",
          help: "Opens /ui theme: every catalog theme with a live preview; Enter keeps, Escape restores.",
        },
        {
          id: "ui:toolCards",
          label: "Tool cards",
          group: "Transcript",
          scope: "Owner",
          kind: "toggle",
          value: config.toolCards,
          help: "Highlighted diffs for edit/write and grouped reads. Display only: Pi's tools are not touched. Applies to new cards.",
        },
        {
          id: "ui:imageTokens",
          label: "Image tokens",
          group: "Composer",
          scope: "Owner",
          kind: "toggle",
          value: config.imageTokens,
          help: "Pasted image paths become [image-N]; the caret on one peeks it in the sidebar; sent as attachments.",
        },
        {
          id: "ui:tokenRate",
          label: "Token rate",
          group: "Status",
          scope: "Owner",
          kind: "toggle",
          value: config.tokenRate,
          help: "Tokens per second in the status line while a reply streams (estimated from text length).",
        },
        {
          id: "ui:mcpActivity",
          label: "MCP activity",
          group: "Status",
          scope: "Owner",
          kind: "toggle",
          value: config.mcpActivity,
          help: "Which MCP server and tool is running, in the status line.",
        },
      ];
    },
    set(id, value: SettingsRowValue) {
      const key = id.replace(/^ui:/, "");
      const patch = key === "width" ? { width: Number(value) } : { [key]: value };
      const next = parseUiConfig({ ...read(), ...patch });
      write?.(next);
    },
  };
}
