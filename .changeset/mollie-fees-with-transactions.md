---
"fair-finance": patch
---

Reconciliation now keeps Mollie fees with their transactions in payouts that include refunds. When a settlement report lists the rounding Mollie withheld with the payment fees, each payment is allocated at its recorded net amount, and each refund absorbs its share of the refund fees, without a separate costs line. When the fee evidence doesn't support this, the existing split with one settlement-costs line is kept, and the reason is shown.
