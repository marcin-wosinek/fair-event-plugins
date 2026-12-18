---
'fair-events': minor
'fair-payments-connector': patch
---

Fair Events can now sell and refund tickets on its own once Fair Payments Connector is deactivated, with the Mollie connection already stored on the site. It starts the checkout, receives Mollie's payment notifications on the same address, confirms each purchase once, and requests and follows refunds, also for tickets bought earlier through the Connector. Each payment keeps the test or live mode it was started in. Statistics, revenue, purchase history and sales summaries stay the same with or without the Connector. While the Connector is active it handles every payment as before, and after it is reactivated it finishes payments Fair Events started and lists them under the same numbers. The integration fee follows the same rule in both setups. Simple Payment blocks and group fees still need the Connector.
