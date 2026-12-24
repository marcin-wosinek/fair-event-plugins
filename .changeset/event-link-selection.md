---
'fair-finance': patch
'fair-payments-connector': patch
---

Linking a finance entry, split allocation, transfer or transaction to an event now uses the WordPress searchable selector: events can be chosen with the keyboard, events of the same name are told apart by date, and a failed search is reported. In Fair Finance, a link that isn't an event goes in its own URL field. Removing a split allocation no longer moves an unfinished link search to another allocation. On the transaction page, dates of a recurring event show the event's title.
