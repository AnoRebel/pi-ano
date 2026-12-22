---
"@anorebel/pi-ano-subagents": minor
---

Councils gain Fusion-style purposes: `/council --reason|--investigate|--research|--validate [--repair]` (or `purpose` and `repair: true` on the `council` action) scores the members' answers blind (by letter, names removed), gives the weakest or flagged answer at most one retry with the critique, and merges with the scores. `council.evaluator` and `council.merger` pick the stage models; the estimate, fleet and result card cover the new stages, and a failed stage keeps the answers. Tasks take `attest: true`: when the run ends, `attestation.json` records the task, model, times, exit state, tool calls, files, usage and the SHA-256 of the report and transcript; `status` with `verify: true` rechecks them.
