---
'fair-events': patch
---

Ticket checkout no longer re-sends a purchase after WordPress rejects it because the visitor's session changed (for example, after signing in again in another tab). The form asks the buyer to refresh the page and submit again, so a rejected submission can no longer reach the payment provider.
