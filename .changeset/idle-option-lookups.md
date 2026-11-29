---
'fair-events': patch
'fair-events-experimental': patch
---

Pages load with fewer database queries. Notification and alert features no longer look up their settings on every request when they have nothing to do, whether or not they were ever configured: weekly Telegram, bulk and individual emails, Instagram posts, sales summaries, ticket sale alerts, the paused-site email, team members, and the Meta Conversions API and WhatsApp connectors. Configured features work as before. Saving settings still schedules the next send right away. An hourly check, which also runs on activation, re-queues a send whose scheduled event went missing and resumes unfinished Instagram posts. Ticket sale alert settings saved in the format used before per-organizer switches are rewritten once during the database upgrade (version 3.59.0). Uninstalling either plugin removes only the small defaults this release adds.
