---
'fair-events': patch
'fair-platform': minor
---

Fair Events has a new **Mollie connection** feature flag, off by default. When it is on, Settings → Payments shows the site's Mollie connection. Without Fair Payments Connector, administrators can connect or reconnect Mollie there. With the Connector active, the tab shows the Connector's connection and links to its settings, and Fair Events makes no Mollie or refresh calls. The Fair Event Plugins OAuth service can now return a single-use handoff code to sites that ask for one, instead of tokens in the return URL. The site redeems the code server to server. Sites that don't ask keep the current return.
