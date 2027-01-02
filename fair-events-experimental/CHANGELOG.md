# fair-events-experimental

## 2.8.1

### Patch Changes

- b7c4ccc: Refunding a ticket or a session now only returns the money: the ticket keeps admitting its holder and keeps its place until you cancel it. Cancel ticket and Cancel session on the ticket's page end admission and release the place, also without Fair Audience. The purchase history shows what was refunded, what is still pending, and when a purchase is fully refunded. Tickets refunded earlier stay released.
- Updated dependencies [231bf22]
- Updated dependencies [ea97e26]
- Updated dependencies [22b4715]
- Updated dependencies [ec08f77]
- Updated dependencies [c848f4e]
- Updated dependencies [f6f1284]
- Updated dependencies [d74be83]
- Updated dependencies [70524cc]
- Updated dependencies [b7c4ccc]
- Updated dependencies [84a032a]
- Updated dependencies [e394499]
- Updated dependencies [4f4fd22]
- Updated dependencies [456a21d]
- Updated dependencies [08bda00]
- Updated dependencies [f26f5b2]
- Updated dependencies [5dce678]
    - fair-events@2.10.0

## 2.8.0

### Minor Changes

- ae97894: The Event Feeds list now uses the standard WordPress list table. Edit stays one click away on wide screens, and every action, including copying the iCal and JSON URLs and deleting, is in each feed's Actions menu. On phones and tablets the list keeps its columns instead of stacking them, with the Actions menu always in reach.
- a167af6: Record where and when Ready to publish marketing items were published. Organizers see which approved versions are not published yet, and keep a history with the text and files of each publication. A marketing task can carry an approved item for its assignee to download, copy and record as published; tasks with instructions only can be marked as done.
- 6297849: Receive complete, ordered image revisions from Event Content Studio in Production, for event dates and marketing occasions. Interrupted uploads can be retried without duplicates, and a revision appears only when all its frames have arrived.
- 4683be3: Give each team member an edit URL, so their editor can be bookmarked, refreshed, opened in a new tab and shared with another administrator.
- a228208: Team members can choose how and when they are reminded to share your events. Send a member their private link from Fair Events > Team members: without an account, they turn on email, WhatsApp or Telegram and pick the hour. Everything is off until they do. In Event notifications, plan a reminder for a member on a date; it goes out in their hour, on the channels they chose, also without WhatsApp. Existing weekly WhatsApp reminders continue unchanged until you replace one. Sites with little traffic need a server cron job for reminders to arrive on time.

### Patch Changes

- 2378510: The scheduled mailing body, the evidence of past settlement decisions, the marketing publication and revision history, and an event feed's subscription addresses now use the standard WordPress text area and collapsible panels.
- 17845e9: Open a feed's WhatsApp summary editor in Event notifications reliably. When the page loaded slowly, it could say that Fair Events Experimental was not active until it was reloaded.
- Updated dependencies [c1f3438]
- Updated dependencies [406b3d2]
- Updated dependencies [992f64d]
- Updated dependencies [cb1cdb4]
- Updated dependencies [0a39e90]
- Updated dependencies [a351aa2]
- Updated dependencies [1a71bfa]
- Updated dependencies [7bda7f4]
- Updated dependencies [6ad7b50]
- Updated dependencies [0260593]
    - fair-events@2.9.0
    - fair-events-shared@0.9.5

## 2.7.0

### Minor Changes

- cada9ac: Manage Event's Event Details tab is now called Overview. With event images on, the event's photos move from the retired Images tab to a new Event photos card on Overview, and each programme item's photos move to its card in Schedule. Both places use the same photo controls, and each collection saves with its own Save photos button; a saved focal region shows as a subtle outline on the preview and is set, moved, resized or cleared in a focal-region dialog. Old Images tab links open Overview.
- c2b0afd: Marketing occasions now use Production and Ready to publish, like event dates. Organizers keep a private image brief per occasion, make single images, ordered frames or videos with stills from the Media Library, and ask assigned team members for feedback on exact revisions; those members review signed in on the occasion's review page and see only the revisions they were asked about. The occasion's team page shows only what is ready to publish, with the same copy and download buttons as the event page, and the occasions list shows how much is in each phase. Existing occasion assets move to Ready to publish automatically, one occasion at a time once all its images are copied and checked; until then an occasion keeps its earlier editor. Privacy change: migrated images become ordinary Media Library files, so anyone with an image's direct link can open it, as for other marketing files.
- 60f00d0: Rename the Marketing Assets admin page to Marketing and turn it into an overview. Below the occasions, a new Events section lists event dates with saved marketing or production assets and how many each has, plus dates starting in the next 30 days that have nothing prepared yet. Each date links straight to its marketing work in Manage Event. Old Marketing Assets bookmarks now open the Marketing page.
- 1e614b4: Move team feedback and the public collaborator page onto the Marketing tab's deliverables. Feedback requests now name exact revisions, and one review page covers single images, ordered frames and videos with their stills. Feedback stays on the revision it was given on, so a new revision starts fresh. Personal links sent earlier, including links to the former production review page, keep working on the revisions their assets became. The public collaborator page lists each deliverable's Ready to publish version with its frames or video. A newer revision only reaches the page once an organizer updates the approved version. The Marketing overview now counts each date's deliverables in Production and Ready to publish. A published item can get a new revision or alternative straight from its Ready to publish card.

    **Assets in open review requests leave the public page.** A marketing asset that was in a review request with an active link when this release installs stays in Production, off the public collaborator page, until an organizer moves it to Ready to publish. Assets whose requests have closed by then are published as before.

- 25d80b7: New Marketing tasks setting in Fair Events → Settings → Experimental. It is off by default and needs Team members. Organizers can use Marketing → Marketing Tasks (Fair Events → Marketing Tasks while Marketing assets is off) to add dated tasks, such as sharing the weekly summary in WhatsApp groups or posting a WhatsApp Status or on Instagram. Each task has instructions and one team member linked to a WordPress account, and organizers can edit or reassign it later. Assignees sign in to the private My Marketing Tasks page (`?fair_marketing_tasks=mine`). It groups their own tasks under Past due, Today, Next 7 days and Later in the site's time zone, and opens each task with its instructions and links. Saving a task sends no messages and publishes nothing. Turning the setting off hides the screens and their APIs and keeps every task.
- cc9d8c2: Bring Production and Ready to publish together on the Marketing tab of Manage Event. Organizers create a single image, a text, or both; ordered frames such as a carousel; or a video with its stills, then add alternative designs and new revisions while earlier revisions keep their feedback. Moving a revision to Ready to publish records who approved it, with the text and usage days to publish; a newer revision is flagged until the organizer updates the approved version. The separate Production tab is gone: its videos and stills, their feedback and the review requests are on the Marketing tab, and old Production links open it. The image brief, team member and schedule links, and SVG sources work as before. Review pages and the public collaborator page still show the existing assets for now, so work created on the new tab reaches them in a later release.
- 1e39dc8: Lay the groundwork for one Production and Ready to publish workflow in Marketing. Event dates now store deliverables with alternative designs, numbered revisions and an approved version for publishing, with reviewers' comments and verdicts kept on the revision they were given on. Existing marketing assets, production videos and stills, and their feedback, are copied in once: assets in an open review request land in Production, and every other asset is ready to publish. The Marketing and Production tabs, the review pages, the public collaborator page and the Event Content Studio API work as before, and every change made through them is copied into the new workflow. The authenticated API adds routes to create, revise and approve deliverables, and the Marketing overview's API now counts each date's deliverables in Production and in Ready to publish.
- 3b0724b: Accept static SVG uploads in the Media Library while Marketing assets are on. Users who can upload media can add SVG files there and choose them as an asset's SVG source. Every SVG upload is checked before and after WordPress stores it, and files with scripts, animation, embedded web content or links to other files are refused without leaving an attachment or file behind. On multisite, SVG must also be an allowed upload file type. Turning Marketing assets off returns SVG uploads to the site's usual rules.
- ac6a797: Marketing occasions now give each requested reviewer a personal feedback link, as event marketing does. Assigned team members can open it signed out, without a WordPress account, to view and download the requested revisions, approve or reject them and leave comments; organizers see the feedback under that reviewer and can revoke a link or issue a new one, also for requests made before links existed. Removing a reviewer from the occasion ends their links for good; after they are assigned again, the organizer can issue a fresh link and their signed-in review resumes. Requests made earlier and the signed-in review page keep working.
- 010c4d7: Organizers can change the files of a marketing occasion's Ready to publish item with **Edit media** on its card: add, remove, replace or reorder them, starting from the approved files. Saving approves the selection as a new revision with the same text and dates, and the assigned team downloads the new files from the occasion page. Earlier revisions keep their files and feedback.
- 6760398: Existing schedules move to the program-first model on upgrade. Every schedule entry stays under its event with the same title, times and order; a workshop that showed its name from Prices now keeps that name as its own title, so renaming the add-on in Prices no longer changes the schedule. A workshop that was marked Not bookable keeps new bookings closed: the restriction now belongs to its add-on, so removing the schedule entry no longer reopens bookings. Prices, capacities and existing bookings are unchanged. The retired room, description and per-item collaborator data is removed; team members, their event assignments, marked groups and schedule photos stay. If a workshop's title cannot be determined (its add-on is gone), the upgrade leaves it in place, logs it, and finishes once it has a title.
- 1adcf74: Replace the "I love it" and "Please don't" reactions on marketing designs with Approve and Reject, and offer the same verdicts on the Production review page for each still and each video revision, signed in or through a personal link. Reviewers can change or clear their verdict. Organizers see each reviewer's verdict by name with counts of approvals and rejections per version or revision. Existing reactions show as Approve and Reject, and existing review links keep working. A verdict is only an opinion: it doesn't change or publish anything.
- 8e6ca42: Organizers can now give each WhatsApp feed's weekly summary an agenda link, shown next to the title in place of the feed page's link, and an event-line template using `{weekday}`, `{time}`, `{title}` and `{url}` (for example `* *{weekday}, {time}, {title}:* {url}`), in Event notifications. The shared summary page now lets whoever posts it edit the message before copying; the copy matches the edited text exactly, and reopening the page shows the saved wording again. Feeds without a link or template keep their current message. Fair Events now passes each event's weekday and start time to the summary, so the template needs both plugins updated.
- e7f0a6a: A new public page at `/fair-events-whatsapp-chat/` sends one message to one WhatsApp number by hand. Enter the phone number with its country code and the message, then **Continue** copies the message and opens that number's WhatsApp chat, where you paste it and send it yourself. Optional `phone` and `message` link parameters prefill the form without copying or opening anything. Invalid input is explained next to its field, and when the browser can't copy, the message is selected for a manual copy with an **Open WhatsApp** link. The page stores, logs and sends nothing, and the WhatsApp link carries only the number; prefilled values do appear in the link itself.

### Patch Changes

- 8781eda: Show the event's organizer and team members in their own "Organizer and team" card below Details on the Manage Event screen, so Categories and Venue stay near the top of Details. The card appears only while at least one of the two sections is available. Sections other plugins add through `fairEvents.manageEvent.detailsSections` can opt into the card with `placement: 'organizer-and-team'`; sections without it stay above Categories.
- 2ac8652: Keep the unsaved-changes warning on the Manage Event Schedule tab while it reloads after a tab switch. Leaving the page during that moment no longer discards the unsaved schedule without asking.
- Updated dependencies [235e5d3]
- Updated dependencies [4fa9091]
- Updated dependencies [a658316]
- Updated dependencies [715cee2]
- Updated dependencies [cada9ac]
- Updated dependencies [bc7ff9d]
- Updated dependencies [cc9d8c2]
- Updated dependencies [b6652f1]
- Updated dependencies [cadf34e]
- Updated dependencies [8781eda]
- Updated dependencies [09c8f84]
- Updated dependencies [6977ca0]
- Updated dependencies [6760398]
- Updated dependencies [0290d5e]
- Updated dependencies [f59f00b]
- Updated dependencies [5308706]
- Updated dependencies [0f7ccc1]
- Updated dependencies [bc3ae3a]
- Updated dependencies [03b0f67]
- Updated dependencies [8e6ca42]
    - fair-events@2.8.0
    - fair-events-shared@0.9.4

## 2.6.0

### Minor Changes

- 38b4c93: Event production assets: a new **Production** tab in Manage Event keeps the final video and the stills used in production. Upload one final video, and add stills as a rendered PNG, an SVG source, or both; or reuse an exact marketing version of the same date without uploading its files again (both workflows then share those files, which stay fixed). Team members who are signed in and linked to the event's team open a private review page to play or download the video, view and download PNGs, download SVG sources and leave written feedback on each asset; organizers read each comment beside its asset. Production feedback stays separate from marketing feedback. Unsupported files and uploads over the site limit are refused with a message that names the limit, and saved assets and comments are left alone. Files use standard Media Library URLs, so anyone holding a copied file URL can still fetch the file. Requires both the Marketing assets and Team members bundles.
- b8645c9: Instagram weekly posts: set a custom image heading and caption text for each Instagram feed configuration, and choose whether the caption repeats the event list shown in the image. Custom content needs the updated Fair Events Experimental; existing configurations keep their current output.
- ec4d8c9: Instagram notifications can publish the weekly schedule as a Story. Choose Feed post or Story per notification, preview the 1080 × 1920 Story image before enabling it, and see in the history when a week was skipped because the full schedule did not fit in one Story frame. Existing notifications keep publishing feed posts.
- 8654ac4: Marketing assets: add several PNG or JPEG versions at once with **Add image versions**. Enter the use case once, pick the images in one Media Library visit and optionally attach an SVG source to each; every image is saved as its own, individually editable asset. A version that fails keeps its image, source and reason for a retry, and retrying never saves the same version twice. The organizer list can be filtered by use case.
- d35fa71: Marketing assets can carry an optional SVG source next to their PNG or JPEG image, for the event team to download and edit. Organizers upload, download, replace or remove it in the asset editor; uploads are checked for scripts, animation and links to other files before they are stored (embedded TrueType fonts are allowed), and the source is never shown on the public marketing page.
- 61b8391: Marketing assets can carry optional From and To dates that tell the event team when to use them. Organizers set, change or clear each day in the asset editor; the Marketing tab and the public marketing page show them on each card. The dates are guidance only: assets stay visible and usable before, during and after them.
- a5791fe: Marketing assets: ask the event team for design feedback. In the Marketing tab, **Request feedback** picks exact image versions and team members and creates a personal review link for each person, shown once to copy. Reviewers open it without an account, download the PNG or JPEG and its SVG source, answer "I love it" or "Please don't", and write comments; organizers see each answer beside that version with the reviewer's name. Links can be replaced or revoked, and stop working when the person leaves the team. Team members whose WordPress account is linked on their profile (new **WordPress account** field in Team Members) can also review every asset of their events while signed in. Requires both the Marketing assets and Team members bundles.
- c973052: Marketing Assets menu: organizers can keep promotional text and images for occasions that are not events, such as a summer promotion or a website launch. Create named occasions, assign team members, and edit, copy or download each asset. Assigned team members with a linked WordPress account can open a private read-only page for the occasion, copy its text and download its images. Event assets in Manage Event are unchanged.
- 59756c9: Production: an event can hold several named videos, such as an Instagram Story and a WhatsApp clip. Each video has its own numbered revisions: upload a new cut from its card and the earlier revisions and their feedback stay available. The review page shows each video's current revision with playback and download, earlier revisions in a history, and feedback is saved on the exact revision it was written for. An existing final video becomes revision 1 of its video with its feedback.
- b3d15a3: Production review links: in the Production tab, organizers can select the final video and stills and send a personal review link to each current event teammate, the same way as Design feedback in Marketing. Teammates open the link without a WordPress account, play and download only the selected assets and leave written feedback, which organizers read beside each asset attributed to them. Links can be replaced or revoked; the signed-in team review page and existing comments are unchanged. Links only work in the workflow they were issued for.
- 818888d: Schedule: entries must fit the event's opening and closing times, with date and time controls limited to that window and clear messages when an entry is outside it. A new Length control sets an entry's end from its start and shows the current length, including custom ones.
- 861bc42: The Schedule tab now defines the event program on its own: every item, including a workshop linked to Prices, has just a title, a start and an end. It is available without ticketing or ticket options, and its on/off switch moved from Prices into Schedule. Room, description, collaborators and per-item booking controls are gone from the editor; existing bookings and booking eligibility are kept. Removing an add-on in Prices no longer requires removing it from the schedule first: its program item stays, detached, under its title.
- aa369b0: Manage WhatsApp feeds in Event notifications: each event feed opens its own view with its copy-and-paste weekly summary (open or copy the link, or why it is unavailable) and its sharing reminder and history. Event Feeds no longer shows the summary links, and the former WhatsApp sharing reminders page now opens Event notifications.
- 17fd370: List each event feed's WhatsApp reminder in the Event notifications table with the other channels, so it is searched, filtered by event feed and paged with them. Each row shows the collaborator, the reminder's state, its next send and its latest run, opens the feed with Edit (or Open while reminders are disabled) and its reminder history from the row menu.
- 1efa4b3: Organizers can now give each WhatsApp feed's weekly summary its own title and optional text above and below the list of events, in Event notifications. The shared summary page and the copied message use the saved wording; feeds without it keep their current message and links, and the weekly reminder to the collaborator is unchanged.

### Patch Changes

- Updated dependencies [1b106df]
- Updated dependencies [ca16905]
- Updated dependencies [dc6c67f]
- Updated dependencies [240e3cf]
- Updated dependencies [b8645c9]
- Updated dependencies [ec4d8c9]
- Updated dependencies [fe4387f]
- Updated dependencies [d107e78]
- Updated dependencies [818888d]
- Updated dependencies [861bc42]
- Updated dependencies [0ae7f81]
- Updated dependencies [36a7c7b]
- Updated dependencies [3f5e43d]
- Updated dependencies [834b9b2]
- Updated dependencies [3c7ad79]
- Updated dependencies [aa369b0]
- Updated dependencies [17fd370]
    - fair-events@2.7.0

## 2.5.0

### Minor Changes

- 16c49ed: Campaign facts now include the editorial copy of linked event article sections. When an editor links a Group block in an event article to a schedule item or team member, the base, public and complete campaign facts list that Group's plain text under `linkedSections`, with its source article and its target (`schedule-item:<id>` or `team-member:<id>`). The primary and secondary articles of an event are read, nested Groups included. Changes show on the next read, and links to removed schedule entries or members no longer on the event are left out. Only text from paragraphs, headings, lists, quotes and similar static blocks is exported, and no block or shortcode runs. Public campaign facts include only published, public articles without a password, schedule items only while the schedule is shown, and a team member only when the Group's new **Show this link in public campaign facts** toggle is on. The toggle is off for existing and new links and is cleared when the Group is linked to another target. Events without linked sections return an empty list.
- 9264e2d: Organizers can write a private image brief for each event date: instructions for its campaign images, such as wording every poster must include. With Fair Events Experimental's Marketing assets bundle on, the Marketing tab of Manage Event has an Image brief field above the assets, saved with its own button; saving an empty brief clears it. Unsaved text is kept when switching tabs and is covered by the leave-page warning. Each date has its own brief, including the dates of a series. The brief is never shown on the public marketing assets page or in public campaign facts; authorized callers of the complete campaign facts read receive it as `event.imageBrief` (`null` when a date has none), also while the Marketing assets bundle is off. Fair Events stores it in a new event date column (database version 3.58.0); existing dates start without a brief. If Fair Events Experimental is updated before Fair Events, the tab says Fair Events needs an update and the assets keep working.
- 6a240a0: With Marketing assets on, editors can link a Group block in an event article to one of the event's schedule items or team members from the new **Event link** panel in the Group settings, and change or remove the link. The editor shows each linked Group's target; links whose target left the event are marked unavailable and can be cleared or replaced. Each schedule item or team member can be linked from one Group per article, so a duplicated or pasted Group starts unlinked. The public page is unchanged.
- 05a56e5: Marketing assets can save their text as plain text or HTML. HTML text is sanitized when saved and when shown, appears formatted on the public marketing assets page, and Copy text puts both rich HTML and readable plain text on the clipboard. When copying fails, the page selects the text where it can and explains how to copy it by hand.
- e70e355: Keep the selected team member and use case in the public marketing assets page's address, so a filtered page can be shared or reloaded with the same filters. Filters that no longer apply are dropped when the link is opened.

### Patch Changes

- 0a60bd6: Show month and weekday names on the admin events calendar and the event feed calendar in the user's WordPress admin language instead of the browser's language.
- aa7c2ee: Pages load with fewer database queries. Notification and alert features no longer look up their settings on every request when they have nothing to do, whether or not they were ever configured: weekly Telegram, bulk and individual emails, Instagram posts, sales summaries, ticket sale alerts, the paused-site email, team members, and the Meta Conversions API and WhatsApp connectors. Configured features work as before. Saving settings still schedules the next send right away. An hourly check, which also runs on activation, re-queues a send whose scheduled event went missing and resumes unfinished Instagram posts. Ticket sale alert settings saved in the format used before per-organizer switches are rewritten once during the database upgrade (version 3.59.0). Uninstalling either plugin removes only the small defaults this release adds.
- 5903770: Show the Copy text, Download image and Open image buttons at the top of each card on the public marketing assets page, above the image and text, with copy feedback right below them, so visitors no longer scroll past a tall preview to reach them.
- ccf96e2: Feature settings screens now build their list of features through one shared implementation. Labels, descriptions, defaults, and locked features forced by `wp-config.php` or always on are unchanged.
- 6fb60c0: Declare compatibility with WordPress 7.2 in the "Tested up to" headers.
- c2d0c60: Make Ticketing always available in Fair Events. The Ticketing card is gone from Fair Events → Settings → General, and Prices, List, and Messages on Manage Event follow only each event's own eligibility. Upgrading a site that turned Ticketing off brings it back: a stored `fair_events_features.ticketing = false`, `define( 'FAIR_EVENTS_FEATURE_TICKETING', false )` in wp-config.php, and a `fair_events_feature_enabled` filter returning false no longer disable it. Existing ticket types, prices, sale periods, and booking confirmation messages are kept unchanged, and each event keeps its own sale periods. Fair Events Experimental's Ticketing extensions setting still controls only group pricing and permission rules.
- Updated dependencies [0a60bd6]
- Updated dependencies [73adedc]
- Updated dependencies [0d7a991]
- Updated dependencies [16c49ed]
- Updated dependencies [9d7bbe1]
- Updated dependencies [9264e2d]
- Updated dependencies [d56ddd0]
- Updated dependencies [aa7c2ee]
- Updated dependencies [1fdc484]
- Updated dependencies [c4e72f2]
- Updated dependencies [55d6d66]
- Updated dependencies [7f4c5e7]
- Updated dependencies [ccf96e2]
- Updated dependencies [65475cd]
- Updated dependencies [188e5d9]
- Updated dependencies [6fb60c0]
- Updated dependencies [868f0e0]
- Updated dependencies [c2d0c60]
- Updated dependencies [c4d432c]
    - fair-events@2.6.0
    - fair-events-shared@0.9.3

## 2.4.0

### Minor Changes

- fe8bc07: Provide contributors, promotional team profiles and ordered event images, with their focal regions, to Fair Events' complete campaign facts read. When the team directory or event images bundle is off, the read reports that feature as turned off instead of returning empty lists.
- 709f4d6: Add event images: with the new opt-in Event images feature, the Manage Event Images tab links ordered Media Library images to an event and to each of its saved programme items, each with an optional circle marking what must stay visible when the image is cropped. A series keeps its images on the series. An authenticated API returns the images, their oriented sizes and circles for tools such as Event Content Studio (see docs/event-images.md).
- f032c2d: Share marketing assets publicly: with Marketing assets on, every event date gets a page that collaborators can open without an account, at `/?fair_marketing_assets={id}`, plus a list of every date's page at `/?fair_marketing_assets=all`. The pages work for draft, private and published events. There, collaborators filter by team member or use case, copy texts exactly as written, and download PNG/JPEG images. Unpublished events are named by ID only. Team members' names (name and surname only) appear only after an administrator confirms it when linking them. Links saved before this release stay private until confirmed, and the authenticated API needs `publish_member_names` to add a member. Manage Event → Marketing links to the public page and says that asset content is public.
- 1809870: Add marketing assets: with the new opt-in Marketing assets feature, a Marketing tab on Manage Event keeps text and PNG/JPEG images for promoting each event date. Each asset has a use case such as "Instagram post", plain text kept exactly as typed, an optional Media Library image, links to members of the event's team and an optional schedule item. Every date, including each date of a series, has its own assets. An authenticated API (`/fair-events/v1/event-dates/{id}/marketing-assets`) lets tools such as Event Content Studio manage them (see docs/marketing-assets.md). Images are ordinary Media Library files: anyone with an image's link can open it, and removing an image, deleting an asset or turning the feature off keeps the file and its link. Nothing is published yet.
- 1c65fa3: Team members now take roles and an order. In Manage Event → Event Details, organizers add a person with a role such as `teacher` or `organizer`, may give the same person several roles, and reorder the list with Move up and Move down; repeating a person's role is refused. Saved schedule items get their own ordered contributors in the Schedule tab. A series keeps both on the series: its dates show them read-only and link to where they are managed. Existing team members keep their place without a role, and profiles referenced by an event or a programme item cannot be deleted. Copies take the contributors along, removed schedule items lose theirs, and Fair Events now passes companion plugins the copied schedule items and reports removed ones.
- edd21f3: Add an experimental team member directory (Fair Events → Team members, off by default in Settings → Experimental). Administrators keep sitewide profiles with name, surname, contact details and grammatical gender, and add people to an event's team in Manage Event → Event Details; a series shares one team across all its dates, and event copies start with their source's team. Contact details stay private to administrators. Fair Events gains a `fair_events_event_copy_extensions` filter so companion plugins can copy their own data with an event.
- 5c00870: Team member profiles (Fair Events → Team members) gain an optional website, a plain-text bio that keeps its line breaks, and a portrait chosen from the Media Library with preview, replace and remove actions. Removing a portrait keeps the image in the Media Library. Instagram handles are now checked when they are added or changed; existing handles stay editable. A new reader returns only the public promotional part of profiles (display name, Instagram handle, website, bio and portrait) for Event Content Studio campaign facts. Contact details and grammatical gender stay private. Existing profiles and event teams are kept when the site upgrades.
- dc77f5f: Add per-feed WhatsApp sharing reminders. With the WhatsApp feature of Fair Events Experimental on, Event notifications links to WhatsApp sharing reminders, where an administrator designates one collaborator per event feed (a team member or a name and number), confirms their consent, chooses the approved template whose button opens the feed's weekly summary, and sets the weekly day and time. Each scheduled week is sent at most once, even after a timeout or a replay; skipped and failed runs say why, and the history shows WhatsApp's acceptance and delivery updates. A renamed feed or a changed number pauses its reminder until it is confirmed again.

### Patch Changes

- a5e3137: Close an admin list's "More actions" menu when Escape is pressed right after opening it, before focus has moved into the menu; focus stays on the menu button.
- 2baa2cc: Resolve the Telegram, Meta Conversions API and WhatsApp credentials through one shared helper. The environment variable → PHP constant → saved setting order, existing saved credentials and the administrator status fields are unchanged.
- e7a3788: Telegram ticket sale alerts are now set up with each organizer: on Fair Events → Organizers when organizer management is on, otherwise under Settings → Organizer for the sitewide organizer. "Send test message", below the chat or channel field, posts a labelled sample to the chat or channel in the field, even before it is saved and while alerts are off, and shows the result next to the field. Settings, schedules and sales are not changed. The sitewide "Send ticket sale alerts to Telegram" switch is removed: each organizer's "Send this organizer's sales" switch now turns both its immediate messages and its digests on or off. Sites upgrading with the sitewide switch off have every organizer switched off, keeping its chat and schedule. Sites with the switch on keep each organizer's switch. Fair Events → Event notifications still lists recent ticket sale alerts and links to where organizers are set up.
- Updated dependencies [b6a030b]
- Updated dependencies [d6aad6d]
- Updated dependencies [fe8bc07]
- Updated dependencies [bb050bd]
- Updated dependencies [4d265f7]
- Updated dependencies [cd1e804]
- Updated dependencies [a5e3137]
- Updated dependencies [1809870]
- Updated dependencies [2baa2cc]
- Updated dependencies [e512978]
- Updated dependencies [1c65fa3]
- Updated dependencies [edd21f3]
- Updated dependencies [e7a3788]
- Updated dependencies [0e2be90]
- Updated dependencies [957972b]
- Updated dependencies [dc77f5f]
    - fair-events@2.5.0
    - fair-events-shared@0.9.2

## 2.3.0

### Minor Changes

- c717873: Administrators can choose an organizer for each event. With Fair Events Experimental's Organizers bundle on, Manage Event's Event Details shows an Organizer field above Categories, offering the sitewide organizer or any additional organizer and saved with its own button, and the calendar's Quick Add Event popup lets you pick the organizer while creating an event or series. A series has one organizer, chosen on the series, which all its dates use. Copying an event keeps its organizer. The event's public structured data names the chosen organizer with its own identity, never its private notification addresses. Existing events keep the sitewide organizer with no change needed. Turning the bundle off, or deactivating Fair Events Experimental, brings back the sitewide organizer everywhere and keeps every choice for when it is turned on again. Fair Events stores the choice in a new event date column (database version 3.57.0) and gives other plugins filters for the event's structured-data organizer, extra Event Details sections, extra Quick Add Event fields and the data of a newly created event.
- 94b6605: Instagram: when Meta shares more than one Instagram account, Fair Events → Instagram now lists them by @username so an administrator can choose the one this site publishes to, instead of asking to connect again. A single account still connects right away, also when Meta lists it on several pages, and Fair Platform reads every page of shared accounts.
- 8458f83: Manage the Instagram connection in Fair Events → Instagram. Connecting, the account details, testing and disconnecting move there from Fair Audience → Settings → Instagram, which now links to the new page. An existing connection keeps working without re-entering it, and manual posts in Fair Audience → Instagram Posts keep publishing with the same account. Turn the page on with the new Instagram setting in Fair Events → Settings → Experimental. It is off by default, including on sites that are already connected, where Fair Audience keeps managing the connection until it is turned on.
- 7f63257: Event notifications can now publish the week's events to Instagram. Add an Instagram notification, choose the event feed, heading page and schedule, and preview the image and caption without publishing. Once turned on, each week is posted once as one image with the list in its caption. Weeks without events are skipped, and failures (no connection, too many events to fit, Instagram errors) appear in the notification's history. Requires the Instagram feature of Fair Events Experimental.
- 0e4c35d: Instagram connects through Meta's Unified Login. Fair Events → Instagram signs in with Facebook, and the administrator shares exactly one Instagram professional account. Only a single-use code returns to the site, and the site's server exchanges it for the access token, so the token never appears in a URL or the browser. The token does not expire and is no longer renewed. Publishing, the connection test and Fair Audience → Instagram Posts use graph.facebook.com. Every existing Instagram connection must be reconnected: until then it stays stored but is not used, and posts and their records are kept. Manual token entry and the account ID field are gone, and Fair Audience → Settings → Instagram now shows the connection's status and points to Fair Events → Instagram to connect. Fair Platform needs the `META_APP_ID`, `META_APP_SECRET` and `META_INSTAGRAM_CONFIG_ID` constants, refuses older clients with an update message, and answers the retired token renewal with 410. Cancelling at Meta is now reported as cancelled.
- d70aa47: Instagram and WhatsApp now stay off until an administrator turns them on in Fair Events → Settings → Experimental. A connection already stored in Fair Audience no longer turns Instagram on by itself; Fair Audience keeps managing it until then. WhatsApp gets its own default-off toggle: while it is off, Fair Events → WhatsApp, its Connectors entry, its REST routes, its webhook and its daily cleanup are not registered, and the saved IDs, credentials and delivery history are kept. Choices already saved stay as they are. Fair Events → Instagram now says why it cannot manage the connection. It recommends updating Fair Audience only when the installed Fair Audience lacks the handoff, and gives separate steps when an update has not taken effect yet or the site's response was incomplete.
- f241912: Administrators can manage several organizers. With Fair Events Experimental active and its new "Organizers" bundle turned on in the Experimental settings tab, an Organizers page appears in the Fair Events menu just above Settings and replaces the Organizer settings tab; links to the old tab open the new page. The sitewide organizer stays the default, and additional organizers can be added and edited, each with its own name, identity details and private notification email addresses. Additional organizers start blank and copy nothing from the default. The bundle is off by default, so activating the plugin changes nothing on its own; a saved choice is kept. Turning it off brings back the single Organizer tab and keeps every organizer for when it is turned on again. Fair Events on its own still shows one sitewide organizer, with its form unchanged.
- 8d2a00e: Add opt-in sales summary emails. Each organizer can get a daily or weekly email with the tickets sold and paid revenue for its own events, plus totals to date. A separate central summary groups every organizer. All summaries are off by default and need a fallback address before they can be turned on.
- 234698a: Fair Events → WhatsApp: each administrator can save their own default test number, which fills in the recipient each time they open the page. A test can still go to another number without changing the default, and every send still needs the consent confirmation.

### Patch Changes

- df2af87: Fair Events → Instagram: a successful connection test no longer shows “The site did not say who manages the Instagram connection” or hides the connection controls. The confirmed account details appear right away, and repeated tests keep working.
- 07764b4: Organizers can now be an individual person, a company or an NGO, alongside an organization or a sports club. The Organization type field is now called Organizer type, and the choice applies to the sitewide organizer and to additional organizers alike. Saved organizers keep their type, and new ones still start as an organization. A person's structured data uses the Schema.org Person type, with the logo published as the person's image.
- 0a38f40: Event names show readable text wherever they appear, instead of HTML codes such as `&nbsp;`, `&amp;` or `&#8220;`. This covers transaction descriptions on the Payments Connector Transactions list and detail screens, including existing transactions, which are not rewritten. It also covers event names in the admin lists, calendars, selectors and dialogs of every Fair plugin, Fair Audience email subjects, the payment description shown at Mollie checkout, structured event data (JSON-LD), the experimental iCal source export and timeline, and the weekly summary page and email. Event names that look like HTML are shown as text and are never interpreted as markup.
- 360cffd: Guide direct WhatsApp Cloud API setup in an existing Meta app and distinguish account validation, callback receipt, and confirmed message delivery.
- Updated dependencies [e21c59d]
- Updated dependencies [a985a6d]
- Updated dependencies [c717873]
- Updated dependencies [270c36c]
- Updated dependencies [7f63257]
- Updated dependencies [f241912]
- Updated dependencies [aea3e6d]
- Updated dependencies [8d2a00e]
- Updated dependencies [07764b4]
- Updated dependencies [0a38f40]
- Updated dependencies [d97b732]
    - fair-events@2.4.0
    - fair-events-shared@0.9.1

## 2.2.1

### Patch Changes

- ec28559: Event Notifications, Event Feeds, Financial Entries and Payment Transactions now share one list layout: the page title with its add and import actions beside it, then a toolbar with search and the frequent filters, More filters for the less-used ones, Clear filters while a filter is active, and the result count ("51–100 of 236 transactions"). A summary lists the filters behind the shown rows, including those inside a collapsed More filters, and pagination sits below the table on the right. Selected transactions show their count next to Export Selected. Empty lists offer their first step (add or import), and lists with no matches offer to clear the filters. Each page keeps its existing search, filters, sorting, pagination and actions.
- f116f6e: The Event Feeds list is more compact. Each feed's name and slug now share one column, the status reads "Enabled" or "Disabled" with a marker instead of a colored badge, and Edit is the only button shown on each row. Copy iCal feed URL, Copy JSON API URL and Delete are in each row's "⋮" menu. Copying confirms which feed's URL was copied, and if the browser blocks the clipboard the message shows the URL to copy by hand. On tablets and phones each feed is shown as a labeled block instead of a wide table.
- f483b31: Confirmation dialogs in Audience Experimental, Events Experimental, Payments Connector Experimental, Finance, and Platform now come from one shared implementation. Their wording, pending state, inline errors, retry, keyboard focus, and wrapping titles work exactly as before.
- 1308cee: Feature flags now resolve through the shared Fair Event Plugins library, with no change to existing settings, defaults, wp-config constants or filters. Fair Finance and Fair Events Experimental now bundle the shared library, so Fair Finance shows the shared settings screen even when it is the only active Fair plugin.
- c49a950: Fair plugins now always use the newest copy of the Fair Event Plugins shared library that any active Fair plugin bundles, whatever order the plugins load in. Before, one outdated Fair plugin could quietly break features of the others. An example is Meetup "From URL" imports in Fair Events that filled in no date or time.

    Administrators who can update plugins now see a warning on the Plugins screen and on Fair plugin screens. It names every active Fair plugin that bundles an outdated copy, and it clears once those plugins are updated or deactivated. Fair Timetable 0.8.0 and earlier load their copy early on admin screens, before the newest copy can be chosen. While such a release is active, the updated Fair plugins pause on admin screens instead of running with mismatched code, and an error notice names the plugin to update.

- Updated dependencies [ec28559]
- Updated dependencies [d90a6fc]
- Updated dependencies [c9da514]
- Updated dependencies [7c4f113]
- Updated dependencies [1511cd5]
- Updated dependencies [d706962]
- Updated dependencies [5ad8804]
- Updated dependencies [f533f2c]
- Updated dependencies [0e02653]
- Updated dependencies [78d1628]
- Updated dependencies [b6db44c]
- Updated dependencies [d49f370]
- Updated dependencies [ec04667]
- Updated dependencies [0db2028]
- Updated dependencies [c9412c0]
- Updated dependencies [d110f05]
- Updated dependencies [c1a2422]
- Updated dependencies [aba2834]
- Updated dependencies [5af7bd1]
- Updated dependencies [8a1a5ed]
- Updated dependencies [f483b31]
- Updated dependencies [c49a950]
- Updated dependencies [8d78e04]
- Updated dependencies [5799795]
- Updated dependencies [e487450]
- Updated dependencies [3a06a5b]
- Updated dependencies [7429393]
    - fair-events@2.3.0
    - fair-events-shared@0.9.0

## 2.2.0

### Minor Changes

- 9f2c0a1: Simplify the event feed detail page. A compact header shows the feed's status, how many configured sources it collects from, one Edit event feed button and an Open public page link. The weekly summary has its own section with an Open weekly summary action, which explains how to enable it when no public page is linked, while the slug and the iCal and JSON addresses move into a collapsed Subscription and integrations section, so the calendar appears sooner on every screen size.
- 6c845d1: The WhatsApp delivery-updates setup now links straight to the right Meta App Dashboard pages: App settings → Basic for the App Secret, and the WhatsApp use case's webhook configuration. The links are worked out from the saved access token and WhatsApp Business Account ID. The written steps also name the newer Use cases → Customize → Configuration path, and still work on their own when no link can be resolved.

### Patch Changes

- b9b2d66: Background tasks now start reliably and stop cleanly. Fair Audience's five-minute expired-signup cleanup could fail to start, because it was scheduled before its interval existed. Each plugin now restores any missing recurring task on the next page load, retries one that could not be scheduled instead of reporting it as scheduled, removes all of its own tasks when it is deactivated (including each Payments digest frequency), and stops a feature's tasks while that feature is turned off. Settings, history, queued messages and digests are kept, and missed weekly notifications are still never sent late.
- Updated dependencies [3fb6f61]
- Updated dependencies [b9b2d66]
- Updated dependencies [97776e1]
- Updated dependencies [452f3d8]
- Updated dependencies [e057b74]
- Updated dependencies [ca82e97]
- Updated dependencies [ed09e90]
- Updated dependencies [e443adf]
- Updated dependencies [4e35f74]
- Updated dependencies [7a8655f]
- Updated dependencies [7930425]
- Updated dependencies [5502f19]
- Updated dependencies [a445149]
- Updated dependencies [2a750be]
- Updated dependencies [678ee59]
- Updated dependencies [15808ca]
- Updated dependencies [f08bbf4]
- Updated dependencies [b0de98b]
- Updated dependencies [d354f24]
- Updated dependencies [6789f07]
- Updated dependencies [92e4497]
- Updated dependencies [8d19b88]
- Updated dependencies [f18db4b]
- Updated dependencies [c59f45d]
- Updated dependencies [325e9d2]
- Updated dependencies [dee0685]
- Updated dependencies [88e5777]
- Updated dependencies [dcb5c4b]
    - fair-events@2.2.0
    - fair-events-shared@0.8.0

## 2.1.0

### Minor Changes

- 4996563: Add shareable WhatsApp weekly-summary links for operators: a public page per event feed, at `/fair-events-weekly-summary/<feed-slug>/`, that lists the week's public events and copies a WhatsApp message with the same summary text as the weekly notification and an Events Week calendar showing that feed. The Event Feeds list opens each feed's WhatsApp summary, and each feed's view shows its link with a copy button.
- d9ca815: See whether WhatsApp test sends were delivered.

    - Fair Events → WhatsApp has a **Delivery updates** section with the webhook's callback URL and setup steps. Save Meta's App Secret and a verify token there (or set `FAIR_EVENTS_EXPERIMENTAL_WHATSAPP_APP_SECRET` / `FAIR_EVENTS_EXPERIMENTAL_WHATSAPP_VERIFY_TOKEN`); neither is ever shown again. The page says separately when Meta verified the callback URL and when the last authenticated update arrived.
    - Only callbacks signed with the App Secret and addressed to the saved WhatsApp Business Account and Phone Number ID are used.
    - **Recent messages** lists the last 30 days of test sends with their outcome: accepted, sent, delivered, read, not delivered (with a translated reason and WhatsApp's error code), not accepted, or unknown. Statuses refresh on their own while a message is waiting, and the list survives a page reload. Only the last three digits of each recipient number are kept.
    - Repeated, late or simultaneous updates never move a message backwards; a confirmed delivery outranks an earlier failure, which stays visible.
    - Incoming messages are handed to a developer hook for the upcoming opt-out feature. Nothing replies to them and they are not stored.

- 7bd6883: Connect WhatsApp manually and send a test template.

    - Settings → Connectors has a WhatsApp connector for the Cloud API access token, separate from the Meta Conversions API token. An environment variable or PHP constant named `FAIR_EVENTS_EXPERIMENTAL_WHATSAPP_ACCESS_TOKEN` overrides the saved token.
    - The new Fair Events → WhatsApp page saves the WhatsApp Business Account ID and the Phone Number ID, and explains that neither is the telephone number. **Validate connection** checks them with Meta and shows the sender's name, number and quality rating; changing the IDs or the token clears that result.
    - **Send test template** sends an approved template without parameters to a number you enter, once, after you confirm the recipient agreed to receive it. It reports whether WhatsApp accepted the message, which is not proof of delivery; a send that times out is reported as uncertain and is not retried.
    - Errors explain what to fix (an expired token, a missing permission, IDs from different accounts, a recipient a test sender can't reach) and show Meta's error code and trace ID. The token and recipient numbers are never shown or stored.
    - WhatsApp messages are not sent automatically yet.

### Patch Changes

- b67ae0b: Deleting an event feed now asks in a dialog instead of the browser's own prompt. It names the feed, says that its iCal and JSON feed URLs stop working, and that the events and categories it includes are not changed. If the deletion fails, the error stays in the dialog so you can try again.
- f3ab738: The plugin ZIPs no longer include development test suites, PHPUnit configuration, or test-result caches. Runtime files, built assets, translations, and documentation are unchanged.
- 6d595da: Queued checkout and purchase events reach Meta more reliably.

    - A new checkout or purchase is sent right away instead of waiting behind a retry scheduled for later.
    - When background delivery cannot be scheduled, the Meta page shows a warning with the time of the last failure. Later site visits try again, and queued events are sent once scheduling works. Payments are not affected.
    - Events whose delivery was interrupted, for example by a server timeout, are sent again after five minutes under the same Meta event ID. An interrupted attempt counts toward the existing limit of six attempts.
    - Each background run sends at most 20 events and stops early enough to finish within about 20 seconds. Remaining events are scheduled for the next run.

- Updated dependencies [3024913]
- Updated dependencies [1100da4]
- Updated dependencies [0b50dc2]
- Updated dependencies [7edbf3b]
- Updated dependencies [bdcd492]
- Updated dependencies [5bc7dde]
- Updated dependencies [6db7432]
- Updated dependencies [b926237]
- Updated dependencies [4996563]
- Updated dependencies [92e5070]
- Updated dependencies [59320ad]
- Updated dependencies [da6f9bc]
- Updated dependencies [f4d1353]
    - fair-events@2.1.0
    - fair-events-shared@0.7.1

## 2.0.0

### Major Changes

- 76ab284: Keep Copy Event as the single copying workflow, explain recurring-series copying, and retire the experimental duplicate and merge tools and their REST operations. Existing event and activity data are preserved.

    Remove the undated event row created by WordPress when a copy fails immediately after draft-post insertion.

### Minor Changes

- 6f86be8: Optional Meta conversions now also report clicks on event-page buttons as two
  custom events: `FairEventCalendarClick` when a visitor activates "Add to
  calendar", and `FairEventTicketClick` when they activate a button or link
  marked with the `fair-events-ticket-button` CSS class, whether it jumps to a
  ticket section or leads to another purchase page. Events carry the event and
  the occurrence shown, need marketing consent and a Meta browser identifier,
  never include the link's destination or text, and never delay or block the
  button. Checkout and purchase reporting is unchanged.
- 6ba2931: Add a Meta `FairEventCalendarClick` test to the Experimental settings, built like a real calendar click and sent to Test Events. Test results now show Meta's received-event count, messages, HTTP status and trace ID. Test sends and routine deliveries count as received only when Meta confirms receiving the event; an unconfirmed answer is retried.
- eb04b25: Meta calendar and ticket button clicks are now sent to Meta immediately, while WordPress handles the browser's tracking request, instead of waiting for WP-Cron. Each click gets one attempt with a three-second limit and no retry, so a slow or failing Meta answer loses that measurement; buttons never wait for it. Fair Events → Settings → Experimental shows each click's outcome (received, not confirmed, rejected, Meta error or unreachable) with Meta's HTTP status, received count, messages and trace ID, which now also appear for queued checkout and purchase deliveries. Checkout and purchase events keep the queue and its retries, and clicks already queued before upgrading are still delivered once.
- 695ac58: Meta Conversions settings, test events and delivery diagnostics moved from
  Fair Events → Settings → Experimental to their own Fair Events → Meta page,
  shown while the Meta Conversions bundle is on. The Experimental tab keeps
  the bundle toggle and links to the new page; saved settings and the access
  token in Connectors carry over. The Meta integration no longer needs Fair
  Payments Connector: settings, calendar tests and event-button tracking work
  without it, and only checkout and purchase measurement depends on payments.
- cdbf8e4: Identify the purchased event in Meta checkout and purchase events: `InitiateCheckout` and `Purchase` now carry the event title (`content_name`), its stable identifier (`content_ids`), and the purchased occurrence's `event_date_id` and `event_start_date`. Events queued before the update are still delivered, without these details.
- e9065a5: The Fair Events → Meta page now logs every request sent to Meta, including administrator tests, immediate button clicks and each queued retry, together with Meta's answer. Open **Sent requests** to see a request's destination dataset, Graph API version, whether a Test Events code was included, and every field with its type and safe value. Pick two requests to compare their fields side by side and find what differs between a test event Meta accepts and a production event it rejects. The log never stores the access token, the Test Events code, matching identifiers, event or order IDs, or full page URLs. For those fields it records only whether they were present, their type and whether they passed validation. Entries are kept for 30 days, up to 1,000 requests. A test result now shows the request that was sent, and older entries say when no request details are available.
- 5b3002e: The Meta Conversions API access token is now managed in Settings → Connectors. A token saved earlier keeps working without being entered again, and conversion delivery continues after upgrading. The Meta section of the Experimental settings shows whether a token is configured and links to Connectors; the dataset ID, Test Events code, test events and delivery diagnostics stay where they were. The token can also come from an environment variable or PHP constant named `FAIR_EVENTS_EXPERIMENTAL_META_ACCESS_TOKEN`, which take precedence over the saved one. Removing the token stops conversion delivery until another is saved. The Meta settings API no longer accepts an `access_token` and its token removal route is gone.

### Patch Changes

- dfcd112: The event feed calendar, the event comparison's untitled-event label, event proposal messages and group pricing and permission messages are now translated on sites running in German, Spanish, French or Polish. Their text still belonged to Fair Events' translations, so it stayed in English. It now uses Fair Events Experimental's own translations, with the existing ones carried over. Wording is unchanged.
- c1593ee: The Meta calendar click test now lists only events whose page is published and publicly accessible, so every listed event can be sent. An event that stops being eligible after it was chosen is reported as "Test not sent", and the event list reloads.
- 7deeab8: Meta calendar and ticket button clicks, and the calendar click test, now
  include the visitor's browser user agent as `client_user_agent`, so Meta
  receives the browser details it expects with server events. The user agent is
  used only for the send: it is never stored or shown in diagnostics. WordPress
  now waits up to ten seconds, instead of three, for Meta to answer a click; the
  visitor's button still never waits.
- a6ebd14: Make the Meta tests in the Experimental settings easier to use. The calendar click test now picks its event from a searchable list that shows the latest events with an event page straight away and keeps the choice through later searches. Every disabled test button says why, consent can be checked again without losing the chosen event, and a password manager no longer fills the access token field and silently disables the tests. "Discard changes" restores the saved settings.
- d6adc05: Events can be created and edited with known dates and no times yet. In the
  calendar's Add Event popup, Manage Event, the event details box and Copy
  Event, each time is optional and can be added or cleared on its own; all day
  stays an explicit choice. Invalid ranges are explained before saving, and a
  missing time is never compared as midnight.

    Every view shows only the times an event has: the admin calendar now places
    date-only and partly timed events on their days (also when the browser is in
    another timezone), the week view no longer shows "00:00" for a missing start,
    and an end-only time reads as the end ("Ends 21:30, 15 October"). A date of a
    series shows whether its times follow the series and can get them back. The
    Add to calendar button explains, next to it, that both times are needed when
    an event can't be exported.

- f3aed79: Removed the unused legacy ticket configuration controller. Fair Events
  already serves ticket configuration and imports at the same addresses, so
  nothing changes for sites or for the Manage Event screen.
- f95eda6: Event dates are now stored and exchanged only as dates with optional start and end times. The `start_datetime` and `end_datetime` fields are gone from the `fair-events/v1/event-dates` API: requests that send them are rejected, and responses no longer include them. List sorting uses `orderby=start_date`. The public events feed sends `start` and `end` only for a time that is set (or the day boundaries of an all-day event), and `null` instead of an invented midnight. Events imported from another Fair Events site without a start time are no longer skipped. On upgrade, the old datetime columns are removed once every event date has been converted. Admin screens, emails and date labels across the plugins show a time only when one is set.
- 157e1ea: The event feed preview now uses the same month calendar as Fair Events →
  Calendar. On phones its agenda lists every event of a crowded day instead
  of the first three, untitled events show "(untitled event)" instead of a
  blank bar, a month without events says so, and a failed request shows an
  error instead of an empty month. A slow response for a previous month can
  no longer replace the month on screen, and opening a feed preview no
  longer adds an extra browser history entry. On the Fair Events calendar,
  a failed request no longer shows "No events this month." on phones.
- 9ff6246: Fair Events and Fair Events Experimental now share one URL-copy button. The copy buttons on Event Feeds pages now show their default "Copy URL" and "Copied!" text in the site language.
- 14abf94: Ticketing availability no longer depends on which plugin's setting wins. The
  Fair Events Ticketing feature alone decides whether ticket types, sale periods
  and prices can be configured; the Experimental setting, now labelled
  "Ticketing extensions", only turns group pricing and group permission rules on
  or off. Before, turning Ticketing off in Experimental hid the Prices and List
  tabs although Fair Events still served them, and turning it off in Fair Events
  left the tabs visible while their routes were gone. Group rules now also need
  Fair Events Ticketing to be on, and the Audience tab no longer requests invited
  groups while those rules are unavailable. Existing settings, tickets, prices
  and rules are kept.
- f7cce69: Recently added text is now translated on sites running in German, Spanish, French or Polish: the notification history and search, the Other Sessions block, the weekly email notices, Mollie and Telegram encryption warnings, and smaller messages that had stayed in English.
- Updated dependencies [68ef130]
- Updated dependencies [8dbeeed]
- Updated dependencies [ab7bf4a]
- Updated dependencies [300e901]
- Updated dependencies [f32a184]
- Updated dependencies [21cf6c7]
- Updated dependencies [c994be2]
- Updated dependencies [79f6ea4]
- Updated dependencies [87b5020]
- Updated dependencies [61f53da]
- Updated dependencies [1c05a82]
- Updated dependencies [2a4f217]
- Updated dependencies [cd4fd8a]
- Updated dependencies [d94a7c0]
- Updated dependencies [57c5a21]
- Updated dependencies [d17db01]
- Updated dependencies [84fdbf9]
- Updated dependencies [d6adc05]
- Updated dependencies [cf547c2]
- Updated dependencies [76ab284]
- Updated dependencies [f95eda6]
- Updated dependencies [a433e86]
- Updated dependencies [157e1ea]
- Updated dependencies [9ff6246]
- Updated dependencies [f6e1957]
- Updated dependencies [b05c7e3]
- Updated dependencies [05d9d6a]
- Updated dependencies [f7cce69]
- Updated dependencies [036db75]
    - fair-events@2.0.0
    - fair-events-shared@0.7.0

## 1.12.0

### Minor Changes

- aa7b447: Manage weekly event notifications on one page, Fair Events → Event notifications. Telegram summaries (formerly in Fair Events Experimental) and the weekly email to subscribers (formerly Fair Audience → Weekly Digest) each keep their own schedule, event source, save button, preview, test send and delivery status. Telegram now needs only Fair Events; the weekly email needs Fair Audience, which still decides who receives it, adds the unsubscribe link and sends it.

    Existing settings, schedules, chats, email wording, the Telegram bot token (still in Settings → Connectors, same environment variable and constant) and the delivery history are taken over automatically. Nothing is sent and no channel is turned on by the takeover; missed sends are not replayed, and a channel that was not being sent arrives turned off. The former settings screens lead to the new page, and their REST routes (`fair-events-experimental/v1/weekly-notifications`, `fair-audience/v1/weekly-digest`) and the `fair_audience_weekly_digest` setting are retired.

    Update the three plugins together. An older Fair Events Experimental or Fair Audience keeps running its own channel until it is updated, and an updated companion next to an older Fair Events pauses that channel until Fair Events is updated. Deactivating Fair Audience pauses the weekly email only; deactivating Fair Events pauses every channel.

- 1e8f337: Remove collaborator assignments from add-ons. The "Collaborator(s)" column
  and its participant selectors are gone from the Prices tab, and add-on
  assignments are no longer saved, returned, exported or copied to a duplicated
  event. Older ticket-settings exports still import; the assignments they carry
  are ignored. Upgrading removes the stored assignments. Add-on prices,
  purchases, participants and event-level collaborators are unchanged.
- 91f5928: Remove the Weekly Schedule admin page from Fair Audience Experimental, with its menu entry and its "Weekly schedule" feature toggle. A bookmark to the old page now gets WordPress's standard answer for a page that does not exist, and a stored `weekly-schedule` setting is ignored and dropped the next time the experimental settings are saved. The two REST routes only that page used are gone as well: `POST fair-audience/v1/instagram/upload-blob` and `GET fair-events/v1/weekly-events`. Instagram Posts, Image Templates, the weekly digest and weekly notifications work as before, and no events, participants, settings, media or Instagram records are changed.

### Patch Changes

- 9603b8d: Update the bundled calendar-link library from 2.11.4 to 2.11.6 and Recharts
  from 3.10.0 to 3.10.1. Calendar exports and the statistics and comparison
  charts show the same dates, values and tooltips as before.

    The Fair Events calendar button now passes all-day events to the calendar
    as plain dates, so they stay on their day in every timezone. Without this,
    the updated library would have moved them one day later for visitors in
    UTC+12 timezones, such as New Zealand in winter or Fiji.

- 5cf5d18: **Event Sources** is now called **Event Feeds**. The admin menu entry, page headings, add/edit/delete actions, messages and help text use "event feed" and "event feeds" throughout: on the Event Feeds page, in the Events Calendar, Events Week and Events List block settings, and on the Event notifications page. The parts an event feed combines (event categories, iCal URLs, other Fair Events sites) are now called "feed inputs" instead of "data sources", and their count uses proper singular and plural forms.

    This is a wording change only. Admin page URLs, REST routes and fields, error codes, iCal/JSON feed URLs, block attributes and saved selections stay the same, so existing feeds, links and block settings keep working. The Event Feeds management screens now load their translations from Fair Events Experimental's own catalog, and the German, Spanish, French and Polish translations are updated.

- Updated dependencies [de0916a]
- Updated dependencies [aa7b447]
- Updated dependencies [07ac366]
- Updated dependencies [0f9f103]
- Updated dependencies [0e4d0c9]
- Updated dependencies [9bb375f]
- Updated dependencies [cd46f54]
- Updated dependencies [ced7d99]
- Updated dependencies [1dfaa7d]
- Updated dependencies [4b5bcb3]
- Updated dependencies [08c4f95]
- Updated dependencies [a96cb64]
- Updated dependencies [673ca90]
- Updated dependencies [9603b8d]
- Updated dependencies [1e8f337]
- Updated dependencies [5cf5d18]
- Updated dependencies [5a895ee]
- Updated dependencies [c863455]
- Updated dependencies [56dd426]
- Updated dependencies [3470321]
    - fair-events@1.22.0

## 1.11.0

### Minor Changes

- 946a907: Sell priced add-ons with Fair Events alone. Add-ons (activities) configured on an event's Tickets tab — with one flat price or a price per sale period — now appear on the signup form and are charged at checkout without Fair Audience or Fair Events Experimental. Each add-on is charged once for every ticket that selects it, and the total shown on the form is the amount charged.

    An add-on that has no price for the sale period currently on sale is no longer offered, and a purchase that still selects it is refused with a message naming it instead of the add-on being given away. An add-on priced at zero stays free, and can now be combined with a paid ticket. Add-ons that are full are marked as full for every visitor.

    Existing add-ons, their prices, past selections and pending payments are kept as they are. With Fair Audience active, its signup and add-activities flows use the same prices and rules, and group discounts keep applying on top.

    For developers: `TicketOption`, `TicketOptionPrice`, `ActivityOptionPriceResolver` and `ActivityOptionTranslation` moved from `FairEventsExperimental` to the matching `FairEvents` namespaces (the old names remain as aliases while Fair Events Experimental is active). Fair Events builds add-on line items itself; the `fair_events_signup_option_line_items` filter is replaced by `fair_events_signup_option_prices`, which only adjusts prices.

- 5547fdb: The Telegram bot token for weekly notifications is now managed in Settings → Connectors, and the plugin requires WordPress 7.0 or newer. A token saved earlier keeps working without being entered again. Weekly notifications shows whether a token is configured and links to Connectors; the chats, schedule, preview and test send stay where they were. The token can also come from an environment variable or PHP constant named `FAIR_EVENTS_EXPERIMENTAL_TELEGRAM_BOT_TOKEN`, which take precedence over the saved one. A missing or malformed token stops test and scheduled sends before anything reaches Telegram and says why. Send a test summary to confirm Telegram accepts the token.
- 64c0160: Plan a workshop schedule in Manage Event. With Fair Events Experimental active, Manage Event → Prices → More options has a new **Workshop schedule** setting; once saved, a **Schedule** tab appears after Prices. There you add each add-on as a workshop with its date, start and end time, room or location and description — its name, price and capacity stay in Prices — and add schedule items such as breaks, which are never a ticket choice. Workshops may run at the same time, also in the same room. A workshop can be marked **Not bookable**: it stays on the schedule and leaves the signup form, and purchases that try to include it are refused. That switch is refused while tickets or reservations include the workshop, and an add-on that is on the schedule cannot be deleted or replaced by an import in Prices. A series keeps one schedule, managed on the series and shifted to each of its dates; copying an event copies its schedule. Turning the setting off hides the tab and keeps the entries and their booking status. Fair Audience no longer accepts a not-bookable workshop in its own signup routes.

### Patch Changes

- Updated dependencies [f49cee6]
- Updated dependencies [946a907]
- Updated dependencies [fbd90d6]
- Updated dependencies [9413f36]
- Updated dependencies [4ecd614]
- Updated dependencies [e751903]
- Updated dependencies [3a7b83d]
- Updated dependencies [a5b30c4]
- Updated dependencies [1da561f]
- Updated dependencies [85e31c0]
- Updated dependencies [d39f0cb]
- Updated dependencies [c65bf49]
- Updated dependencies [a80905e]
- Updated dependencies [c0c3d69]
- Updated dependencies [64c0160]
    - fair-events@1.21.0

## 1.10.0

### Minor Changes

- 2ad15e0: Add a Compare events page to the Events menu, just before Event Sources. Pick a current event and a comparison event to see their cumulative tickets sold and sales amount on the same charts, lined up by the days before each event. The selection is kept in the page link, so a comparison can be shared or reloaded, and each chart downloads as a PNG naming both events.
- 064980e: Fair Events Experimental settings now live in an Experimental tab of Fair Events → Settings instead of their own menu entry. The tab holds the same feature toggles, weekly notifications and Meta Conversions settings, with their saved values unchanged, and only administrators can open it. Links to the former Experimental Settings page redirect to the new tab, and the selected tab is kept on reload and in bookmarks. Without Fair Events Experimental, the Settings page shows its other tabs as before. The Settings tabs now wrap onto a second row on narrow screens.
- f85bc20: Removed the Migrate Posts to Events and Migration Summary admin pages, the "Migration" feature toggle, and their REST routes, including the orphan repair and deletion actions. Old bookmarks to these pages and a previously saved "Migration" setting no longer bring them back. Previously migrated events, their dates and relationships, and all other stored data stay as they are; Fair Events' own database upgrades are unaffected.
- 22a1e88: Event statistics now count confirmed tickets instead of participants. A purchase of three tickets adds three to the total and the cumulative chart, and cancelling or refunding one ticket removes one. Whole-series tickets count once on each occurrence they cover. The activity charts show tickets per activity and activities per ticket, with a notice for older tickets whose activities were recorded per participant. Revenue is unchanged.
- 928d9f2: Move event Statistics into Fair Events. The Statistics tab on Manage Event and the standalone Statistics page no longer need Fair Events Experimental, and the page explains when Fair Audience is missing. The statistics endpoint now lives at `/fair-events/v1/event-dates/{id}/statistics`; the former `/fair-audience/v1/...` path keeps working as an alias. Experimental's "Audience statistics" setting is retired.
- ceefad4: Weekly Telegram notifications are easier to read: the calendar title is a link, the date range has its own line, and each event is a bullet with its weekday, time and linked title instead of `*` markers and full URLs. Titles with characters such as `*`, `_` or `[` are shown exactly as written. The "Send test summary to Telegram" button now sends the next scheduled week's real summary, and the preview shows each Telegram message with its links. The Events Week "copy summary" text is unchanged.
- da72269: Post the week's events from an event source to Telegram on a weekly schedule, in the same format as the calendar's copy-summary button. Any published, public page can head the message with its title and link; it does not need to show a calendar. The Events Week View heading now shows the right dates on sites west of UTC.

### Patch Changes

- 9a6f852: With a Telegram bot token saved, Weekly notifications now shows "A bot token is saved" without a token field. You can change the schedule, chats or other settings and save them without re-entering the token. Browser autofill can no longer replace the token or block the save. To change the token, choose "Replace bot token". "Keep saved token" discards the new value. If the new token is rejected, the saved token and other settings stay unchanged and the new value stays in the field so you can correct it.
- Updated dependencies [7419f12]
- Updated dependencies [93df554]
- Updated dependencies [8ddfbc2]
- Updated dependencies [f6f2aa4]
- Updated dependencies [296c5a0]
- Updated dependencies [064980e]
- Updated dependencies [f7510c6]
- Updated dependencies [7c509c1]
- Updated dependencies [f62e157]
- Updated dependencies [4a4d8f1]
- Updated dependencies [928d9f2]
- Updated dependencies [ceefad4]
- Updated dependencies [98c6e65]
- Updated dependencies [e803bba]
- Updated dependencies [903d362]
- Updated dependencies [da72269]
    - fair-events@1.20.0

## 1.9.0

### Minor Changes

- 1246f44: Remove the event photo gallery. The Photos tab of Manage Event, the public gallery page, photo likes and downloads, gallery access links, the "Send Gallery Link" action, the gallery count on Event Participants and the Images/Likes columns of By Event are gone, together with their REST routes. Old `?gallery_key=`, `?event_gallery_id=` and `/event-gallery/{id}` links now answer 410 Gone without checking the token. On upgrade, the gallery relationship, likes and access key tables are dropped; the cleanup can safely repeat and is retried until it succeeds. Media files, photo authors and tags, participant and questionnaire photo uploads, and event promotional images are kept. In fair-audience-experimental the retained photo upload and attribution features move from the `galleries` bundle to a new `photos` bundle, which inherits the stored choice. See DEPLOYMENT.md for backup and rollback steps.
- 3af47de: Add a "Download PNG" action to the Cumulative sales and Cumulative sales amount charts on the event Statistics tab. Each image includes the event name, the chart title, and the complete chart, and is saved under a filename that identifies both the event and the chart. The event name now also appears as a subtitle on those two charts. The event statistics endpoint returns the event's display name as `event_name`.

### Patch Changes

- afe881c: Add an Event Prices block that displays an event's public ticket prices — enabled ticket types, sale periods, and their formatted prices — directly from the linked event's Prices tab, automatically following the visitor's selected recurring-event occurrence. Free, unavailable, and disabled tickets are shown without implying they can be purchased.

    Ticket pricing across the signup and purchase flows now treats only an explicitly stored zero price as free. A ticket type with no price row at all is unavailable rather than free by convention, matching what the new block (and the Prices tab) shows — closing a gap where a ticket that looked unavailable could previously still be purchased for free at checkout.

- Updated dependencies [6be67b2]
- Updated dependencies [9351bf8]
- Updated dependencies [1e1d6c8]
- Updated dependencies [c41124a]
- Updated dependencies [afe881c]
- Updated dependencies [52ab256]
- Updated dependencies [3ba3169]
- Updated dependencies [67f7bf6]
- Updated dependencies [c9df2f7]
- Updated dependencies [4d692f4]
- Updated dependencies [6d00587]
- Updated dependencies [1161686]
- Updated dependencies [74f0e21]
- Updated dependencies [82c3b5c]
- Updated dependencies [1246f44]
- Updated dependencies [eaa4a73]
- Updated dependencies [4141d59]
- Updated dependencies [ab5c597]
- Updated dependencies [66142ed]
- Updated dependencies [48f7df4]
- Updated dependencies [cec5507]
    - fair-events@1.19.0

## 1.8.0

### Minor Changes

- dde767a: Add net paid sales totals and cumulative revenue charts to event statistics, including refund timing, transaction deduplication, and currency-mismatch warnings.
- 0938a8f: Show a "Recent test sends" history on the Meta Conversions settings page, so an administrator can see the outcome of each PageView/InitiateCheckout/Purchase test event sent to Meta Test Events even after the toast notice has disappeared.
- fefc867: Report both test-mode and live-mode checkouts/purchases to Meta Test Events (using the configured Test Events code), tagging each delivered event with its payment mode so administrators can distinguish test traffic from live sales in delivery diagnostics.
- 6027ac1: Add separate Meta Test Events buttons for PageView, InitiateCheckout, and Purchase on the Meta Conversions settings screen, so an administrator can verify each event type independently in Meta Test Events. Each button names the event it sent in its success or failure notice, and every button is disabled with an inline explanation until configuration is complete and saved. Synthetic test events never carry a stored transaction or order ID.
- 06c470f: Warn on the Meta Conversions settings screen when the WP Consent API is unavailable, since live checkout and purchase tracking cannot capture attribution without it. The warning links to the WP Consent API plugin and clears automatically once the API is available; synthetic Test Events remain unaffected.

### Patch Changes

- 23998c9: Meta Conversions now delivers routine checkout and purchase events as production Meta events — no `test_event_code` is attached — for both test-mode and live-mode payments, so real sales are correctly measured instead of being reported only to Meta Test Events. `custom_data.payment_mode` still distinguishes test-mode transactions from live sales. The configured Test Events code is now used exclusively by the explicit "Send test event" diagnostic action; routine delivery no longer requires it to be configured.
- 4a51db8: Make the Meta Conversions "Recent delivery outcomes" list on the Experimental Settings page useful for troubleshooting: each result now shows a readable status, Test/Live mode, the site-local update time, a labeled attempt count, and a safe failure category/code for retrying or failed deliveries. Summary counts use the same readable labels, and an empty state appears when there are no results yet.
- d0dd54a: Keep cumulative sales charts anchored to the event date while distinguishing recorded sales from the future event horizon.
- Updated dependencies [19d0333]
- Updated dependencies [d4bea94]
- Updated dependencies [0a5131a]
- Updated dependencies [7362ce4]
- Updated dependencies [e3fa379]
- Updated dependencies [ac6da68]
- Updated dependencies [65b371a]
- Updated dependencies [5290dc9]
- Updated dependencies [7318848]
- Updated dependencies [aa0b8ef]
- Updated dependencies [4a91d09]
- Updated dependencies [c894b20]
- Updated dependencies [1a49cff]
- Updated dependencies [2f0d149]
- Updated dependencies [452cc30]
- Updated dependencies [1323dfa]
    - fair-events-shared@0.6.2
    - fair-events@1.18.0

## 1.7.0

### Minor Changes

- a6fc9d8: Add opt-in, consent-gated Meta Conversions API reporting for ticket checkout and confirmed live purchases, with write-only credentials, asynchronous delivery, bounded retries, sanitized diagnostics, and 90-day retention.
- 8e78b19: Add server-backed cumulative event sales statistics and a responsive sales summary chart.

### Patch Changes

- Updated dependencies [a6fc9d8]
- Updated dependencies [68a8253]
- Updated dependencies [71b5b84]
- Updated dependencies [82845f8]
- Updated dependencies [5336197]
- Updated dependencies [448d0e2]
- Updated dependencies [a96d4f1]
- Updated dependencies [40b0d52]
- Updated dependencies [3d41a7c]
- Updated dependencies [c95e170]
- Updated dependencies [b3a74fa]
- Updated dependencies [8c56f63]
- Updated dependencies [66ae888]
- Updated dependencies [adf8ba3]
- Updated dependencies [f8a2b3a]
- Updated dependencies [2971a6b]
- Updated dependencies [ac04ebc]
- Updated dependencies [6aec874]
    - fair-events@1.17.0
    - fair-events-shared@0.6.1

## 1.6.1

### Patch Changes

- d3f3bee: Make the basic event Copy flow available without Fair Events Experimental while keeping advanced Duplicate and Merge tools experimental.
- 47b9041: Persist and enforce audience-group ticket restrictions without requiring Fair Events Experimental.
- Updated dependencies [f12c183]
- Updated dependencies [faf5f85]
- Updated dependencies [14dd888]
- Updated dependencies [04cce70]
- Updated dependencies [bca9fd4]
- Updated dependencies [41cdb3c]
- Updated dependencies [d3f3bee]
- Updated dependencies [f45f69a]
- Updated dependencies [cd96441]
- Updated dependencies [47b9041]
    - fair-events@1.16.0

## 1.6.0

### Minor Changes

- 990ff3e: Remove the "Venues" bundle — the Venues admin page, model, and REST controller now live in Fair Events core and are always available there.

### Patch Changes

- 4d4aeae: Register activity option (ticket option) names and short names for Polylang string translation, so multilingual sites can translate them and have the translation appear on the public signup form.
- Updated dependencies [8e06c54]
- Updated dependencies [049bf89]
- Updated dependencies [6920161]
- Updated dependencies [d64b596]
- Updated dependencies [c40036a]
- Updated dependencies [990ff3e]
- Updated dependencies [8d9430e]
- Updated dependencies [4d4aeae]
- Updated dependencies [840488b]
- Updated dependencies [bb63051]
- Updated dependencies [c8b1abf]
- Updated dependencies [6462cc8]
    - fair-events@1.14.0

## 1.5.0

### Minor Changes

- f62946d: Duplicate Event wizard's Tickets step now uses the same ticket editor as Manage Event, fixing silent data loss when toggling multiple sale periods off and preserving series ticket scope (whole series / multiple instances) on duplicated events. The step also gains sale-periods calendar, add-ons, and capacity display, and is now hidden when the ticketing feature is off.
- a6419da: Validate venue latitude/longitude on save (form and API), accepting a decimal comma and auto-splitting a pasted "lat, lng" pair, and skip invalid coordinates (with a notice) instead of importing them unchecked.

### Patch Changes

- 5fe6658: Reduce the database queries issued when rendering or purchasing through the Event Signup form: the active sale period, the viewer's group memberships, and the event's discount rules are now resolved once per render/request and reused across every ticket tier and activity, instead of being re-resolved once per tier. Query count no longer scales with the number of ticket tiers; displayed and charged prices are unchanged.
- 4eb856e: Fix the group discount note on the signup form so it always matches the price actually charged: it now compares each rule against the ticket's real price (not a notional reference price), stays hidden unless a price is genuinely reduced, and shows fractional percentages (e.g. 12.5%) without rounding them away. When different ticket tiers get their best price from different rules, the shared note is dropped in favor of a per-tier label.
- Updated dependencies [e0ea5a6]
- Updated dependencies [4b9d893]
- Updated dependencies [4ec1056]
- Updated dependencies [5fa6fd6]
- Updated dependencies [5fe6658]
- Updated dependencies [0e27b5c]
- Updated dependencies [3508d85]
- Updated dependencies [1a85cf6]
- Updated dependencies [f62946d]
- Updated dependencies [58e85f6]
- Updated dependencies [1d9d738]
- Updated dependencies [c30daa6]
- Updated dependencies [0a116a2]
- Updated dependencies [c5c60b7]
- Updated dependencies [64ffbf9]
- Updated dependencies [09d5d55]
- Updated dependencies [49f2e0a]
- Updated dependencies [089a463]
- Updated dependencies [b138421]
- Updated dependencies [d51522b]
- Updated dependencies [aeda159]
- Updated dependencies [bab5a8a]
- Updated dependencies [f64745d]
- Updated dependencies [fc86b53]
- Updated dependencies [172880a]
- Updated dependencies [7932bb2]
    - fair-events@1.13.0
    - fair-events-shared@0.6.0

## 1.4.1

### Patch Changes

- 1c4ac34: Removed the invitation-gated ticket signup mechanism: the "invitation only" ticket type toggle, the Manage Invitations admin page and its REST routes, and the public signup form's `?invitation=` link handling and "show inviter's name" option. The gating check had silently broken (an autoloader namespace mismatch made it dead code — invitation-only ticket types were already invisible on the public form, not merely restricted), so a migration disables any ticket type that was previously marked invitation-only rather than making it suddenly public, and drops the now-unused `invitation_only` column and `fair_events_invitation_tokens` table. Group-restricted ticket types and the separate bulk "send invite emails" outreach feature are unaffected.
- ab61aba: Fixed a PHP 8.2 dynamic-property deprecation notice that fired on nearly every event-date read (`EventDates::$signup_price`, left over from a partially-reverted merge). Rather than re-declaring the field, finished removing it: the flat per-date "simple pricing" mode and pay-what-you-can sliding scale it powered were already superseded by ticket-type pricing everywhere except the legacy fair-audience Event Signup block, which now prices signups from ticket types only. The `signup_price` column is dropped from the event dates table via migration. Also fixed the same class of deprecation notice on `FairAudienceExperimental\Models\Group::$member_count`, populated by the groups admin list.
- Updated dependencies [7281a45]
- Updated dependencies [84cfda0]
- Updated dependencies [8d196d7]
- Updated dependencies [9ae94d2]
- Updated dependencies [1f9fcc1]
    - fair-events-shared@0.5.0

## 1.4.0

### Minor Changes

- a7c09e1: Remove the Add-on collaborator discount ticket option; signup now always charges the add-on's regular price.

### Patch Changes

- Updated dependencies [a7c09e1]
    - fair-events-shared@0.4.0

## 1.3.2

### Patch Changes

- 6973be8: Simplify ticket setup to a single sale period by default.

## 1.3.1

### Patch Changes

- 3e34be8: Move the groups and invitations bundles out of `fair-audience` into the `fair-audience-experimental` companion, gated behind their `Features::is_enabled()` flags (issue #1041). `Group`/`GroupParticipant` and their repositories are renamed to `FairAudienceExperimental\…` and now travel with the companion; every core `fair-audience` call site (participant lists, custom mail, payment discount labels, signup pricing, anonymization, the signups-list block) and the `fair-events-experimental` invitation-token controller degrade gracefully via `class_exists()` guards when the companion is inactive.
- e84e6b3: Move the galleries and messaging bundles out of `fair-audience` into the `fair-audience-experimental` companion, gated behind their `Features::is_enabled()` flags (issue #1041). `PhotoParticipant`/`GalleryAccessKey` and `CustomMailMessage`/`ExtraMessage`/`ScheduledMessage` (plus their repositories, controllers, admin pages, media-library hooks, and the scheduled-message cron) are renamed to `FairAudienceExperimental\…` and now travel with the companion; every cross-plugin call site (`fair-events-experimental`'s gallery endpoint, stable `fair-events`' gallery page, `fair-form`'s questionnaire photo tagging, and core `fair-audience`'s email service and anonymization service) degrades gracefully via `class_exists()` guards when the companion is inactive.
- b007d8a: Centralize ticket price resolution in a new `FairEvents\Services\TicketPricing` service and a shared `ticket-pricing.js` module, so the fair-events get-tickets purchase paths and the fair-audience event-signup pricing agree on price. Previously get-tickets used a closed `[sale_start, sale_end]` sale-period interval while fair-audience used a half-open `[sale_start, sale_end)` interval with a `continues_pricing_period` fallback — the two could charge different prices for the same ticket type on a sale period's end day. get-tickets now uses the half-open convention too.
- 612b9b0: Creating an unrecognized category in the Manage Event Categories field no longer silently drops it: unknown tokens now POST to a create-category endpoint and get linked once the term exists (issue #992). The endpoint moves from `fair-events-experimental` (behind the sources feature flag) to stable `fair-events`, since the base Manage Event page needs it regardless of which extensions are active.
- 612b9b0: Extract the recurrence editor (RRULE parse/build helpers and the Frequency/Ends/Count/Until UI) out of three separately-maintained admin components into a shared `RecurrenceControl` in `fair-events-shared`, following the existing DateTimeControl/EventSourceSelector pattern (issue #977).
- f92bab0: Disable the Tickets, Signups, Finance, Groups, Audience, Mailings, and Statistics tabs on the Manage Event page when the event's link type is External URL, since there is no registration behind those tabs for link-only events.
- Updated dependencies [b007d8a]
- Updated dependencies [612b9b0]
- Updated dependencies [612b9b0]
    - fair-events-shared@0.3.0

## 1.3.0

### Minor Changes

- 2cb0fb8: Move the Statistics, Duplicate, and Merge actions into the manage-event tab descriptor registry, and render the Statistics tab inline instead of redirecting to a separate page. fair-events exposes the tab registry extension point that fair-events-experimental registers against.
- 2cb0fb8: Add sliding-scale (pay-what-you-can) event pricing: organizers can offer a ticket type where the buyer chooses the amount within a configured range. The manage-event admin UI exposes the new pricing mode, the event-signup block lets attendees enter their own price, and the server validates the chosen amount against the configured bounds.
- 9dd9cc4: Replace the manual `google_maps_link` venue field with a computed `maps_url`: the server now generates the Google Maps URL from latitude/longitude (exact pin) or falls back to the address (approximate). The `google_maps_link` DB column is dropped via migration 3.16.0 and removed from the admin form, REST API, and frontend block.

### Patch Changes

- Updated dependencies [2cb0fb8]
    - fair-events-shared@0.2.0

## 1.2.0

### Minor Changes

- efb62fa: Move TicketSalePeriod, TicketType, and TicketPrice models from fair-events-experimental into fair-events (namespace FairEvents\Models), and refactor sale periods to half-open day ranges [sale_start, sale_end) in the site timezone with two seeded defaults (before / during the event).

## 1.1.0

### Minor Changes

- ead4d69: Add Duplicate Event, Merge Event, and Mailings tab features (moved from fair-events core)
- 82e6f21: Move Venue model and VenueController from fair-events to fair-events-experimental. The venues REST API (`/fair-events/v1/venues`) is now registered by the experimental plugin under its `venues` feature flag.

## 1.0.0

### Major Changes

- f9e4993: Introduce fair-events-experimental plugin as an internal bundle for experimental feature flags and functionality.
