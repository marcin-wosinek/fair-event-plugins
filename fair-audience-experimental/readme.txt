=== Fair Audience Experimental ===
Contributors: marcinwosinek
Tags: audience, experimental
Requires at least: 7.0
Tested up to: 7.2
Stable tag: 1.9.0
Requires PHP: 8.0
License: GPLv3 or later
License URI: https://www.gnu.org/licenses/gpl-3.0.html

Activates advanced feature bundles for Fair Audience: fees, Instagram, groups, messaging, timeline, import, invitations, manage-event-ext.

== Description ==

This plugin is a companion to Fair Audience. It carries the advanced feature bundles that are excluded from the public Fair Audience build:

* **Fees** — Event fees, fee payments, fee audit log.
* **Instagram** — Instagram post import and scheduling.
* **Groups** — Participant groups.
* **Messaging** — Custom mail to the whole audience, extra messages, scheduled messages.
* **Timeline** — Participant activity timeline.
* **Import** — Bulk participant import.
* **Invitations** — Event invitations (consumed by fair-events-experimental ticketing).
* **Manage-event-ext** — The Mailings tab in the manage-event admin UI.

Requires Fair Audience to be active.

== Changelog ==

## 1.9.0

### Minor Changes

- 231bf22: Archive completed budgets in Fair Finance. An archived budget keeps its entries and statistics, receives no new entries, and its balance cannot change until it is reactivated. When archiving, keep the outstanding balance or transfer it to another active budget. Events, connected sites and fees keep a budget that is archived, but only active budgets can be newly chosen.
- c8d3f75: Record every change of mailing consent. Creating a subscriber, importing one, or taking back a decline now adds an entry to the consent log with the previous and new choice, the source, the time and who did it. If an entry can't be saved, a new consent is refused and can be repeated, while a withdrawal takes effect at once: its record is saved later with the original details, and administrators see a notice until then. Deleting personal data now also deletes the person's consent history. Expired and answered mailing requests keep their outcome. The Entradium and Kit imports need this version of Fair Audience. Consent changes made before this update are not reconstructed; the log is complete from the time of the update.
- 38db237: Remove Polls. The Polls page, poll invitations, public voting pages and their API are gone, and polls no longer appear in the activity timeline. Links in invitations already sent open the site's home page and accept no votes. Questionnaires built with Fair Form blocks are not affected.

    Existing poll records stay in the database, and deleting a person's data still removes their poll links and answers, now also while Fair Audience Experimental is inactive. New installations create no poll tables. Update both plugins together.

### Patch Changes

- 14a1df6: Form submissions and registrations now follow the same rules for finding and creating participants. A form that collects only an email address no longer guesses a name: the participant has none, organizers see the email instead, and the name is filled in when that person registers for an event. Submitting a form never changes a known participant. Someone who is already subscribed and ticks the mailing checkbox gets a link to manage their subscription. A submission is kept even when the participant can't be created. Update both plugins: with an older Fair Audience, Fair Form stores answers without a participant.

## 1.8.0

### Minor Changes

- 8d5f2d6: The Polls list now uses the standard WordPress list table, with Delete in each poll's Actions menu. A list that can't be loaded offers a retry, and polls already shown stay on the page while it reloads.

### Patch Changes

- 22987b9: Problems in participant management, polls, extra messages and imports now appear as standard WordPress notices. Errors stay visible until you resolve or dismiss them, and a dialog that could not save stays open with what you entered. A poll or extra message that fails to load offers a retry instead of an empty form that would create a duplicate.
- 7bda7f4: Deleting a paid registration now removes only the attendance: its places are released and its tickets stop admitting anyone, while the purchase, its tickets and its payments stay under "Deleted registrations with purchase history" on the List tab, where a ticket can still be refunded. Nothing is refunded by deleting. The Audience tab follows the deletion: people who were there only because of that registration are removed once their last one is gone, while organizers' own additions, earlier records, profiles and mailing consent stay. Deletions made while Fair Audience is inactive are followed when it is activated again.
- 03508e5: The check-in boxes in the Audience tab and "Skip this person" in the participant import now use the standard WordPress checkbox. Checking people in, clearing a check-in and skipping duplicates work as before.
- 2378510: The scheduled mailing body, the evidence of past settlement decisions, the marketing publication and revision history, and an event feed's subscription addresses now use the standard WordPress text area and collapsible panels.
- Updated dependencies [6ad7b50]
    - fair-events-shared@0.9.5

## 1.7.1

### Patch Changes

- ccf96e2: Feature settings screens now build their list of features through one shared implementation. Labels, descriptions, defaults, and locked features forced by `wp-config.php` or always on are unchanged.
- 6fb60c0: Declare compatibility with WordPress 7.2 in the "Tested up to" headers.
- Updated dependencies [ccf96e2]
    - fair-events-shared@0.9.3

## 1.7.0

### Minor Changes

- 8458f83: Manage the Instagram connection in Fair Events → Instagram. Connecting, the account details, testing and disconnecting move there from Fair Audience → Settings → Instagram, which now links to the new page. An existing connection keeps working without re-entering it, and manual posts in Fair Audience → Instagram Posts keep publishing with the same account. Turn the page on with the new Instagram setting in Fair Events → Settings → Experimental. It is off by default, including on sites that are already connected, where Fair Audience keeps managing the connection until it is turned on.
- 0e4c35d: Instagram connects through Meta's Unified Login. Fair Events → Instagram signs in with Facebook, and the administrator shares exactly one Instagram professional account. Only a single-use code returns to the site, and the site's server exchanges it for the access token, so the token never appears in a URL or the browser. The token does not expire and is no longer renewed. Publishing, the connection test and Fair Audience → Instagram Posts use graph.facebook.com. Every existing Instagram connection must be reconnected: until then it stays stored but is not used, and posts and their records are kept. Manual token entry and the account ID field are gone, and Fair Audience → Settings → Instagram now shows the connection's status and points to Fair Events → Instagram to connect. Fair Platform needs the `META_APP_ID`, `META_APP_SECRET` and `META_INSTAGRAM_CONFIG_ID` constants, refuses older clients with an update message, and answers the retired token renewal with 410. Cancelling at Meta is now reported as cancelled.

### Patch Changes

- 0a38f40: Event names show readable text wherever they appear, instead of HTML codes such as `&nbsp;`, `&amp;` or `&#8220;`. This covers transaction descriptions on the Payments Connector Transactions list and detail screens, including existing transactions, which are not rewritten. It also covers event names in the admin lists, calendars, selectors and dialogs of every Fair plugin, Fair Audience email subjects, the payment description shown at Mollie checkout, structured event data (JSON-LD), the experimental iCal source export and timeline, and the weekly summary page and email. Event names that look like HTML are shown as text and are never interpreted as markup.
- 264766c: Check signup-edit, subscription-management, participant, mailing-signup and fee-payment links with one shared signed-link check. Links sent before this update keep working, and new links are identical. Links whose signed IDs are not plain positive numbers are now refused instead of being read leniently.
- Updated dependencies [0a38f40]
    - fair-events-shared@0.9.1

## 1.6.2

### Patch Changes

- f483b31: Confirmation dialogs in Audience Experimental, Events Experimental, Payments Connector Experimental, Finance, and Platform now come from one shared implementation. Their wording, pending state, inline errors, retry, keyboard focus, and wrapping titles work exactly as before.
- 1308cee: Feature flags now resolve through the shared Fair Event Plugins library, with no change to existing settings, defaults, wp-config constants or filters. Fair Finance and Fair Events Experimental now bundle the shared library, so Fair Finance shows the shared settings screen even when it is the only active Fair plugin.
- c49a950: Fair plugins now always use the newest copy of the Fair Event Plugins shared library that any active Fair plugin bundles, whatever order the plugins load in. Before, one outdated Fair plugin could quietly break features of the others. An example is Meetup "From URL" imports in Fair Events that filled in no date or time.

    Administrators who can update plugins now see a warning on the Plugins screen and on Fair plugin screens. It names every active Fair plugin that bundles an outdated copy, and it clears once those plugins are updated or deactivated. Fair Timetable 0.8.0 and earlier load their copy early on admin screens, before the newest copy can be chosen. While such a release is active, the updated Fair plugins pause on admin screens instead of running with mismatched code, and an error notice names the plugin to update.

- Updated dependencies [ec28559]
- Updated dependencies [f483b31]
- Updated dependencies [8d78e04]
- Updated dependencies [3a06a5b]
    - fair-events-shared@0.9.0

## 1.6.1

### Patch Changes

- b9b2d66: Background tasks now start reliably and stop cleanly. Fair Audience's five-minute expired-signup cleanup could fail to start, because it was scheduled before its interval existed. Each plugin now restores any missing recurring task on the next page load, retries one that could not be scheduled instead of reporting it as scheduled, removes all of its own tasks when it is deactivated (including each Payments digest frequency), and stops a feature's tasks while that feature is turned off. Settings, history, queued messages and digests are kept, and missed weekly notifications are still never sent late.
- Updated dependencies [3fb6f61]
- Updated dependencies [5502f19]
- Updated dependencies [678ee59]
- Updated dependencies [88e5777]
    - fair-events-shared@0.8.0

## 1.6.0

### Minor Changes

- be1afe6: Remove the Image Templates admin page from Fair Audience Experimental, with its menu entry and its "Image templates" feature toggle. A bookmark to the old page now gets WordPress's standard answer for a page that does not exist, and a stored `image-templates` setting is ignored and dropped the next time the experimental settings are saved. Its REST routes are gone as well: `GET` and `POST fair-audience/v1/image-templates`, `DELETE fair-audience/v1/image-templates/{id}` and `POST fair-audience/v1/image-templates/{id}/render`. Uploaded SVG templates, generated images and their template details stay in the Media Library untouched, and the other experimental features work as before.
- 476994b: Remove the Collaborators page. The Fair Audience menu no longer lists it, a bookmarked link gets WordPress's standard "not allowed" page, and its import/export and event assignment controls and the `/fair-audience/v1/collaborators` route are gone. The public collaborator registration form is retired too: old `?collaborator_profile=1` links answer 410 Gone, accept no submissions and send no confirmation email, whether or not Fair Audience Experimental is active. The Collaborators bundle is gone from the experimental settings, and a `FAIR_AUDIENCE_EXPERIMENTAL_FEATURE_COLLABORATORS` constant no longer has any effect. On upgrade, only the stored Collaborators choice is deleted; participants, their collaborator roles on events, and collaborator recipients in event mailings are kept. See DEPLOYMENT.md for the upgrade notes.

### Patch Changes

- b67ae0b: Polls, extra messages, groups, Instagram posts, group rules and membership fees no longer use the browser's own prompts and alerts.

    - Deleting a poll, extra message, group, Instagram post or fee, removing a group member or a group's event rules, sending poll invitations or fee reminders, and marking a fee payment paid or canceled each ask in a dialog. It names what changes and what does not: for example, deleting a fee lists how many payment records go with it and says that payments already received are not refunded.
    - Failures stay in the dialog for a retry, and an action can't be sent twice while it runs. When only some of a group's rules are removed, the dialog keeps just the remaining ones.
    - Form validation and save errors appear next to the form, which keeps what you entered. Adding several members to a group reports who could not be added, and why, and keeps them selected. Bulk fee reminders list which members were not reminded, and why.
    - The public poll page shows a missing choice or failed submission beside the form and keeps the selected options, so you can submit again. Clicking an option's text now selects it; before, it left the option unchanged.

- 3024913: Admin lists use the latest WordPress DataViews release. Bulk actions now appear in the table header, with a labeled action menu on small screens, and item counts follow the site language's number format.
- 6db7432: Admin screens no longer briefly show old state after an action has finished.

    - Event notifications: the "settings saved" notice, removing the old preview and clearing the "Unsaved changes" marker now happen together. The preview is also removed when a save changed nothing. The message shown after adding a notification goes away as soon as you open another view.
    - Payments settings: after a mode change, disconnect or reconnect, the Mollie profile and payment methods of the previous mode or connection are no longer shown.
    - Finance settlement import: a matched settlement report now shows with its suggested entry already selected.
    - Manage event Groups tab: switching events clears the previous event's rules, messages and selections at once, and a change still saving for the previous event no longer shows its result on the new one.

- Updated dependencies [5bc7dde]
    - fair-events-shared@0.7.1

## 1.5.0

### Minor Changes

- d8f427a: Remove photo authors, photo tags and the participant photo upload page. The media library no longer shows the Photo Author and tag fields, the Photo Author column and filters, the bulk upload author and tag selectors, or the "Set Photo Author" bulk action, and new uploads are no longer attributed or tagged. The Collaborators page drops its photo count column, and the Photos bundle is gone from the experimental settings; a `FAIR_AUDIENCE_EXPERIMENTAL_FEATURE_PHOTOS` constant no longer has any effect. The custom mail and event mailing editors no longer offer "Insert photo upload link". Old "Upload photos" links answer 410 Gone without checking the token or accepting files, and a photo upload link in a saved message is left out when the message is sent. File questions in Fair Form and in event signup still store the upload as a media attachment, without recording the uploader as its author. On upgrade, the photo author/tag records, the bulk upload preferences and the stored Photos choice are deleted; media files, participants and events are kept, and the cleanup can safely repeat and is retried until it succeeds. Update fair-audience-experimental first. See DEPLOYMENT.md for backup and rollback steps.

### Patch Changes

- 993a9d0: Importing participants from a CSV file no longer triggers PHP 8.4 deprecation notices. Files are read exactly as before.
- 24cb456: The Instagram access token and the Telegram bot token are now stored encrypted, the same way as the Mollie credentials (Sodium authenticated encryption, with a key derived from the site's WordPress security keys). Existing tokens are converted automatically on upgrade, whether or not the Instagram bundle or any Telegram route is enabled; nothing needs to be entered again. Instagram posting, connection tests and the daily token refresh, and Telegram notifications, work as before. The Instagram access token is no longer returned by the settings REST API (it was never shown on the settings screen); the Telegram bot token is still shown to administrators on the Notifications screen.

    - **Without Sodium support:** a site whose tokens are still stored as plaintext keeps working and keeps storing plaintext; the conversion runs once support is available.
    - **Losing Sodium support after conversion:** the encrypted tokens are kept unchanged. Instagram and Telegram notifications pause, the settings screens explain why, a new token cannot be saved until support returns, and both resume without re-entering anything once it does.
    - **Changing the security keys or moving the database to another site:** the stored tokens can no longer be decrypted. Instagram is shown as needing a reconnection (connect again or enter a new access token), and the Notifications screen asks for the bot token to be entered again; until then nothing is sent. The unreadable values are left in place until they are replaced, or until Instagram is disconnected. If you rotate your WordPress keys routinely, reconnect Instagram and re-enter the Telegram bot token afterwards.
    - **Limits:** this protects against partial leaks such as a table export, a settings export or a value copied into a log. When the WordPress security keys are not defined in `wp-config.php`, WordPress keeps them in the database, so a full database dump still contains what is needed to decrypt the tokens.

- e62cc6e: Membership fees, collaborators, polls, imports, Instagram posts, image templates and the activity timeline are now fully translated on sites running in German, Spanish, French or Polish, and so is the public poll page. Their text still belonged to Fair Audience's translations, so it stayed in English. It now uses Fair Audience Experimental's own translations, with the existing ones carried over. Wording is unchanged.
- 986de2a: The crop dialog on the Image Templates page now uses version 6 of its image
  cropper. Cropping works as before: the crop stays locked to the image slot's
  proportions, and the preview and the SVG and PNG downloads show the selected
  area.
- f95eda6: Event dates are now stored and exchanged only as dates with optional start and end times. The `start_datetime` and `end_datetime` fields are gone from the `fair-events/v1/event-dates` API: requests that send them are rejected, and responses no longer include them. List sorting uses `orderby=start_date`. The public events feed sends `start` and `end` only for a time that is set (or the day boundaries of an all-day event), and `null` instead of an invented midnight. Events imported from another Fair Events site without a start time are no longer skipped. On upgrade, the old datetime columns are removed once every event date has been converted. Admin screens, emails and date labels across the plugins show a time only when one is set.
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
- b05c7e3: Event lists, session status and metadata now read event dates with optional times. A date without an end time stays current and upcoming through its end date and is past from the next day, in every events list view. A timed date missing its start time stays upcoming until it ends. JSON-LD and Open Graph show a bare date where a time is missing, and for all-day events, instead of a midnight timestamp. A whole-series pass bought on the start date of a date without a start time covers it. Scheduled mailings anchored to a time that is not set wait without a send time and are rescheduled when the time is set. Signup emails and the mailing event picker show only the date when there is no start time. Events imported from another Fair Events site keep their dates and optional times.
- Updated dependencies [f32a184]
- Updated dependencies [21cf6c7]
- Updated dependencies [79f6ea4]
- Updated dependencies [d6adc05]
- Updated dependencies [f95eda6]
- Updated dependencies [157e1ea]
- Updated dependencies [b05c7e3]
    - fair-events-shared@0.7.0

## 1.4.0

### Minor Changes

- e12f143: Send emails to event participants from Fair Audience → Custom Mail, without Fair Audience Experimental. Pick an event date, write the subject and content, check who will receive it, exclude individual people, and send. Sent messages, including those from before this change, stay in Mail History.

    An email now goes only to the people registered for the selected date. Before, picking one date of a recurring event also reached people registered for its other dates. A missing or malformed address is reported instead of being handed to the mailer, an empty subject or content is refused, and the page says which emails could not be sent and why. Deleting a history record asks for confirmation.

    Sending to the whole audience stays experimental: the option appears on the same page while the Messaging feature of Fair Audience Experimental is on. Group filters and photo upload links likewise need their experimental features.

    Update the two plugins together. An older Fair Audience Experimental keeps showing its own Custom Mail page until it is updated, and Fair Audience says so on its screens; an updated companion next to an older Fair Audience has no Custom Mail page until Fair Audience is updated.

- 15d8327: Edit Fee now has the same Budget select as Create Fee, opened on the budget
  the fee is linked to. Pick another budget to move the fee, or "No Budget" to
  unlink it. A fee keeps its budget unless you change it — also when budgets
  cannot be loaded, or when its budget is no longer in the list, in which case
  the select still shows it.

    While Fair Finance is not active, neither dialog shows the Budget select or
    the notice about it any more; fees are created and edited without it and keep
    the budget they already had.

    The fees REST route now refuses a `budget_id` that is not a positive integer
    or `null`, and an update clears the budget only when it is sent as `null`.

- aa50d3d: **Send Invitations** on the Event Participants page and on the Manage Event Audience tab now shows a summary before anything is sent. It names the event and its date and lists the selected groups or people. Group memberships are counted separately from the number of different people selected, and the summary says how many people will receive the invitation. People who will not get it are counted by reason: already signed up for this date, no longer in the audience, no valid email address, or no confirmed consent to marketing emails. When nobody can be invited, the summary says so and sending stays disabled with the reason shown. Sending goes to exactly the people counted in the summary. Each person is checked again when sending, but nobody who joined a group after the summary was shown gets an invitation. While sending, the dialog cannot be closed and the selection cannot be changed. If sending fails, the error is shown in the dialog and the selection is kept.

    **Disconnect Instagram** now asks for confirmation in an in-page dialog instead of the browser's own confirmation box. The dialog names the account by username, or by account ID when there is no username. It explains that the access token and connection details stored on the site are removed, and that publishing needs a reconnection. Posts already on Instagram and the site's post records are kept. A failure is shown in the dialog, and repeated clicks cannot disconnect twice.

    The new `POST /fair-audience/v1/event-dates/{event_date_id}/event-invitations/preview` endpoint returns these counts without sending any mail. Invitation requests with non-integer participant or group IDs are now rejected with a 400 error.

- 91f5928: Remove the Weekly Schedule admin page from Fair Audience Experimental, with its menu entry and its "Weekly schedule" feature toggle. A bookmark to the old page now gets WordPress's standard answer for a page that does not exist, and a stored `weekly-schedule` setting is ignored and dropped the next time the experimental settings are saved. The two REST routes only that page used are gone as well: `POST fair-audience/v1/instagram/upload-blob` and `GET fair-events/v1/weekly-events`. Instagram Posts, Image Templates, the weekly digest and weekly notifications work as before, and no events, participants, settings, media or Instagram records are changed.
- 3470321: These plugins now require WordPress 7.0 or later. Their admin lists (All
  Events, All Participants, By Event, the Fair Form answer screens, Groups,
  Collaborators and Membership Fees) rely on scripts that WordPress only
  provides from 7.0, so on older versions those screens stayed blank. The
  plugins are now built with the latest WordPress editor and admin packages;
  existing blocks and saved content keep working unchanged.

### Patch Changes

- 3a545db: Fix the Budget dropdown in the Create Fee dialog, which only offered "No
  Budget". It now lists the budgets kept in Fair Finance, reloaded each time the
  dialog opens, so a budget added a moment ago can be picked without refreshing
  the page. While budgets load the dialog says so; when there are none, or when
  they cannot be loaded, it says which — a failed load comes with a Retry button
  and the fee can still be created without a budget. The transfer dialog on Fee
  Detail reads budgets the same way, and Fee Detail now shows the budget a fee is
  linked to.

    Sites where Fair Finance was never installed can list and open membership fees
    again: a fee keeps the budget it was linked to, and its budget name is simply
    left empty.

    Creating a transfer from a pending payment on Fee Detail works again: it was
    sent to an address that no longer exists, so the transfer was never created
    and the payment stayed pending. A transfer that cannot be created now says
    why inside the dialog and keeps what was entered. If the transfer is created
    but the payment cannot be marked as paid, the page says so, so the transfer
    is not created a second time.

- 8ad0618: The poll editor's PDF export now ships DOMPurify 3.4.17, the release that
  fixes two published HTML-sanitisation advisories. Poll editing and the
  exported PDF are unchanged.

## 1.3.0

### Minor Changes

- c7071f6: Send a payment reminder to one member from Fee Detail. Each pending payment's row menu now offers **Send Payment Reminder**: a popup names the member, the address the email goes to and the fee, and confirming sends the existing reminder email to that member only. The page then says where the reminder went, the row shows its new "Reminder Sent" date and the payment's audit log records who sent it. Paid and canceled payments cannot be reminded, a member without an email address is explained in the popup, and a failed send says so without recording anything. While one reminder is being sent, a second click and "Send Reminders" are held back.

    For developers: `POST fair-audience/v1/fees/{id}/payments/{pid}/send-reminder` (administrators only) answers 409 `payment_not_pending`, 404 `participant_not_found`, 400 `invalid_recipient_email` and 500 `reminder_send_failed`. A reminder that was sent but could not be recorded answers 200 with `recorded: false`.

### Patch Changes

- f9a4eed: Fix the Groups tab on Manage Event opening onto a "No route was found" error. The tab is now offered only when everything it reads is available: Fair Events Experimental with its ticketing feature on, and this plugin's groups and manage-event extensions features on. A bookmarked link to the tab opens Event Details when it is not. When loading the rules does fail, the tab shows the error with a Retry button instead of "No group rules yet", and no longer reports a change as saved if the list could not be refreshed afterwards. Existing rules are untouched by turning these features off and on.

## 1.2.0

### Minor Changes

- 1246f44: Remove the event photo gallery. The Photos tab of Manage Event, the public gallery page, photo likes and downloads, gallery access links, the "Send Gallery Link" action, the gallery count on Event Participants and the Images/Likes columns of By Event are gone, together with their REST routes. Old `?gallery_key=`, `?event_gallery_id=` and `/event-gallery/{id}` links now answer 410 Gone without checking the token. On upgrade, the gallery relationship, likes and access key tables are dropped; the cleanup can safely repeat and is retried until it succeeds. Media files, photo authors and tags, participant and questionnaire photo uploads, and event promotional images are kept. In fair-audience-experimental the retained photo upload and attribution features move from the `galleries` bundle to a new `photos` bundle, which inherits the stored choice. See DEPLOYMENT.md for backup and rollback steps.

## 1.1.1

### Patch Changes

- 7281a45: Centralize amount and currency formatting behind a shared `FairEventsShared\Money` helper (PHP) and matching `formatMoney`/`formatMoneyInline` helpers (JS), fixing the Fair Audience and Fair Events signup blocks, which previously hardcoded the € symbol regardless of the site's configured currency. A non-EUR site (e.g. PLN, CZK, HUF) now shows its real currency on ticket labels, add-on prices, and the running total — including after ticking an option, which previously reverted to €. EUR output is unchanged everywhere (signup blocks, emails, Timeline, Mollie payloads).
- ab61aba: Fixed a PHP 8.2 dynamic-property deprecation notice that fired on nearly every event-date read (`EventDates::$signup_price`, left over from a partially-reverted merge). Rather than re-declaring the field, finished removing it: the flat per-date "simple pricing" mode and pay-what-you-can sliding scale it powered were already superseded by ticket-type pricing everywhere except the legacy fair-audience Event Signup block, which now prices signups from ticket types only. The `signup_price` column is dropped from the event dates table via migration. Also fixed the same class of deprecation notice on `FairAudienceExperimental\Models\Group::$member_count`, populated by the groups admin list.
- Updated dependencies [7281a45]
- Updated dependencies [84cfda0]
- Updated dependencies [8d196d7]
- Updated dependencies [9ae94d2]
- Updated dependencies [1f9fcc1]
    - fair-events-shared@0.5.0

## 1.1.0

### Minor Changes

- efe9aae: Move the fees, polls, instagram, collaborators, image-templates, timeline, import, and weekly-schedule bundles out of `fair-audience` into the `fair-audience-experimental` companion, gated behind their `Features::is_enabled()` flags. None of these bundles had callers outside fair-audience, so this is the lowest-risk slice of the fair-audience/fair-audience-experimental split (issue #1041). The `fair-audience` top-level admin menu now lands on All Participants instead of the (now-moved) Activity Timeline page.
- 3e34be8: Move the groups and invitations bundles out of `fair-audience` into the `fair-audience-experimental` companion, gated behind their `Features::is_enabled()` flags (issue #1041). `Group`/`GroupParticipant` and their repositories are renamed to `FairAudienceExperimental\…` and now travel with the companion; every core `fair-audience` call site (participant lists, custom mail, payment discount labels, signup pricing, anonymization, the signups-list block) and the `fair-events-experimental` invitation-token controller degrade gracefully via `class_exists()` guards when the companion is inactive.
- e84e6b3: Move the galleries and messaging bundles out of `fair-audience` into the `fair-audience-experimental` companion, gated behind their `Features::is_enabled()` flags (issue #1041). `PhotoParticipant`/`GalleryAccessKey` and `CustomMailMessage`/`ExtraMessage`/`ScheduledMessage` (plus their repositories, controllers, admin pages, media-library hooks, and the scheduled-message cron) are renamed to `FairAudienceExperimental\…` and now travel with the companion; every cross-plugin call site (`fair-events-experimental`'s gallery endpoint, stable `fair-events`' gallery page, `fair-form`'s questionnaire photo tagging, and core `fair-audience`'s email service and anonymization service) degrades gracefully via `class_exists()` guards when the companion is inactive.
- ef647cf: Scaffold the fair-audience-experimental companion plugin: `plugins_loaded` bootstrap with a runtime guard on fair-audience, a `Features` registry (master constant `FAIR_AUDIENCE_EXPERIMENTAL_INTERNAL`) listing the thirteen advanced bundles (fees, polls, galleries, Instagram, groups, collaborators, messaging, image-templates, timeline, import, weekly-schedule, invitations, manage-event-ext), and a Settings page to toggle them. This is the clean-slate step of splitting fair-audience into a lean core plus this companion — feature bundles themselves still live in fair-audience and move out in follow-up changes.
- 8a1195f: Move the manage-event tab extensions (Audience, Groups, Mailings) out of `fair-audience` into the `fair-audience-experimental` companion under the `manage-event-ext` feature flag (issue #1041). The tab bundle's enqueue wiring on fair-events' manage-event page — previously always registered by `fair-audience` — now lives in the companion and only mounts when its `manage-event-ext` feature is enabled, mirroring how `fair-events-experimental` merges its own manage-event extensions.
- 2a3600a: Move the manage-event Audience tab from `fair-audience-experimental` back into core `fair-audience`, so it now renders on the fair-events Manage Event page without the experimental companion plugin active. The Groups and Mailings tabs remain in `fair-audience-experimental` behind the `manage-event-ext` feature flag.

### Patch Changes

- f1985d8: Add e2e coverage for the fair-audience-experimental Features registry (all-bundles-on/off admin page and REST route checks) and wire `dist-archive:fair-audience-experimental` into the root release build, closing out the fair-audience/fair-audience-experimental split (issue #1041).
- 612b9b0: Fix Instagram schedule-image posting failing with an unrecognized-format error after tmpfiles.org stopped serving raw image bytes. `upload_blob()` now stores the PNG directly as a WordPress attachment (tagged `_fair_audience_instagram_temp`, deleted after a successful publish) instead of round-tripping through the third-party host; a new hourly cron sweep cleans up anything left by an abandoned publish (issue #1063).
- Updated dependencies [b007d8a]
- Updated dependencies [612b9b0]
- Updated dependencies [612b9b0]
    - fair-events-shared@0.3.0

## 1.0.0

### Minor Changes

- Initial release — scaffolds the fair-audience-experimental companion plugin: `plugins_loaded` bootstrap with a runtime guard on `fair-audience`, a `Features` registry (master constant `FAIR_AUDIENCE_EXPERIMENTAL_INTERNAL`) listing the thirteen advanced bundles, and a Settings page to toggle them. Feature bundles themselves stay in `fair-audience` for now and move out in follow-up changes.
