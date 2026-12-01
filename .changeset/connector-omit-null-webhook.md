---
'fair-payments-connector': patch
---

Let integrations create a Mollie payment without a webhook URL by setting `webhook_url` to `null` in the `fair_payment_before_initiate_payment` filter. Payments keep sending the configured webhook URL otherwise.
