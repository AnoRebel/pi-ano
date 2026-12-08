# Upstream ledger

Projects pi-ano learns from or derives code from. `bun run upstream:check` reports the
latest GitHub release for each entry; `--offline` lists the pins without a network call.
The check is read-only: it never edits packages or this file.

Pinned revisions name what was inspected or what a local package was built against. A
`update` row means "compare against this release", not "upgrade automatically".

When a package derives code, it gets its own `UPSTREAM.md` next to `package.json` with
the exact files, the license notice and the adopted/rejected changes.

```yaml
version: 1
entries:
  - name: coding-agent-toolkit
    repo: GaganSD/coding-agent-toolkit
    pinned: main@2026-12-04
    license: MIT
    packages: [pi-slate, pi-web-search, pi-ask, pi-automode]
    notes: Reference for the UI merge, search sources, ask features and automode rules.
  - name: pi-atelier
    repo: michaelmjhhhh/pi-atelier
    pinned: 0.22.0
    license: MIT
    notes: Local snapshot is 0.16.0 plus changes; the panel stack and status row are ported.
  - name: pi-web-access
    repo: nicobailon/pi-web-access
    pinned: 0.48.0
    license: MIT
    notes: Current search behaviour to preserve (Exa, DuckDuckGo, reader).
  - name: rpiv-ask-user-question
    repo: juicesharp/rpiv-mono
    pinned: 2.16.0
    license: MIT
    notes: The ask_user_question contract that must stay compatible.
  - name: pi-subagents
    repo: nicobailon/pi-subagents
    pinned: 0.90.0
    license: MIT
    notes: Integration only (event-bus RPC); no code derived.
```
