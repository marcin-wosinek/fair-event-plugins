---
'fair-events': patch
---

The readme now explains which payment features work without Fair Payments Connector and which need it. Ticket checkout, refunds, statistics and sales summaries work without it, using the Mollie connection stored on the site. The Simple Payment block, online group fee payments, payment reconciliation in Fair Finance and the Connector Experimental features still need it. Whenever the Connector is active, it handles every Mollie payment, ticket payments included.
