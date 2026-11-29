---
'fair-events-experimental': minor
'fair-events': minor
---

Organizers can write a private image brief for each event date: instructions for its campaign images, such as wording every poster must include. With Fair Events Experimental's Marketing assets bundle on, the Marketing tab of Manage Event has an Image brief field above the assets, saved with its own button; saving an empty brief clears it. Unsaved text is kept when switching tabs and is covered by the leave-page warning. Each date has its own brief, including the dates of a series. The brief is never shown on the public marketing assets page or in public campaign facts; authorized callers of the complete campaign facts read receive it as `event.imageBrief` (`null` when a date has none), also while the Marketing assets bundle is off. Fair Events stores it in a new event date column (database version 3.58.0); existing dates start without a brief. If Fair Events Experimental is updated before Fair Events, the tab says Fair Events needs an update and the assets keep working.
