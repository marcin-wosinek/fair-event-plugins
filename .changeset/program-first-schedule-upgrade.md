---
'fair-events': minor
'fair-events-experimental': minor
---

Existing schedules move to the program-first model on upgrade. Every schedule entry stays under its event with the same title, times and order; a workshop that showed its name from Prices now keeps that name as its own title, so renaming the add-on in Prices no longer changes the schedule. A workshop that was marked Not bookable keeps new bookings closed: the restriction now belongs to its add-on, so removing the schedule entry no longer reopens bookings. Prices, capacities and existing bookings are unchanged. The retired room, description and per-item collaborator data is removed; team members, their event assignments, marked groups and schedule photos stay. If a workshop's title cannot be determined (its add-on is gone), the upgrade leaves it in place, logs it, and finishes once it has a title.
