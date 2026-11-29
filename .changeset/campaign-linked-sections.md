---
'fair-events': minor
'fair-events-experimental': minor
---

Campaign facts now include the editorial copy of linked event article sections. When an editor links a Group block in an event article to a schedule item or team member, the base, public and complete campaign facts list that Group's plain text under `linkedSections`, with its source article and its target (`schedule-item:<id>` or `team-member:<id>`). The primary and secondary articles of an event are read, nested Groups included. Changes show on the next read, and links to removed schedule entries or members no longer on the event are left out. Only text from paragraphs, headings, lists, quotes and similar static blocks is exported, and no block or shortcode runs. Public campaign facts include only published, public articles without a password, schedule items only while the schedule is shown, and a team member only when the Group's new **Show this link in public campaign facts** toggle is on. The toggle is off for existing and new links and is cleared when the Group is linked to another target. Events without linked sections return an empty list.
