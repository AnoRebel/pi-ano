# @anorebel/pi-ano-diff-review

Review Git changes without leaving Pi. `/diff` opens an overlay that lists the working tree's
changed files (staged, unstaged and untracked) beside the selected file's diff. From there you can
ask the agent to explain a file or a hunk. The list refreshes after `write`, `edit` and `bash`
calls.

![Git diff review overlay](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/diff-review.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-diff-review
```

## What it adds

| Kind | Name | Use |
|---|---|---|
| Command | `/diff [directory]` | Opens the overlay for the repository at `directory` (default: the last one reviewed, else the session's working directory). Running it again closes the overlay. With a [viewer app](#your-own-diff-tools) set, it opens that app instead. |
| Command | `/diff --builtin [directory]` | Always opens the built-in overlay. |
| Settings | Appearance › Git diff | Formatter and viewer app; see below. |
| Widget | `[Git diff]` | Clickable launcher below the editor; with `@anorebel/pi-ano-ui` loaded it moves beside the command hints above the editor and this row is hidden. |

Overlay keys:

| Key | Action |
|---|---|
| `tab` / `enter` | Switch focus between files and diff |
| `↑` `↓` `pgup` `pgdn` `home` `end` | Move in the focused list; mouse click and wheel work too |
| `←` `→` | Scroll the diff sideways |
| `a` | Ask about the selected file (or hunk): sends your question as a follow-up, "explain only, do not modify files" |
| `o` | Open the configured viewer app; the overlay comes back, refreshed, when it exits (shown only when one is set) |
| `d` | Choose another repository directory |
| `r` | Refresh |
| `esc` / `q` / `ctrl+c` | Close |

Git runs read-only (`GIT_OPTIONAL_LOCKS=0`, no external diff or textconv) with a 10-second timeout
and a bounded output size; larger diffs are truncated with a marker.

## Your own diff tools

Both are optional and off by default; `/diff` then behaves exactly as above. Set them in
`/settings-hub` → Appearance → **Git diff** (each row shows whether the program is on your `PATH`)
or in `<agent dir>/pi-ano/diff.json`. Changes apply to the next `/diff`, no reload.

```json
{ "formatter": "delta", "formatterCommand": "", "viewer": "lazygit", "viewerCommand": "" }
```

**Formatter** (`formatter`): pipes each file's diff through a program and shows its colours in the
overlay's diff pane.

| Value | Runs |
|---|---|
| `none` | Built-in colouring (default) |
| `delta` | `delta --paging=never --width {width}` |
| `diff-so-fancy` | `diff-so-fancy` |
| `custom` | `formatterCommand`, e.g. `delta --side-by-side --width {width}` |

Git produces the diff with `--color=always` (still no external diff or textconv) and the program
reads it on stdin; `{width}` becomes the diff pane's width, and the diff is formatted again when
the pane is resized. Only SGR colour escapes from its output reach the screen: OSC (titles,
hyperlinks), cursor moves, screen clears and every other control sequence are stripped. It has 5
seconds and 1 MiB of output; on a timeout, a non-zero exit, too much output or a missing program
the pane shows the built-in diff under a one-line `Formatter failed (…)` note. Formatted output
has no reliable hunk headers, so `a` asks about the whole file while a formatter is in use.

**Viewer app** (`viewer`): a full-screen terminal program that takes over the terminal.

| Value | Runs |
|---|---|
| `none` | Nothing; `/diff` opens the overlay (default) |
| `lazygit` | `lazygit` |
| `hunk` | `hunk diff` |
| `tig` | `tig status` |
| `gitui` | `gitui` |
| `custom` | `viewerCommand` |

`/diff` and the `[Git diff]` button run it in the repository root (of `directory` when given),
handing the terminal over the way Pi does for its external editor: Pi's screen stops, the app
owns the terminal, and Pi redraws when it exits (even if it fails). Afterwards the UI's FILES
panel and an open overlay re-read Git. It never opens while an approval, question or other pi-ano
dialog is open, and never outside the terminal UI. A missing program gets a notice suggesting you
install it. A Pi whose TUI cannot stop and start gets a notice to use `/diff --builtin`.

Commands are split into arguments without a shell: quotes group words, a backslash escapes the
next character, and there are no pipes, variables or globs.

## How it connects

Depends only on `@anorebel/pi-ano-shared` (config, command splitting, settings contract). It
registers its Git diff rows with the settings hub when that is loaded, and emits
`pi-ano:diff-review:git-changed` after a viewer app exits so the UI's FILES panel refreshes. It won't open while an approval or question is active
(`local-permissions:prompt-state`), and announces the overlay on `local-permissions:ui-lease` so
the settings hub and pringled's helpers stay out of the way. The settings hub's Tools tab offers
a `/diff` handoff.

Part of [pi-ano](https://github.com/AnoRebel/pi-ano). MIT License
