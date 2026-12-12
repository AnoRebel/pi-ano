---
"@anorebel/pi-ano-ask": minor
---

The legacy `ask_user_question` tool now switches on and off at once from the settings hub (no reload): it is always registered and the setting toggles whether it is active. On a Pi without tool switching it still applies after `/reload`.
