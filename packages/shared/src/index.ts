export const PACKAGE_NAME = "@anorebel/pi-ano-shared";

export * from "./column.js";
export * from "./command.js";
export * from "./config.js";
export * from "./dialogs.js";
export * from "./feedback-addon.js";
export * from "./host.js";
export * from "./messages.js";
export * from "./overflow.js";
export * from "./packaging.js";
export * from "./abort.js";
export * from "./settings.js";
export * from "./subagent-gate.js";

/**
 * The Git diff launcher. diff-review asks on DIFF_LAUNCHER_EVENT (`{ claimed: false }`) before drawing
 * its own `[Git diff]` row; the UI status line sets `claimed` when it shows the button beside its command
 * hints, and emits DIFF_OPEN_EVENT when it is clicked.
 */
export const DIFF_LAUNCHER_EVENT = "pi-ano:diff-review:launcher";
export const DIFF_OPEN_EVENT = "pi-ano:diff-review:open";
/** Emitted after a Git viewer app (lazygit, tig…) returns the terminal: anything showing Git state re-reads it. */
export const GIT_CHANGED_EVENT = "pi-ano:diff-review:git-changed";

/**
 * Background jobs (misc) in the UI status line. misc emits JOBS_STATUS_EVENT (`{ text, claimed: false }`)
 * whenever its footer text changes; the UI status line sets `claimed` when it shows the text itself (as
 * a button), and misc then leaves Pi's footer status alone. A click emits JOBS_OPEN_EVENT; the UI emits
 * JOBS_REFRESH_EVENT once its status line is up, so misc sends its text again.
 */
export const JOBS_STATUS_EVENT = "pi-ano:jobs:status:v1";
export const JOBS_OPEN_EVENT = "pi-ano:jobs:open:v1";
export const JOBS_REFRESH_EVENT = "pi-ano:jobs:refresh:v1";
/** The person cleared the finished jobs from view (status line or JOBS panel); their logs stay. */
export const JOBS_CLEAR_EVENT = "pi-ano:jobs:clear:v1";
