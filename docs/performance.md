# Performance

Render budget for the UI hot paths, and what pi-ano adds to the model context ([Context cost](#context-cost)). Budget: **p95 ≤ 12 ms** per render; idle CPU must stay ~0 (no timers).

| Path | p95 (ms) |
|---|---:|
| `transcript.render(200)` | 0.484 |
| `panels.render(40)` | 0.496 |
| `pane.render(200)` | 0.872 |

Fixture: 3000 transcript calls in 751 groups, 9 panels expanded, 200×50 terminal, 200 samples.

Run: `bun run perf`.

## Context cost

What pi-ano adds to the model's context, measured by loading every extension and serialising each
registered tool's name, description and input schema (about 3.5 characters per token).

| Tool | Package | Tokens per request |
|---|---|---:|
| `ask_user` | ask | ~260 |
| `ask_user_question` | ask | ~200 |
| `search` | search | ~190 |
| **Total** | | **~650** |

- **No system prompt changes.** No package edits the system prompt or injects hidden context
  messages. The sidebar, panels, footer, dialogs, settings hub and automode decisions run in the
  terminal only and never reach the model.
- **Two ask tools.** `ask_user_question` keeps the old name and schema for subagents and prompts
  that already call it; it is skipped while the legacy permissions extension provides it.
- **Tool results.** `search` caps each result at `maxInlineChars` (default 8000 characters,
  about 2,300 tokens); the full response stays in the tool's details, which the model doesn't see.
- **Messages you trigger.** `/diff` "explain", feedback comments and background `ask_user`
  answers arrive as ordinary follow-up messages, sized by what you wrote.

### Extra model calls

These run outside the conversation, so they don't grow the context, but they are billed:

| Feature | Default | Cost per call |
|---|---|---|
| Helpers (`/recap`, `/heads-up`, `/next`) | Manual; `/helpers <name> on` runs them automatically | Resends the conversation (usually a prompt-cache hit) plus one short instruction; at most 2,000 output tokens |
| Automode classifier (`classifierModel`) | Off | One small request per tool call the rules leave undecided |
| Search ranking (`rankingModel`) | Off | One request per `thorough` search |
