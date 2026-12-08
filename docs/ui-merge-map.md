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
| Keyboard/wheel/click panel navigation | `ui/src/modes.ts` + action registry | Shortcuts, Pointer support |
| Responsive section rail | `settings/src/view.ts` (ported) | Settings workspace |

## From Slate

| Feature | New home | Spec |
|---|---|---|
| Independent surfaces | `ui/src/surfaces/registry.ts` | Independent surface ownership |
| Focused mode, sidebar toggle | `ui/src/modes.ts` | Responsive layout modes |
| Grouped tool calls, durations, edit counts | `ui/src/transcript/group.ts` | Grouped tool transcript |
| Diff cards | `ui/src/transcript/diff.ts` | Grouped tool transcript |
| Working indicator | `ui/src/status.ts` activity model | Working indicator |
| Theme picker and palettes | `ui/src/theme/palettes.ts` | Themes and palettes |
| Media preview and shelf actions | `ui/src/media.ts` | Media preview |
| Shortcut registry | `ui/src/input/actions.ts` | Shortcuts |
| Width/density/footer settings | `ui/src/config.ts` + `/ui` | Settings workspace |

## Manual parity checklist

Run on a real terminal; unit tests cover the logic but not physical-terminal visuals:

- [ ] Sidebar on the right and on the left; width 15–40; hide/show; restart keeps both.
- [ ] Narrow terminal (80 cols) switches to focused mode; drawer opens, jumps 1–9, pins.
- [ ] Very wide terminal (≥240 cols) uses wide mode; pin overrides both directions.
- [ ] Nine panels expand/collapse; each scrolls; unavailable panels say why.
- [ ] Activity row: Working → Thinking → Replying → Running tools; cancel resets.
- [ ] Permission badge reads Strict / Ask risky / Allow all and never changes policy.
- [ ] Tool group: durations, edit counts, failure marker, exit code, long-output expand, scroll survives new calls.
- [ ] Diff card preview and expansion; `D` hands off to the native diff review.
- [ ] Theme picker repaints owned surfaces; light appearance readable; no stale ANSI.
- [ ] Image token preview with Kitty/iTerm2 and text fallback; open/copy actions.
- [ ] Every mouse action has a key; dialogs outrank the sidebar; composer draft preserved.
- [ ] Ask and permission dialogs open inline above the composer; centered still selectable.
- [ ] Settings hub opens (centered by default), inline switch works, drafts survive.
- [ ] Ask/Search/Automode/Subagents/UI rows render and hand off to their commands.
- [ ] Subagent drill-in: fleet states, transcript, steer/follow-up/resume, Esc back keeps the run.
- [ ] `bun run perf` stays inside the recorded budget; no idle timers.
- [ ] Pi 1.8.0 and Pi-Bolt 1.4.0 both load the packages (see `docs/verification.md`).

The UI mounts the split side column by default (`/ui pane column`, a non-capturing overlay plus a
reserved-column lease); `/ui pane widget` falls back to panels above the editor.
