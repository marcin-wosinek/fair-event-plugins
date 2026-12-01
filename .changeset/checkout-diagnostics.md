---
'fair-events': minor
---

Add a Checkout Diagnostics page for administrators (Fair Events → Checkout Diagnostics). It lists checkout attempts blocked in the last 30 days, including "Cookie check failed" rejections from WordPress before the checkout runs, the spam trap, and the per-IP and per-email rate limits, with filters by time, event and reason and counts per reason. Records hold no buyer details, expire after 30 days and are capped at 10,000 rows. Checkout responses and protections are unchanged.
