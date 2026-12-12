---
'fair-events': minor
'fair-events-experimental': patch
---

Show the event's organizer and team members in their own "Organizer and team" card below Details on the Manage Event screen, so Categories and Venue stay near the top of Details. The card appears only while at least one of the two sections is available. Sections other plugins add through `fairEvents.manageEvent.detailsSections` can opt into the card with `placement: 'organizer-and-team'`; sections without it stay above Categories.
