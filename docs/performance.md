# Performance

Render budget for the UI hot paths. Budget: **p95 ≤ 12 ms** per render; idle CPU must stay ~0 (no timers).

| Path | p95 (ms) |
|---|---:|
| `transcript.render(200)` | 0.484 |
| `panels.render(40)` | 0.496 |
| `pane.render(200)` | 0.872 |

Fixture: 3000 transcript calls in 751 groups, 9 panels expanded, 200×50 terminal, 200 samples.

Run: `bun run perf`.
