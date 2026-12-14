---
'fair-events': minor
'fair-payments-connector': patch
'fair-events-shared': patch
---

Fair Events now creates and upgrades the payment tables that ticket payments use (transactions, line items and the payment log) when Fair Payments Connector isn't active, and leaves them to the Connector whenever it is. Both plugins build these tables from one shared definition and record their progress in a shared version marker. Turning on the Connector after Fair Events ran alone keeps every payment record and skips upgrade steps that already ran. Deactivating or deleting either plugin never drops or recreates a payment table. On multisite, each site has its own tables and owner.
