---
"@anorebel/pi-ano-subagents": minor
---

Sub-agents now show as live cards in the conversation, one per run: name and task, a spinner (then ✓ or ✗), model, thinking level, turns, tool uses, tokens and elapsed time, and a `⎿` line with what the run is doing. Live cards use the theme's pending background, finished ones the success or error background. The roster below the editor starts with a `● main` row, right-aligns each run's elapsed time and tokens, and can also be reached with Left from an empty editor; its hint line lists the keys. The RPC `toolCalls` count is now the run's real tool-call count. Hosts without `outputPad` in the render context keep the previous plain lines.
