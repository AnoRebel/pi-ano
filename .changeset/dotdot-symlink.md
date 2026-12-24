---
"@anorebel/pi-ano-automode": patch
---

Security: automode refuses a file path where `..` follows a symbolic link and could name two different files. Pi-Bolt 1.7.2 resolves such a path like a shell does, Pi 1.11 drops it as text, so on Pi-Bolt a write outside the workspace could pass as one inside it.
