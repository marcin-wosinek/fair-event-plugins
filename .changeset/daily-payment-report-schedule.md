---
'fair-payments-connector': minor
---

Send the daily payment report at 08:00 in the site timezone, by email and Telegram. Payments from a missed or failed run follow as a clearly marked catch-up report with a total for each day. A report whose delivery can't be confirmed is put on hold instead of being sent twice (`wp fair-payments-connector reports`). Sites with little traffic need a server cron job to get the report on time.
