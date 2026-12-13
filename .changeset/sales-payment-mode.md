---
'fair-events': minor
'fair-payments-connector': minor
---

Sales notifications now separate test payments from real sales. Ticket sale alerts on Telegram say whether a payment was made in test or production mode, and daily and weekly digests give their totals, event totals and ticket counts per mode. Sales summary emails show Production figures first, then Test and Unknown figures when an event has any, and say when a period had only test payments. A payment keeps the mode Mollie reported when it was made, even if the site switches modes later. Older payments whose mode was never recorded are shown as Unknown and are not counted in production figures. Free and manually recorded tickets are counted in Production, as before.
