---
'fair-events': patch
---

The readme now explains how to update a site that takes payments through Fair Payments Connector. Update both plugins in either order with the Connector active. If the site only sells event tickets, you can then deactivate the Connector, and Fair Events keeps using the stored Mollie connection without a new authorization. Reactivating the Connector switches back. The readme also explains that returning to Fair Events 2.7.0 or earlier means restoring the backup made before updating, because this version upgrades the event schedule tables.
