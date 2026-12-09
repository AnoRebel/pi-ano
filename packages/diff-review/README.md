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
| Command | `/diff [directory]` | Opens the overlay for the repository at `directory` (default: the last one reviewed, else the session's working directory). Running it again closes the overlay. |
| Widget | `[Git diff]` | Clickable launcher below the editor; with `@anorebel/pi-ano-ui` loaded it moves beside the command hints above the editor and this row is hidden. |

Overlay keys:

| Key | Action |
|---|---|
| `tab` / `enter` | Switch focus between files and diff |
| `↑` `↓` `pgup` `pgdn` `home` `end` | Move in the focused list; mouse click and wheel work too |
| `←` `→` | Scroll the diff sideways |
| `a` | Ask about the selected file (or hunk): sends your question as a follow-up, "explain only, do not modify files" |
| `d` | Choose another repository directory |
| `r` | Refresh |
| `esc` / `q` / `ctrl+c` | Close |

Git runs read-only (`GIT_OPTIONAL_LOCKS=0`, no external diff or textconv) with a 10-second timeout
and a bounded output size; larger diffs are truncated with a marker.

## How it connects

No pi-ano dependencies. It won't open while an approval or question is active
(`local-permissions:prompt-state`), and announces the overlay on `local-permissions:ui-lease` so
the settings hub and pringled's helpers stay out of the way. The settings hub's Tools tab offers
a `/diff` handoff.

Part of [pi-ano](https://github.com/AnoRebel/pi-ano). MIT License
