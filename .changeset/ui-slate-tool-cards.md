---
"@anorebel/pi-ano-ui": patch
---

Rich tool cards from pi-slate with zero added model context (drawn through Pi's
`registerToolRenderer`; no tool is re-registered): syntax-highlighted diff cards for edit
and write, grouped consecutive reads, `[image-N]` paste tokens with a sidebar peek, tokens/sec and
the running MCP server/tool in the status line, each behind an Appearance toggle (on by default).
Removes the never-mounted surface registry, action registry, old transcript/diff text cards and
media helpers. Adds `shiki` and `diff` as dependencies.
