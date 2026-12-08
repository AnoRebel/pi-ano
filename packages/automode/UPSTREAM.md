# Upstream

Parts of this package are adapted from **pi-automode** in
[GaganSD/coding-agent-toolkit](https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-automode)
(pinned `main@2026-12-04`, see `upstream/ledger.yaml`), MIT, Copyright (c) 2026 Gagan Devagiri.
Each adapted file says so in its first line.

| Here | Upstream |
|---|---|
| `src/shell.ts` | `src/core/shell.ts` (verified read-only programs, PATH and realpath resolution, trusted prefixes), extended into a parser for deny rules |
| `src/gate.ts` `builtinBlock` | `src/default-rules.ts` blocklist |
| `src/freeze.ts` | `src/runtime/freeze.ts` |
| `src/escape.ts` | `src/runtime/escape.ts` |
| `src/classifier.ts` | `src/reviewer.ts`, `src/evidence.ts`, `src/decision-model/envelope.ts`, `validate.ts`, `questions.ts`, `src/core/reviewable-command.ts` |
| `src/commands.ts` | `/automode rules` and `/automode logs` in `src/ui.ts` |
| `src/launcher.ts`, `src/bin.ts` | `src/launcher.ts`, `bin/pi-automode.js` |

Adopted: shell composition and expansions are never routine; programs are proven by realpath, not
name; per-program option allowlists; hard-linked operands ask; frozen, pinned arguments; display
escaping of bidi and invisible characters; protected `.envrc`, `authorized_keys`, `Jenkinsfile`,
`.env` directories; the default catastrophic-command blocks; a metadata-only, bounded review
envelope with exact output validation, a request budget and a breaker; the verified launcher.

Not adopted: blocking MCP and extension tools (pi-ano asks instead, see `docs/automode.md`);
pi-automode's settings panel, decision-model picker, consent binding and evidence fingerprints;
its rule syntax (`exact`/`regex` modes, per-tool path rules); "Always Allow" pattern proposals;
approval timeouts that fall back to the model.

## License

```
MIT License

Copyright (c) 2026 Gagan Devagiri

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
