---
'fair-events': minor
---

Complete campaign facts now include the ticket options and booking extras of the requested occurrence under `booking`, so Event Content Studio can describe what attendees can book and what it costs. The new object lists the site currency, every sale period with its window, each ticket type with its price per period, and each extra with its fixed or per-period price. A generated occurrence reads its series' configuration. An explicitly free price is `0`, and a missing price is `null`. Disabled and group-restricted ticket types are included with flags, but group IDs, remaining places and discounts are not. An event without tickets or extras returns empty lists. Base and public campaign facts are unchanged.
