---
'fair-events': patch
'fair-payments-connector': patch
---

A ticket buyer is no longer at risk of paying twice when the connection to Mollie drops while a payment is being created. Trying again now continues the payment that was already created, or confirms the ticket if it was paid. If Mollie can't be checked at that moment, no new payment is created and the buyer can try again shortly. Repeating "Retry payment" also continues the same payment.
