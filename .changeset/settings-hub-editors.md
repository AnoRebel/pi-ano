---
"@anorebel/pi-ano-settings": minor
"@anorebel/pi-ano-shared": minor
"@anorebel/pi-ano-automode": patch
"@anorebel/pi-ano-ask": patch
"@anorebel/pi-ano-search": patch
"@anorebel/pi-ano-ui": patch
---

The settings hub gets an Enter behaviour for every row. Choices open a searchable picker with descriptions and the current value marked; model rows list the signed-in models grouped by provider; text, number and secret rows get an inline input with validation (secrets masked, never shown); list rows get a multi-select that enables, disables and reorders with keys or the mouse; actions run at once; read-only rows are dimmed, tagged and say where to change them. Owner tabs apply immediately with a `✓` line and Undo; changes that relax a protection ask first through the owner's new `confirm()`. The Models tab edits the session model and thinking level, and saves the default model, default thinking and Ctrl+P models through Pi's settings (probed per method for older hosts). Automode edits the gate, mode (Allow all confirmed, session only), classifier model and threshold; Ask edits placement, the legacy tool and notifications; Search edits provider order, keys, ranking and off-topic models and limits; MCP server rows prepare pi-mcp-adapter's own enable/disable command; Jobs stop actions ask first. The shared `SettingsRow` contract adds kinds (`model`, `text`, `number`, `secret`, `list`, `action`) and fields additively; `saveDialogPlacement` writes one dialog's placement. The picker and inputs are exported from `@anorebel/pi-ano-settings/editors`.
