# Spec Delta

## Purpose

Defines the terminal interface the toolkit owns: a toggleable sidebar and merged chat surfaces that combine the panel stack and status information of the current Atelier sidebar with the transcript, tool-grouping and theme features of Slate, plus the dialog host, settings workspace and subagent view, on Pi and Pi-Bolt.

## ADDED Requirements

### Requirement: Responsive layout modes
The interface SHALL provide a full workbench (sidebar, grouped transcript, status row), a focused mode (sidebar hidden), and a wide mode (larger sidebar) as one design. Full workbench SHALL be the default; the active mode SHALL follow terminal width, fullscreen state and window size, and an explicit pin SHALL override the automatic choice until unpinned.

#### Scenario: Start at a normal width
- **WHEN** a session starts at a width where the sidebar fits
- **THEN** the full workbench is active with no manual setup

#### Scenario: Terminal narrows
- **WHEN** the width drops below the sidebar minimum
- **THEN** the interface switches to focused mode, the transcript keeps a usable width, and panel access moves to the drawer

#### Scenario: Pin overrides
- **WHEN** the user pins a mode
- **THEN** that mode stays active across resizes until the user unpins it, and the automatic choice resumes afterwards

### Requirement: Sidebar toggle, side and width
The sidebar SHALL be shown, hidden, resized and placed on the left or right edge at runtime without restarting Pi, with the mode, side and width persisted per user. Hidden mode SHALL return the full width to the transcript and composer.

#### Scenario: Toggle from the keyboard
- **WHEN** the user runs the sidebar toggle command or presses its bound key
- **THEN** the sidebar hides or shows immediately and the transcript reflows without restarting

#### Scenario: Width presets
- **WHEN** the user selects a narrow, medium, wide or custom width
- **THEN** the sidebar adopts that width, bounded by the terminal, and the choice survives a restart

#### Scenario: Side changes
- **WHEN** the user moves the sidebar to the other edge
- **THEN** the sidebar and transcript swap columns immediately, hit regions follow, and the choice survives a restart

### Requirement: Panel stack
The sidebar SHALL present independently collapsible panels for activity, todos, context, workspace, usage, subagents, tools, alerts and diagnostics, plus any settings panel. Each panel SHALL show a complete frame and a compact summary when collapsed.

#### Scenario: Collapse one panel
- **WHEN** the user collapses a panel
- **THEN** the panel keeps its complete border and title, shows its compact summary, and leaves other panels in their previous state

#### Scenario: Content overflow
- **WHEN** a panel's content is taller than the space available
- **THEN** the panel scrolls within its own bounds and the sidebar remains usable

### Requirement: Narrow-screen panel drawer
When the sidebar is hidden by mode or width, the same panels SHALL remain reachable through a keyboard-opened drawer with numbered jumps, selection, scrolling and an explicit pin. The drawer SHALL NOT enable terminal-wide mouse reporting in regular mode.

#### Scenario: Open the drawer
- **WHEN** the user presses the panel key while the sidebar is hidden
- **THEN** the drawer opens with the same panels and selection model, and Escape closes it without changing the pinned mode

#### Scenario: Pin a panel
- **WHEN** the user pins a panel from the drawer
- **THEN** the mode changes so that panel stays visible until unpinned

### Requirement: Live activity and permission status
The interface SHALL show a live activity row with Ready, Working, Thinking, Replying and Running tools states derived from actual session events, and a permission-mode badge that reflects the active policy without changing it. When the host lacks the required API, native activity UI SHALL be preserved.

#### Scenario: Streaming reply
- **WHEN** the provider streams thinking and reply events
- **THEN** the row transitions through Thinking and Replying, and overlapping tool calls stay shown as Running tools until the last finishes

#### Scenario: Permission mode readout
- **WHEN** the permission policy changes
- **THEN** the badge shows Strict, Ask risky or Allow all with its session scope, and displaying the badge alone never grants permission

#### Scenario: No host support
- **WHEN** the host exposes no row or footer API the interface needs
- **THEN** the original native loader and footer remain in place

### Requirement: Grouped tool transcript
The transcript SHALL group consecutive tool calls into collapsible entries with per-call duration, edit counts and failure markers, SHALL preserve the exit code and first error line of a failed call, and SHALL render edit and write diffs as expandable syntax-highlighted cards.

#### Scenario: Collapsed group
- **WHEN** several tool calls complete in sequence
- **THEN** they appear as one collapsible group with a summary, and expanding it reveals each call and its result

#### Scenario: Failed call
- **WHEN** a tool call fails
- **THEN** the group marks one failure, the call shows its exit code and first error line, and the failure marker survives collapse

#### Scenario: Large diff
- **WHEN** an edit changes more lines than the card preview limit
- **THEN** the card shows a bounded preview with the total line count and expansion reveals the full diff

### Requirement: Long output handling
Output longer than the inline limit SHALL be truncated with a visible marker stating how much was omitted and how to expand it, and an expanded card SHALL keep its scroll position when new entries arrive.

#### Scenario: Long command output
- **WHEN** a tool returns more lines than the inline limit
- **THEN** the transcript shows the head, a labeled omission count and the expand action, and the full output remains retrievable

#### Scenario: New output while expanded
- **WHEN** new tool calls arrive while a card is expanded and scrolled
- **THEN** the card's scroll position is preserved

### Requirement: Working indicator
The chat surface SHALL show a working indicator while the model is busy, with a configurable animation, and SHALL stop it as soon as the reply completes or the turn is cancelled.

#### Scenario: Cancel a turn
- **WHEN** the user cancels a running turn
- **THEN** the indicator stops and no animation keeps requesting renders

### Requirement: Themes and palettes
The interface SHALL support selecting a theme and palette at runtime, SHALL apply the host theme by default, and SHALL rebuild cached rendered content when the theme or appearance changes.

#### Scenario: Theme switch
- **WHEN** the user picks another theme or palette
- **THEN** all owned surfaces repaint in the new colors with no stale styling left in cached output

#### Scenario: Light and dark
- **WHEN** the terminal reports light appearance
- **THEN** contrast-dependent elements adapt instead of assuming a dark background

### Requirement: Media preview
The interface SHALL preview images from transcript image tokens and CLI image paths, using native terminal graphics where supported and a text or path fallback elsewhere, and SHALL offer open and copy actions.

#### Scenario: Hover an image token
- **WHEN** the pointer or keyboard focus moves onto an image token
- **THEN** a preview appears within the sidebar or transcript bounds and disappears when focus leaves

#### Scenario: No graphics protocol
- **WHEN** the terminal supports neither Kitty nor iTerm2 images
- **THEN** the token remains readable with a textual placeholder and the open action still works

### Requirement: Shortcuts
Every sidebar, dialog and transcript action SHALL have a default keybinding and SHALL be reassignable from a shortcuts panel that reports conflicts. Every action reachable by mouse SHALL also be reachable by keyboard.

#### Scenario: Reassign a key
- **WHEN** the user assigns a new key to an action
- **THEN** the binding takes effect and a conflict with an existing binding is reported before saving

#### Scenario: Keyboard-only use
- **WHEN** the terminal sends no mouse events
- **THEN** all actions remain reachable through keyboard navigation

### Requirement: Focus and input ownership
Interface navigation SHALL claim input only while it is explicitly active, SHALL release input and any permission lease when it exits, hides, narrows out of view or is disposed, and SHALL NOT steal keystrokes meant for the composer or an open dialog.

#### Scenario: Exit navigation
- **WHEN** the user presses Escape or the navigation command ends
- **THEN** the composer regains input and no overlay or permission lease remains held

#### Scenario: Dialog open
- **WHEN** a permission prompt, question or other dialog owns focus
- **THEN** interface keys do not intercept input intended for that dialog

### Requirement: Pointer support
In fullscreen mode the interface SHALL handle click, double-click, wheel scrolling on panels and drag where meaningful. In regular mode it SHALL NOT enable terminal-wide mouse reporting and SHALL rely on the keyboard paths.

#### Scenario: Wheel over a panel
- **WHEN** the wheel is used over a panel body
- **THEN** that panel scrolls until its limit, after which the sidebar scrolls

#### Scenario: Touch as click
- **WHEN** a touch terminal reports a tap as a primary-button event
- **THEN** the tapped control activates exactly as a click would

### Requirement: Independent surface ownership
The header, footer, editor, sidebar, tool cards and transcript SHALL be independently ownable, so the toolkit may replace one and leave the rest native. Disabling a surface SHALL restore native rendering, and conflicting claims from other UI extensions SHALL resolve deterministically.

#### Scenario: Only the sidebar enabled
- **WHEN** the toolkit owns only the sidebar surface
- **THEN** header, footer, editor and transcript remain native and functional

#### Scenario: Conflicting extension
- **WHEN** another extension claims a surface the toolkit also claims
- **THEN** the configured owner wins and the conflict is reported through diagnostics rather than producing a broken frame

### Requirement: Overflow and width safety
Every owned surface SHALL measure visible terminal columns rather than string length, SHALL fit every rendered line to the available width, and SHALL handle wide characters, emoji, combining characters and ANSI styling. Overlong labels SHALL be truncated with an explicit marker, wrapped where reading matters, or scroll within a bounded region; the interface SHALL NOT emit a line wider than the terminal, clip a frame border, or hide an action without a reachable alternative.

#### Scenario: Narrow dialog
- **WHEN** a dialog's text exceeds the available width
- **THEN** it wraps or truncates with a visible marker, the frame stays intact, and every action remains reachable

#### Scenario: Wide characters
- **WHEN** a panel contains CJK text, emoji or combining marks
- **THEN** column alignment matches what the terminal draws and no line overflows

#### Scenario: Tiny viewport
- **WHEN** the terminal is too short for the normal layout
- **THEN** the interface switches to a compact layout with the same actions instead of clipping content

### Requirement: Dialog placement
The interface SHALL render every dialog it owns through one dialog host with a configurable placement of inline above the composer, centered overlay, or auto, SHALL default to inline, and SHALL allow a per-dialog override. Inline dialogs SHALL have a bounded height, scroll internally, keep the composer visibly paused, and return focus on close. Dialogs owned by other packages SHALL keep their own placement.

#### Scenario: Inline question
- **WHEN** the agent asks a question under the default placement
- **THEN** the form appears directly above the composer, the composer is paused and visibly marked, and answering restores focus without moving the transcript

#### Scenario: Centered preference
- **WHEN** a user selects centered placement for a dialog
- **THEN** that dialog renders as a floating overlay and the inline area stays free

#### Scenario: Auto placement
- **WHEN** placement is auto
- **THEN** the host chooses inline when the terminal has room for the dialog and its minimum content height, and centered otherwise, and states which it chose in settings

#### Scenario: Third-party dialog
- **WHEN** another package opens its own dialog
- **THEN** the interface does not force its placement or restyle it

### Requirement: Settings workspace
The interface SHALL provide the existing settings hub as its settings workspace, preserving its categories, per-tab drafts with markers, save/apply per tab, discard confirmation, owner handoffs, lease rules, search and responsive layout. It SHALL add owners for the new UI, ask, search, automode and subagent settings, SHALL validate every editable value before saving, and SHALL keep the composer draft intact.

#### Scenario: Save an invalid value
- **WHEN** the user enters a value outside a setting's bounds
- **THEN** save is refused with the valid range, the stored configuration is unchanged, and the draft is kept for correction

#### Scenario: Switch tabs with drafts
- **WHEN** the user edits one tab, switches to another and returns
- **THEN** the first tab keeps its draft and marker, and saving one tab does not save another tab's draft

#### Scenario: Owner handoff
- **WHEN** the user activates a row owned by another command
- **THEN** the hub releases its lease, rechecks blockers and the composer draft, and inserts only the allowlisted command without submitting it

#### Scenario: Inline or centered
- **WHEN** the user changes the hub's placement
- **THEN** the same hub component renders in the chosen placement and drafts survive the switch

### Requirement: Single settings surface
The interface SHALL expose exactly one settings workspace and one owner-registration contract. Legacy owner events SHALL be adapted during migration and removed afterwards, and no second settings store, theme store or permission switch SHALL be introduced.

#### Scenario: Legacy owner present
- **WHEN** a package still emits a legacy settings-owner event
- **THEN** the hub adapts its rows during migration and reports the adapter in diagnostics

#### Scenario: Duplicate surface
- **WHEN** two packages try to own the settings workspace
- **THEN** the configured owner wins, the other is disabled, and doctor reports the conflict

### Requirement: Subagent fleet
The interface SHALL list subagent runs with their state (queued, running, done, failed, stopped), agent name, elapsed time, cost and findings count where available, SHALL update from host events rather than polling, and SHALL hide or degrade gracefully when the subagent package is absent.

#### Scenario: Running and finished runs
- **WHEN** a session has several subagent runs
- **THEN** the panel shows each state and updates as runs start, change step and finish

#### Scenario: Package absent
- **WHEN** pi-subagents is not installed or does not answer
- **THEN** the panel shows a read-only explanation instead of stale or invented rows

### Requirement: Subagent drill-in and steering
Opening a subagent SHALL show its live transcript, current action and recent tool calls in place, SHALL accept a steering message, a follow-up queued until the child finishes, resume for a completed run, interrupt and stop with confirmation, and SHALL return to the main session without stopping the run or changing the main transcript. Capabilities SHALL be detected from the host RPC and unsupported actions SHALL be absent rather than failing.

#### Scenario: Steer a running child
- **WHEN** the user sends a message from the drill-in composer while the child runs
- **THEN** the message is delivered as steering, the transcript continues live, and the main session is untouched

#### Scenario: Follow-up a completed child
- **WHEN** the user sends a message to a completed run
- **THEN** the run is resumed with that message and the view follows the new activity

#### Scenario: Stop requires confirmation
- **WHEN** the user asks to stop a child
- **THEN** a confirmation is required and the stop applies only to that child

#### Scenario: Return
- **WHEN** the user leaves the drill-in view
- **THEN** the main transcript and composer are exactly as they were and the child keeps running

### Requirement: Offline subagent fallback
When live control is unavailable, the drill-in SHALL still show recorded run details and transcript where the host exposes them, SHALL clearly mark the view read-only, and SHALL NOT offer controls that cannot work.

#### Scenario: Older host
- **WHEN** the host lacks the subagent RPC
- **THEN** the view shows recorded results with a read-only notice and no steer box
