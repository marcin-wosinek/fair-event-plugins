---
'fair-events': patch
---

Errors on the Events Calendar, in Quick Add and in the event box of the post editor now appear as standard WordPress notices that screen readers announce, and they stay until a retry succeeds. When creating, linking or unlinking an event fails in the post editor, the editor and your selection stay on screen so you can try again; a newly created event whose link failed is linked on retry instead of being created twice. When Quick Add creates an event but cannot link its page, the calendar now says so and offers to try linking that event again.
