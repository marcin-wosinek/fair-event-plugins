---
'fair-events': minor
'fair-events-experimental': patch
---

Make Ticketing always available in Fair Events. The Ticketing card is gone from Fair Events → Settings → General, and Prices, List, and Messages on Manage Event follow only each event's own eligibility. Upgrading a site that turned Ticketing off brings it back: a stored `fair_events_features.ticketing = false`, `define( 'FAIR_EVENTS_FEATURE_TICKETING', false )` in wp-config.php, and a `fair_events_feature_enabled` filter returning false no longer disable it. Existing ticket types, prices, sale periods, and booking confirmation messages are kept unchanged, and each event keeps its own sale periods. Fair Events Experimental's Ticketing extensions setting still controls only group pricing and permission rules.
