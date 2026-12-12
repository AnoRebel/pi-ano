# @anorebel/pi-ano-memory

Reviewable memory for Pi Coding Agent. While you work it captures observations (your prompts and
which tools ran on which files). When the session goes quiet, a consolidation pass turns them into
provisional candidates. Nothing becomes permanent until you promote it. A TypeScript port of
[pi-sleep-agent](https://github.com/aydinnyunus/sleep) by Yunus Aydin (MIT); see
[UPSTREAM.md](UPSTREAM.md) for what was ported and what was not.

**Off by default.** Installing it changes nothing: no capture, no injected text, no model calls,
zero tokens. Turn it on in `/settings-hub` → **Memory**, or set `"enabled": true` in
`<agent dir>/pi-ano/memory.json`.

## Install

```bash
pi install npm:@anorebel/pi-ano-memory
```

`bunx @anorebel/pi-ano install` includes it (still off). `pi-ano migrate` leaves it alone.

## Tiers

| Tier | What | Written by |
|---|---|---|
| T0 captured | Your prompts (`source=user`, kind `preference`) and tool events (`session touched src/a.ts via edit (ok)`, `session ran bash (failed)`, `source=agent`) | The extension, in-process; no processes spawned |
| T1 provisional | Candidates proposed by consolidation or `mine` | The engine's proposals, after every gate |
| T2 approved | Memory you promoted | Only `/sleep promote` |

Safety, as upstream: secrets are redacted before any tier; text shaped like prompt injection,
exfiltration, data egress, destructive commands or "according to the file…" is quarantined;
directive-shaped text ("always…", "never…") is accepted only from you; prompts a program wrote
(delegate briefs, "then reply DONE" probes, sessions spawned by a host) lose your provenance;
model output is always `agent`/`observed` whatever it claims; a refusal is a recorded verdict and
a paraphrase of a refused idea is refused again. A **preference** the agent inferred can only be
promoted with `--confirmed-by-user` (or `c` in the review list), which records you as its source.

Memory is scoped to the project (git root, else the working directory). `/sleep promote <id> --global`
files an approved record for every project.

## Commands

| Command | Use |
|---|---|
| `/sleep` or `/sleep status` | Counts per tier, last sleep and last skipped attempt, recent approved/provisional/refused/quarantined |
| `/sleep review` | Review list (TUI): `p` promote, `c` promote as confirmed by you, `r` refuse (asks why), `k` keep, Enter shows the full record. Text list in other modes |
| `/sleep now [--dry-run]` | Consolidate now in the background, past the gates; `--dry-run` only reports what the gates say |
| `/sleep show <id>` | Every field, both clocks, the supersede chain, how it is shown to the model |
| `/sleep promote <id> [--confirmed-by-user] [--global] [--dry-run]` | T1 → T2 |
| `/sleep refuse <id> [reason]` | Record that a candidate is wrong |
| `/sleep demote <id> [note]` | Retract approved memory (kept on record) and re-open the candidate as refused |
| `/sleep keep <id> [weeks]` | Park a candidate (default 8 weeks): the queue findings stop naming it |
| `/sleep supersede <old> <new>` | `<old>` stops being valid now, `<new>` starts |
| `/sleep doctor [--stale <value>]` | Read-only findings (below); `--stale` lists approved records still holding a changed value |
| `/sleep mine [--dry-run]` | Instructions you typed in two or more sessions of a project become provisional preferences, without a model call |
| `/sleep inject [preview] [query] [--full]` | Shows the block that would be injected here |
| `/sleep prune [session]` | Archive captured records (all, or one session) |
| `/sleep forget <id>` | Delete a candidate, an approved record or a quarantined entry for good |
| `/sleep capture [--kind k] <text>` | Capture a note in your own words |

## Consolidation

A pass reads the newest 120 captures per project, plus the project's existing candidates (so it
does not restate them), and asks the engine for `{"proposals": [...]}`. Upstream's
`===PROPOSAL===` block format is accepted too. Every proposal then goes through the gates above.
What the pass read is archived; captures it could not read stay when they are preferences,
procedures or warnings. A failed or unparseable answer consumes nothing.

**Engine** (settings → Memory → Engine):

- **Current model**: Pi's active model, one request per project with captures.
- **Specific model**: a `provider/id` from the Model row.
- **Command**: an external CLI. The prompt goes on **stdin**; stdout must be JSON or text that
  contains it. Presets: `claude -p --model haiku`, `codex exec -`, `opencode run`, `pi -p`; or edit
  the Command row. The template is split into arguments without a shell (quotes group words; there
  are no pipes, variables or redirections), runs in the project root with `PI_ANO_MEMORY_CHILD=1`
  (a child Pi with this package stays off), and is stopped after the timeout (default 180 s).

**When** (a list; none selected means manual only): after each run (upstream's wake), after N idle
minutes, at session end (Pi tears extensions down on exit, so the pass runs at the next start), and
the first session start after N hours (replacing upstream's nightly cron). Automatic passes run only
in interactive sessions, in the background, one at a time across sessions (a lock), and stop when
the session shuts down. Each one goes through the gates: at least **min records** captures (3),
and **min interval** hours since the last pass (6), unless doctor findings add up to the **urgency**
bar (2). A skipped attempt is recorded and shown by `/sleep status`.

## Injection and token cost

With memory on, `before_agent_start` appends one block to the system prompt: approved memory
first, then (if **Include provisional** is on) provisional candidates marked unverified, with hosts,
URLs, paths and ports masked. Each line is the record's opening claim plus a pointer
(`[+412 chars: /sleep show c1a2b3c4]`), ranked by overlap with your prompt, newest first on ties,
and packed into the **injection budget** (default 3,000 characters, about 750–850 tokens; the frame
is about 450 characters). The block is built once per session, from the first prompt, and stays
byte-identical on every turn until the store or the Memory settings change, so the provider's
prompt cache keeps hitting. No tool is registered and no skill is listed.

Consolidation costs one engine request per project with captures, with up to 120 short capture
lines and 60 candidate summaries (typically 2–6k input tokens) and up to 4,000 output tokens.

## Doctor findings

Report only; nothing is dropped. `near-duplicate-candidates`, `contradicting-candidates` (names the
older claim by `event_at`, else `ts`, and the `supersede` command to run), `stale-candidate-unrediscovered`,
`unused-candidate-never-served`, `served-ignored`, `buffer-exceeds-consolidation-window`,
`candidate-duplicates-memory`, `broken-supersede-link`, `quarantine-awaiting-review`,
`stale-value-in-memory`. Quiet periods are per kind (stale / unused weeks): fact 4/8, preference
13/26, procedure 8/12, warning 52/52.

## Storage

`<agent dir>/pi-ano/memory/` (`PI_CODING_AGENT_DIR` moves it): `store.json` (candidates, approved
memory, sleep state; written atomically under a lock file shared by every session), `buffer/<session>.jsonl`,
`archive/buffer/`, `quarantine.jsonl`. Settings live in `<agent dir>/pi-ano/memory.json`.

## Coexistence

Works next to pi-memory: different storage, no tools, no shared names. It registers `/sleep`, so
uninstall pi-sleep-agent first if you used it. On Pi-Bolt (Pi 1.7 API) everything works the same;
injection needs `before_agent_start`'s `systemPrompt` and is skipped on a host without it.

## Settings

Memory tab: Enabled, Scope, Include provisional, Injection budget, Engine, Model, Command preset,
Command, Command timeout, When to consolidate, Idle minutes, Startup after, Min records, Min
interval, Doctor urgency; counts (captured, provisional, approved, refused, quarantined, last
sleep); actions Sleep now, Run doctor, Mine preferences, and Review candidates (prepares
`/sleep review`). Every row applies at once; none needs a reload.

## License

MIT. Ported from pi-sleep-agent, MIT, Copyright (c) 2026 Yunus Aydin; both notices are in
[LICENSE](LICENSE).
