# UI merge map

Every feature taken from the two reference UIs, [pi-atelier](https://github.com/michaelmjhhhh/pi-atelier)
and pi-slate ([GaganSD/coding-agent-toolkit](https://github.com/GaganSD/coding-agent-toolkit)), and where it lives now. The pane adapter is
the only version-sensitive module; everything else is pure render over data.

## From Atelier

| Feature | New home | Spec |
|---|---|---|
| Split-pane sidebar, width, hide | `ui/src/pane/adapter.ts` | `ui` Sidebar toggle, side and width |
| Panel stack, collapse, scroll | `ui/src/panels/stack.ts` | Panel stack |
| Panel data (context, todos, workspace, usage, subagents, tools, alerts, diagnostics) | `ui/src/panels/data.ts` | Panel stack |
| Activity row and permission badge | `ui/src/status.ts` | Live activity and permission status |
| Diagnostics lease | `panels/src/lens.ts` (diagnostics panel contract) | Panel stack |
| Permission prompts on the dialog host | `automode/src/dialog.ts` + `ui/src/dialogs/host.ts` | Dialog placement |
| Settings workspace (drafts, lease, handoff) | `settings/src/*` (ported) | Settings workspace |
| Keyboard/wheel/click panel navigation | `ui/src/modes.ts` | Shortcuts, Pointer support |
| Responsive section rail | `settings/src/view.ts` (ported) | Settings workspace |

## From Slate

"Wired" means the extension mounts it at runtime; everything else in this table is gone.

| Feature | New home | Status |
|---|---|---|
| Focused mode, sidebar toggle | `ui/src/modes.ts` | Wired (`/ui mode`) |
| Sidebar inspector, clickable panels, keyboard panel focus | `ui/src/panels/inspector.ts`, `interact.ts` | Wired. Click a header to toggle, a line to inspect, wheel scrolls a panel; `ctrl+alt+f`/`/ui focus` for keys. Slate's split-owned chat slot and shortcut editor are not ported. |
| Tool cards with zero context: renderers for Pi's `read`/`edit`/`write` through `registerToolRenderer` (Slate re-registers the tools; pi-ano registers none) | `ui/src/transcript/tools.ts` | Wired (`toolCards`, applies to new rows). Bash keeps Pi's card, as in Slate. Pi < 1.8: off. |
| Syntax-highlighted diff cards for edit and write, split/unified, word emphasis, `+N -M` counts | `ui/src/transcript/diff-view.ts`, `diff-highlight.ts` (Shiki), `diff-config.ts` | Wired. Write diffs use a snapshot from the `tool_call` hook instead of Slate's wrapped `execute`. |
| Grouped consecutive reads | `ui/src/transcript/read-group.ts` | Wired. Slate's general tool-group painter (durations, mixed tools) is not ported; Pi's own cards show the rest. |
| `[image-N]` paste tokens, atomic delete, peek, attach on submit | `ui/src/input/image-tokens.ts`, `placeholders.ts`, `atomic-delete.ts` | Wired (`imageTokens`). Patches the mounted editor instance instead of owning the editor. The sidebar peek is text; the picture is on the image shelf (below); Slate's 50 ms rewrite of typed (unbracketed) paths is dropped, they still attach on submit. |
| Composer (`composer.ts`): frame, prompt mark, edge labels, wheel scroll, caret token paint | `ui/src/input/composer.ts`, `editor-features.ts` | Wired (`composer`, off by default). Decorates the mounted editor instance instead of installing a `CustomEditor` subclass. Not ported: git branch label, PID, effort-border toggle, progress animations, Down-boundary hook (subagents keeps its own). |
| Composer selection (`composer-selection.ts`) | `ui/src/input/composer-selection.ts` | Wired: `composerSelection` (off) for Ctrl+A / Ctrl+C / paste click, pi-slate's keys; `textSelection` (on) adds Shift+arrow and fullscreen mouse ranges. No shortcut panel. |
| Shell layouts (`layout.ts`, `workspace-layout.ts`, `sidebar-layout.ts`) | `ui/src/layout/presets.ts` | Wired (`layout`: workbench/quiet/slate) as adjustments to the existing mode and width. Not ported: drag-to-resize, pi-slate's own sidebar slot budgeting (summary/files/dock), header logo, message-length window. |
| Image shelf, peek, hover (`image-peek.ts`, `image-placeholders.ts`) | `ui/src/input/image-shelf.ts`, `image-tokens.ts` | Wired (`imageShelf` on, `imageHover` off). The shelf is a widget above the composer, not a sidebar section. Click snaps the caret out of a token. |
| Token rate | `ui/src/token-rate.ts` | Wired (`tokenRate`), in the status line while a reply streams |
| MCP activity | `ui/src/mcp-activity.ts` | Wired (`mcpActivity`): the running server and tool in the status line. Slate's per-server call counts and error rows are not ported. |
| Render performance | `transcript/diff-view.ts`, `extension.ts` | Wired: cards reused via `lastComponent`, word emphasis only for shown rows, one batched repaint after highlighting, sidebar rows cached until data changes, streaming status repaints only when its text changes |
| Working indicator | `ui/src/status.ts` activity model | Wired |
| Theme picker and palettes | `ui/src/theme/palettes.ts` | Wired (`/ui palette`); diff colors follow the palette |
| Width/density/footer settings | `ui/src/config.ts` + `/ui` | Wired |
| Independent surfaces | — | Removed (`surfaces/registry.ts`): never mounted; per-feature toggles in `ui.json` replace it |
| Shortcut registry | — | Removed (`input/actions.ts`): never mounted; Pi's keybindings apply |
| Old transcript model and diff text cards | — | Removed (`transcript/group.ts`, `transcript/diff.ts`, `media.ts`): replaced by the ports above |

## Manual parity checklist

Run on a real terminal; unit tests cover the logic but not physical-terminal visuals:

- [ ] Sidebar on the right and on the left; width 15–40; hide/show; restart keeps both.
- [ ] Narrow terminal (80 cols) switches to focused mode; drawer opens, jumps 1–9, pins.
- [ ] Very wide terminal (≥240 cols) uses wide mode; pin overrides both directions.
- [ ] Nine panels expand/collapse; each scrolls; unavailable panels say why.
- [ ] Activity row: Working → Thinking → Replying → Running tools; cancel resets.
- [ ] Permission badge reads Strict / Ask risky / Allow all and never changes policy.
- [ ] Consecutive reads collapse to `read N files`; expanding lists them; a failed read is never hidden.
- [ ] Edit/write diff cards: highlighted, split from 100 columns of main column, 16-row preview, expansion; fit beside the sidebar.
- [ ] Theme picker repaints owned surfaces; light appearance readable; no stale ANSI.
- [ ] Paste an image path: `[image-N]` appears, backspace removes it whole, caret on it peeks in the sidebar, the image is attached on submit.
- [ ] Status line shows `N tok/s` while streaming and `MCP server·tool` while an MCP call runs.
- [ ] Every mouse action has a key; dialogs outrank the sidebar; composer draft preserved.
- [ ] Ask and permission dialogs open inline above the composer; centered still selectable.
- [ ] Settings hub opens (centered by default), inline switch works, drafts survive.
- [ ] Ask/Search/Automode/Subagents/UI rows render and hand off to their commands.
- [ ] Subagent drill-in: fleet states, transcript, steer/follow-up/resume, Esc back keeps the run.
- [ ] `bun run perf` stays inside the recorded budget; no idle timers.
- [ ] Pi 1.8.0 and Pi-Bolt 1.4.0 both load the packages (see `docs/verification.md`).

The UI mounts the split side column by default (`/ui pane column`, a non-capturing overlay plus a
reserved-column lease); `/ui pane widget` falls back to panels above the editor.
