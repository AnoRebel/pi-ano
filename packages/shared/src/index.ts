export const PACKAGE_NAME = "@anorebel/pi-ano-shared";

export * from "./column.js";
export * from "./command.js";
export * from "./config.js";
export * from "./dialogs.js";
export * from "./feedback-addon.js";
export * from "./host.js";
export * from "./overflow.js";
export * from "./packaging.js";
export * from "./abort.js";
export * from "./settings.js";

/**
 * The Git diff launcher. diff-review asks on DIFF_LAUNCHER_EVENT (`{ claimed: false }`) before drawing
 * its own `[Git diff]` row; the UI status line sets `claimed` when it shows the button beside its command
 * hints, and emits DIFF_OPEN_EVENT when it is clicked.
 */
export const DIFF_LAUNCHER_EVENT = "pi-ano:diff-review:launcher";
export const DIFF_OPEN_EVENT = "pi-ano:diff-review:open";
/** Emitted after a Git viewer app (lazygit, tig…) returns the terminal: anything showing Git state re-reads it. */
export const GIT_CHANGED_EVENT = "pi-ano:diff-review:git-changed";
