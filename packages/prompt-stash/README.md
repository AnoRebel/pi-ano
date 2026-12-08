# @anorebel/pi-ano-prompt-stash

Local Prompt Stash: save drafts and bring them back from a searchable picker, without replacing
Atelier or the queue editor. **Alt+S** stashes the current draft; with an empty composer it opens
the picker.

![Prompt stash picker](https://raw.githubusercontent.com/AnoRebel/pi-ano/main/docs/images/prompt-stash.png)

## Install

```bash
pi install npm:@anorebel/pi-ano-prompt-stash
```

Run `/reload` when idle after installing or changing this extension.

## Use

- **Alt+S** saves a nonempty draft and clears the composer. With an empty composer, it opens the picker.
- **`/stash`** opens the picker. Type words to filter the full prompt text; all words must match, regardless of case.
- **↑ / ↓** selects a prompt. **Enter** restores it. A different unfinished draft is saved first; a failed save leaves the composer unchanged. Restored prompts remain reusable.
- **Ctrl+N** adds a multiline prompt. **Ctrl+D** removes the selected result. **Ctrl+X** asks before clearing all saved prompts. **Esc** closes the picker.
- **`/stash add [text]`** saves text, or opens a multiline editor when text is omitted.
- **`/stash remove <id>`** removes one prompt by its displayed ID.
- **`/stash clear`** asks before deleting prompts. Prompts another session saves after the confirmation opens are retained.
- **`/stash shortcut`** changes the binding and reloads Pi. Pi must be idle. Plain typing keys and core/fullscreen shortcut conflicts are rejected; Pi reports extension-level conflicts.

The status rail shows only a count when the stash is nonempty. The picker adapts from side-by-side list/preview to a stacked layout. On extremely small terminals it asks you to enlarge the terminal; Esc still closes it.

## Storage and safety

`~/.pi/agent/prompt-stash.json` (or `$PI_CODING_AGENT_DIR/prompt-stash.json`) uses the upstream file format and also holds the shortcut. It is plain text with mode `0600`: **do not stash secrets**. Keep the stash and its lock/temporary files out of any dotfiles you sync.

Each write acquires an exclusive lock, reads the latest file, and replaces it atomically. Contention fails without clearing your draft; try again. A crashed process can leave `prompt-stash.json.lock`: remove it only after checking that no process is writing the stash. Invalid files are not silently replaced.

Counts refresh when this session interacts with the stash; there is no background file watcher. Clipboard image paths are saved as text, not copied image data, so temporary attachments can expire.

## How it connects

While the picker or an editor is open, the stash holds a `local-permissions:ui-lease`, so the
[pi-ano settings hub](https://github.com/AnoRebel/pi-ano/tree/main/packages/settings#readme) and
[pringled](https://github.com/AnoRebel/pi-ano/tree/main/packages/pringled#readme)'s helpers wait for it.
The legacy local permissions extension also waits for active stash dialogs to close before opening a new approval. It otherwise prompts after the configured typing-idle timeout, even with an unfinished draft.

Uses `@anorebel/pi-ano-shared` for abortable dialogs. Part of [pi-ano](https://github.com/AnoRebel/pi-ano).

## Provenance

Adapted from [pi-prompt-stash](https://github.com/utpalsinghdev/pi-extensions/tree/main/packages/pi-prompt-stash), version 0.1.0, commit `d56c5cd94d296843e8710f257800fca77707126d`. Upstream copyright and MIT license are retained in `LICENSE`.

Local changes: searchable picker, safe restore/clear, locked storage, status-only UI, lifecycle cancellation, and coordination with the local permission guard. No third-party npm dependencies were added. Tests: `bun test packages/prompt-stash`.
