# Upstream

This package is a TypeScript port of **pi-sleep-agent**
([aydinnyunus/sleep](https://github.com/aydinnyunus/sleep), npm `pi-sleep-agent@0.8.26`, see
`upstream/ledger.yaml`), MIT, Copyright (c) 2026 Yunus Aydin. No Python is shipped or run. Each
ported file says so in its first line; the license is in [memory-LICENSE](memory-LICENSE).

| Here | Upstream |
|---|---|
| `src/memory/safety.ts` | `sleepkit/safety.py`: redaction, quarantine shapes, trust ceiling, relay and machine-driven detection, target masking |
| `src/memory/store.ts` | `sleepkit/store.py`: capture, candidates, rediscovery, refused collision, promote/refuse/demote/keep/supersede, kind-aware prune, tags, two clocks |
| `src/memory/doctor.ts` | `store.doctor`, `consolidate.urgency`, `consolidate.sleep_gate`, kind lifetimes |
| `src/memory/consolidate.ts` | `sleepkit/consolidate.py` (`distill`, `run_sleep`, `split_blocks`, `parse_stdout`, `ingest_records`) and `prompts/consolidate.md` |
| `src/memory/inject.ts` | `cli.cmd_inject`, `_inject_rank`, `_index_line`, `_age_label`, `_world_age_label` |
| `src/memory/mine.ts` | `sleepkit/mine.py` |
| `src/memory/index.ts` | `extension/index.ts` (capture from `input` and tool events, wake after a run) and `hookio.py` (provenance, tool outcome text) |

Adopted: T0/T1/T2 tiers; secrets redacted before any tier; injection, exfiltration, egress,
destructive and untrusted-source shapes quarantined; directive-shaped text only from the user;
relayed and machine-driven prompts demoted to `inferred`; model output always stamped
`agent`/`observed`; refusal as a recorded verdict that also blocks paraphrases (bigram Jaccard);
cross-session rediscovery; preference promotion needs the user (`--confirmed-by-user`);
speculative non-user records cannot be promoted; demote retracts and re-opens as refused; `keep`;
supersede with `valid_from`/`valid_until`; `ts`/`event_at`; tags; served-record accounting;
doctor findings with per-kind lifetimes and urgency weights that waive the interval; the 120-record
read window, its kind-aware prune and backlog finding; skipped attempts stamped in state; `mine`;
masked, index-form, relevance-ranked, age-labelled injection.

Changed: storage is one locked JSON store plus JSONL buffers under `<agent dir>/pi-ano/memory/`
instead of Markdown files under `~/.sleep`; approved memory is injected too (upstream leaves T2 to
the host's own memory files), into the system prompt once per session instead of a message on every
request; the engine is Pi's model or any CLI instead of `claude`/`omo`/HTTP; a successful empty JSON
answer consumes what was read; triggers replace the nightly cron; capture runs in-process instead of
spawning Python per event; promote can file a record as global.

Not ported: replay measurement (needs two full agent runs per task and a task suite), the
`doctor --contradictions` model adjudication, the `pending/` hand-authored proposal channel,
installers and hooks for other agents, the nightly scheduler and its reports, `MEMORY.md` index files.
