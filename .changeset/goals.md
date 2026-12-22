---
"@anorebel/pi-ano-subagents": minor
---

`/goal` goals over missions: a read-only planner proposes an objective, ordered tasks and completion requirements that you Start, Edit or Cancel (`/goal --direct` and `/goal-direct` start at once); the focused goal's progress shows above the input and `alt+g` (or a click) expands it to the task tree. `/goal:list`, `:status`, `:focus`, `:pause`, `:resume [note]`, `:tweak <change>` and `:clear` manage goals, which survive `/reload` and restarts. An optional final audit (`goal.audit`, `goal.auditModel`, `goal.auditThinking`, also in the Subagents settings tab) checks the whole goal and keeps it open with its findings when it fails. No tool, skill or prompt text: main-agent requests cost the same.
