---
'fair-events': minor
'fair-audience': patch
---

Refund one paid ticket through its original Mollie payment. Fair Events checks that the ticket's price can be determined from the purchase's own payment and records the refund before contacting Mollie, so a lost answer is looked up instead of being sent twice. While the outcome is unknown, the ticket shows Refund pending and can't be checked in. A completed refund invalidates only that ticket and releases its place. A failed one restores its admission. The purchase's payment history lists the refund next to the original charge. Fair Audience refuses check-in and ticket changes while a refund is pending, and updates the purchaser's registration once a refund completes.
