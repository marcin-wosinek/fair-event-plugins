---
'fair-events': minor
'fair-events-experimental': minor
---

Organizers can now give each WhatsApp feed's weekly summary an agenda link, shown next to the title in place of the feed page's link, and an event-line template using `{weekday}`, `{time}`, `{title}` and `{url}` (for example `* *{weekday}, {time}, {title}:* {url}`), in Event notifications. The shared summary page now lets whoever posts it edit the message before copying; the copy matches the edited text exactly, and reopening the page shows the saved wording again. Feeds without a link or template keep their current message. Fair Events now passes each event's weekday and start time to the summary, so the template needs both plugins updated.
