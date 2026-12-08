# @anorebel/pi-ano-shared

## 0.2.0

No changes in this release.

## 0.1.1

### Patch Changes

- 9498c7f: `pi-ano install` and `install:local` replace pi-ano entries from the other source (npm vs a checkout, or another clone), so each package loads once. `shared` declares its `@earendil-works/pi-tui` peer and `automode` its `typebox` peer. Every package now ships its own README.
- 5fffcab: The `/diff` and `/stash` overlays center in the main column beside the pi-ano sidebar instead of covering it. `mainColumn()` in shared reads the sidebar's published geometry for any package. The diff-review header shows `~` for the home directory.
- 7138fa2: The hub's Helpers tab works: pringled registers it as a settings owner. Removed hub tabs and handoffs nothing provides (`/ui settings`, `/atelier`, `/permissions`, `/remote`, the empty UI and Subagents tabs) and the Atelier-era owner adapters, the hub's unused appearance and helpers drafts, row reordering, and the unused display types in shared.
