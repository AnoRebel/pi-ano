---
"@anorebel/pi-ano-search": minor
---

Search results now say where they stop. When a limit applied, a short `note:` line follows the hits: results capped (with the total found), duplicates merged, results outside `domains` dropped, a thin answer, a thorough search with a failed provider, every provider judged off-topic, `recency` not applied or not understood, or a page cut when fetched. An empty answer says it is not proof of absence. Notes are also in `details.notes` and `structuredContent.notes`; a search with no limits adds nothing. Providers can declare `recency: true` when they filter by date.
