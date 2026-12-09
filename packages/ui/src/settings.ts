import type { SettingsOwner, SettingsRowValue } from "@anorebel/pi-ano-shared";
import { dialogPlacement } from "@anorebel/pi-ano-shared";
import { parseUiConfig, type UiConfig } from "./config.js";
import { listPalettes } from "./theme/palettes.js";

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
          id: "ui:layout",
          label: "Layout preset",
          group: "Sidebar",
          scope: "Owner",
          kind: "choice",
          value: config.layout,
          choices: [
            { label: "Workbench", value: "workbench" },
            { label: "Quiet", value: "quiet" },
            { label: "Slate", value: "slate" },
          ],
          help: "Workbench keeps the mode and width above. Quiet hides the sidebar below 100 columns or 30 rows. Slate is quiet plus a 20% rail of 28 to 40 columns.",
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
          label: "Theme palette",
          group: "Theme",
          scope: "Owner",
          kind: "choice",
          value: config.palette,
          choices: listPalettes().map((palette) => ({ label: palette.name, value: palette.id })),
          help: "System follows the Pi theme; palettes only recolor owned surfaces.",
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
          id: "ui:imageShelf",
          label: "Image shelf",
          group: "Composer",
          scope: "Owner",
          kind: "toggle",
          value: config.imageShelf,
          help: "A row above the composer for the [image-N] under the caret, with [open] and [copy] and the picture on Kitty/iTerm2 terminals. Needs image tokens.",
        },
        {
          id: "ui:imageHover",
          label: "Image hover preview",
          group: "Composer",
          scope: "Owner",
          kind: "toggle",
          value: config.imageHover,
          help: "Pointing at an [image-N] token peeks it too. Needs a terminal that reports pointer moves (Pi fullscreen).",
        },
        {
          id: "ui:composer",
          label: "Framed composer",
          group: "Composer",
          scope: "Owner",
          kind: "choice",
          value: config.composer,
          choices: [
            { label: "Off", value: "off" },
            { label: "Comfortable", value: "comfortable" },
            { label: "Compact", value: "compact" },
          ],
          help: "Boxes whichever editor is mounted with the project, model and thinking level on its edge; wheel scrolls long prompts. Off by default.",
        },
        {
          id: "ui:composerSelection",
          label: "Prompt selection",
          group: "Composer",
          scope: "Owner",
          kind: "toggle",
          value: config.composerSelection,
          help: "Ctrl+A selects the prompt (instead of line start), Ctrl+C copies a non-empty prompt (instead of clearing it), click [paste #N] to expand it. Off by default.",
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
        {
          id: "ui:thinkingFold",
          label: "Thinking fold",
          group: "Transcript",
          scope: "Owner",
          kind: "toggle",
          value: config.thinkingFold,
          help: "Folded thinking (Ctrl+T or a click) reads \"Thought\"; the working row shows how long a run has been thinking.",
        },
        {
          id: "ui:callouts",
          label: "Callouts",
          group: "Transcript",
          scope: "Owner",
          kind: "toggle",
          value: config.callouts,
          help: "> [!NOTE], [!TIP], [!WARNING]… blocks in replies drawn with a colored rail. Display only.",
        },
        {
          id: "ui:turnLog",
          label: "Turn log",
          group: "Transcript",
          scope: "Owner",
          kind: "toggle",
          value: config.turnLog,
          help: "A line under each run: time taken and what the tools did; expand tool output to list every call. Never sent to the model.",
        },
        {
          id: "ui:filesModified",
          label: "Files modified",
          group: "Transcript",
          scope: "Owner",
          kind: "toggle",
          value: config.filesModified,
          help: "The files each run changed with edit or write (not bash), under the run. Never sent to the model.",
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
