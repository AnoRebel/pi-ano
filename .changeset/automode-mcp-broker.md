---
"@anorebel/pi-ano-automode": patch
---

An MCP call you approved in automode's dialog is no longer asked again by pi-mcp-adapter: automode answers the adapter's approval broker with "allow once" for that exact call only. Calls automode allowed without asking, MCP UI and script calls still go through the adapter's own approvals. Arguments with a `__proto__` key are now refused, so they can't hide values from the approval dialog.
