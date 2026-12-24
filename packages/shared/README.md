# @anorebel/pi-ano-shared

The library the [pi-ano](https://github.com/AnoRebel/pi-ano) packages share. It holds the config
store every package writes to, dialog placement, the settings-owner contract and registry, ANSI-safe
overflow helpers, a host capability probe and the packaging checks CI and `pi-ano doctor` run. It
is not a Pi extension and registers nothing on its own.

## Install

```bash
npm install @anorebel/pi-ano-shared
```

JSR: `jsr:@anorebel/pi-ano-shared`. Peer dependency: `@earendil-works/pi-tui`.

## What it exports

| Module | Exports |
|---|---|
| `config` | `agentDir()`, `configPath(pkg)`, `loadConfig(pkg, parse)`, `saveConfig(pkg, value)`, `backupFile`, `ConfigError` |
| `dialogs` | `dialogConfig()`, `dialogPlacement(id)`, `DEFAULT_DIALOGS` |
| `settings` | `SettingsOwner`/`SettingsRow` types, `SETTINGS_TABS`, `createOwnerRegistry()`, `registerOwner()`, `OWNER_REGISTER_EVENT` |
| `overflow` | `fitLine`, `truncateWithMarker`, `wrapCell`, `boundedHeight` (ANSI-preserving) |
| `host` | Capability probe: mode, UI surfaces, widgets, overlays, mouse, event bus, Pi-Bolt detection |
| `display` | Footer segment and sidebar panel layout model, display templates |
| `subagent-gate` | `setSubagentCheck(check)`, `subagentCallIsQuiet(input, cwd)`: subagents tells automode whether a `subagent` call needs an approval |
| `abort` | `abortableUi(ui, signal)`: cancels open dialogs when a signal aborts |
| `packaging` | Manifest, import and publish checks |

## Configuration

`loadConfig("<pkg>", parse)` reads `~/.pi/agent/pi-ano/<pkg>.json`, or the same path under
`PI_CODING_AGENT_DIR`. A missing file hands `undefined` to the parser so it can return defaults;
bad JSON or a failed parse throws and leaves the file alone. `saveConfig` writes atomically with
mode `0600` and keeps the previous file as `<pkg>.json.bak`.

`~/.pi/agent/pi-ano/dialogs.json` sets where dialogs open:

```json
{ "default": "inline", "perDialog": { "settings": "centered", "ask": "inline", "permissions": "inline", "subagent": "inline" } }
```

Placements are `inline`, `centered` and `auto`; dialog ids are `settings`, `ask`, `permissions`
and `subagent`. Without a file, everything is `inline` except `settings`, which is `centered`.

## How it connects

Every other package except `clipboard`, `diff-review` and `pringled` depends on it. `registerOwner`
emits `pi-ano:settings-owner:register:v1`, which
the settings hub in [`@anorebel/pi-ano-ui`](https://github.com/AnoRebel/pi-ano/tree/main/packages/ui#settings-hub) answers.

See the [module map](https://github.com/AnoRebel/pi-ano/blob/main/docs/modules.md#anorebelpi-ano-shared).

MIT License
