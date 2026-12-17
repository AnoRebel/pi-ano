---
"@anorebel/pi-ano-subagents": minor
---

The sub-agent thread draws the conversation with Pi's own chat components, as the main chat does: user and assistant messages (thinking follows Pi's `hideThinkingBlock`), every tool call with its own result rendering (edit diffs, read previews, bash output and exit), and compaction summaries. Streaming messages and running tools update live for in-process runs, and Pi's tool-output key (`ctrl+o`) expands tool output. Agent output is stripped of escape and control sequences, and each message's lines are cached so scrolling never re-renders. In Pi's fullscreen mode the thread fills the terminal, with mouse-wheel scrolling that pauses following, a one-column scrollbar, and a clickable `[ ↓ N new messages · Ctrl+End ]` divider to jump back; Esc returns to the fleet when the thread was opened from it. Hosts without these components keep the text thread.
