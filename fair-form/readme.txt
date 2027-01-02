=== Fair Form ===
Contributors: marcinwosinek
Tags: form, events, fair
Requires at least: 7.0
Tested up to: 7.2
Requires PHP: 8.0
Stable tag: 1.9.0
License: Private
License URI: https://fair-event-plugins.com

Form blocks and answer data layer for Fair Event Plugins.

== Description ==

Fair Form provides the form block family (`fair-form*`) and the questionnaire answer storage layer for Fair Event Plugins.

== Frequently Asked Questions ==

= How can site tools and AI assistants discover this plugin's blocks? =

Every release ships `block-docs/index.json` in the plugin folder. It lists each block the plugin supplies (its blocks use the `fair-audience/` namespace; the index records Fair Form as their owner), with its block.json, a usage guide, and serialized examples that match this release. To check which blocks are registered on a particular site, use the authenticated WordPress endpoint `/wp-json/wp/v2/block-types` (it requires the `edit_posts` capability). `block-docs/README.md` explains the difference between shipped, registered, and insertable blocks.

== Changelog ==

## 1.9.0

### Minor Changes

- 14a1df6: Form submissions and registrations now follow the same rules for finding and creating participants. A form that collects only an email address no longer guesses a name: the participant has none, organizers see the email instead, and the name is filled in when that person registers for an event. Submitting a form never changes a known participant. Someone who is already subscribed and ticks the mailing checkbox gets a link to manage their subscription. A submission is kept even when the participant can't be created. Update both plugins: with an older Fair Audience, Fair Form stores answers without a participant.
- 70524cc: Deleting or anonymizing a participant now also removes the link to them from registrations, tickets, form responses, payments and finance entries, and nothing links those records again. Amounts stay as they are. When deleting, you can choose to erase the linked form responses. If a plugin is switched off or was removed, its part waits and finishes when it returns: open Data cleanup on the participants list to see what is pending and try again. Update all Fair Event plugins together.

### Patch Changes

- 4fe6c5d: Check and store answers from the Audience Signup block with Fair Form's rules. An impossible date is now rejected before anyone is registered, and line breaks in long answers become spaces, as in Fair Form. When answers can't be stored, Fair Form and Audience Signup now say so instead of reporting success, nothing is stored in part, and trying again stores the answers once. A new subscriber still gets one confirmation email after the retry. Questions without text are no longer shown in the Audience Signup block. Answers sent by several people at the same moment are no longer lost.
- f6f1284: Deleting a cancelled ticket now saves the ticket, its activities, its form answers and its participants together. If any part fails, nothing changes and you can try again. If the connection drops while a ticket is being deleted, trying again succeeds instead of showing an error. Update both Fair Events and Fair Audience: Fair Audience explains when Fair Events needs an update before tickets can be deleted.
- 004fce8: Erase a person's form answers when they delete their data. Deleting personal data from the subscription page now removes the answers of every linked form response, not only the responses. If something can't be deleted, the page says so and the person can try again. The confirmation also says that files uploaded with the answers are kept. Deleting a single response no longer leaves its answers behind when the deletion fails.

## 1.8.6

### Patch Changes

- 6ad7b50: Fair Finance and Fair Form now check and save their feature settings through the same shared code. Stored preferences, `wp-config.php` constants and filters stay separate for each plugin and work as before.
- Updated dependencies [6ad7b50]
    - fair-events-shared@0.9.5

## 1.8.5

### Patch Changes

- 5308706: Fair Finance and Fair Form now choose between WordPress.org language packs and their shipped script translations through one shared helper. Language packs stay the default; the existing option, `wp-config.php` constants and filter still decide when the bundled translations are used.
- 0f7ccc1: The Mailing Signup blocks in Fair Audience and Fair Form now share their category preferences settings and the category checkboxes on the public form. Saved blocks, including those saved under the older Fair Form block names, keep their settings, and both forms submit and confirm signups as before.
- Updated dependencies [5308706]
- Updated dependencies [0f7ccc1]
- Updated dependencies [bc3ae3a]
    - fair-events-shared@0.9.4

## 1.8.4

### Patch Changes

- ddc9b4c: The Select One and Multiselect questions now share one public renderer with the other question types. Saved forms open and submit exactly as before: labels, question keys, required settings, typed and category-based choices, and the message shown when a category has no choices are unchanged.
- 65475cd: Add site-wide blocks to Event Signup: under Fair Events → Settings → Event Signup, administrators can add text and Fair Form questions (for example a phone number) once, and every signup form on the site shows them before its own content. Shared questions keep their answers separate from an event's own question with the same key.
- 6fb60c0: Declare compatibility with WordPress 7.2 in the "Tested up to" headers.
- Updated dependencies [ccf96e2]
    - fair-events-shared@0.9.3

## 1.8.3

### Patch Changes

- de9bbda: The Fair Form block's Event selector shows event names as readable text, instead of HTML codes such as `&nbsp;`, `&amp;` or `&quot;`. Dates, times, the selected event and saved forms are unchanged, and event names that look like HTML are shown as text.
- 0a38f40: Event names show readable text wherever they appear, instead of HTML codes such as `&nbsp;`, `&amp;` or `&#8220;`. This covers transaction descriptions on the Payments Connector Transactions list and detail screens, including existing transactions, which are not rewritten. It also covers event names in the admin lists, calendars, selectors and dialogs of every Fair plugin, Fair Audience email subjects, the payment description shown at Mollie checkout, structured event data (JSON-LD), the experimental iCal source export and timeline, and the weekly summary page and email. Event names that look like HTML are shown as text and are never interpreted as markup.
- d97b732: Give every plugin email the same design. Booking confirmations, payment failures, invitations, form notifications, weekly event emails and payment notifications now share one layout that fits phone screens: long event names, links and answers wrap instead of making the email wider than the screen. Standalone Fair Events payment-failure emails now use the red failure header. Message content, subjects, recipients and links are unchanged.
- Updated dependencies [0a38f40]
    - fair-events-shared@0.9.1

## 1.8.2

### Patch Changes

- 157fb06: The Date, Date & Time, Email and Short Text questions now share one editor and one public renderer. Saved forms open and submit exactly as before: question keys, required settings, placeholders, labels and each input's own validation are unchanged.
- c49a950: Fair plugins now always use the newest copy of the Fair Event Plugins shared library that any active Fair plugin bundles, whatever order the plugins load in. Before, one outdated Fair plugin could quietly break features of the others. An example is Meetup "From URL" imports in Fair Events that filled in no date or time.

    Administrators who can update plugins now see a warning on the Plugins screen and on Fair plugin screens. It names every active Fair plugin that bundles an outdated copy, and it clears once those plugins are updated or deactivated. Fair Timetable 0.8.0 and earlier load their copy early on admin screens, before the newest copy can be chosen. While such a release is active, the updated Fair plugins pause on admin screens instead of running with mismatched code, and an error notice names the plugin to update.

- 8d78e04: Questionnaire answers in Fair Form and Fair Audience emails, and the admin notification for a new form submission, now render through one shared implementation. The emails look and read exactly as before: selections stay comma-separated, uploaded files link to their attachment, and an upload that can no longer be found is still left out.
- Updated dependencies [ec28559]
- Updated dependencies [f483b31]
- Updated dependencies [8d78e04]
- Updated dependencies [3a06a5b]
    - fair-events-shared@0.9.0

## 1.8.1

### Patch Changes

- 5502f19: Recognize Momoyoga event links in **From URL**. Momoyoga pages load their details with JavaScript, so a lookup used to find only the title. It now also fills the start and end date and time and the venue name from Momoyoga's public event data, converted to the site's timezone. Every value stays editable, and the link is kept as the event's external link. When Momoyoga's data can't be read, the page title is still filled and the missing fields are left for you to complete. Fair Form's link preview reads Momoyoga dates the same way.

    When a looked-up page gives no start date, **Quick Add Event** no longer leaves its 10:00–12:00 default times in place, where they could pass for imported values. The calendar day you picked stays, and any times you had already entered are kept.

- 678ee59: Prefill Oona events in “From URL”: the page's own event, published as the main entity of its schema.org WebPage, now supplies the title, start and end times (converted to the site timezone) and venue name. Lookups prefer the event that matches the page URL over related events listed on the same page. When a page lists several sessions, the title and venue are still filled but the date and times are left for you to enter, rather than merging the sessions into one long event. Times published without a timezone are no longer guessed.
- 88e5777: Feature flags in Fair Events, Fair Payments Connector, and Fair Form now resolve through one shared implementation. Settings, `wp-config.php` constants, and filters keep working exactly as before.
- Updated dependencies [3fb6f61]
- Updated dependencies [5502f19]
- Updated dependencies [678ee59]
- Updated dependencies [88e5777]
    - fair-events-shared@0.8.0

## 1.8.0

### Minor Changes

- 1100da4: Fair Form's blocks are now registered under Fair Form's own name: `fair-form/fair-form`, `fair-form/fair-form-email` and so on, instead of `fair-audience/…`. Their attributes, form IDs, question keys and stored answers are unchanged.

    - After the update, Fair Form renames the blocks in saved content — posts, pages, drafts, revisions, synced patterns and templates — a few posts per page load until every post is done. It leaves posts that still contain the removed Fair Audience Event Signup block alone.
    - The old names stay registered and hidden from the inserter, so content that still uses them renders as before. This includes imported content, restored backups and theme files. When such a form is opened in the editor, it switches to the new names, and the next save stores them.
    - Migrated forms get a `wp-block-fair-form-fair-form…` class on their wrapper instead of `wp-block-fair-audience-fair-form…`. Update any custom CSS that targets the old class.

- b5d3df0: Select One and Multiselect questions can take their choices from your post categories: all categories, or every subcategory of one category. The choices follow categories as you add, rename or remove them, in standalone forms and in Event Signup questions. Earlier answers keep the category name the visitor picked, and options you typed in before are kept when you switch.

### Patch Changes

- 3024913: Admin lists use the latest WordPress DataViews release. Bulk actions now appear in the table header, with a labeled action menu on small screens, and item counts follow the site language's number format.
- 1f197d1: Adding questionnaire respondents to a group now lists everyone who will be added, says up front which responses are left out and that existing members are skipped, and reports who was added, who was skipped and who could not be added with the reason. Only the participants that failed stay in the popup for another try, against the same group, so retrying after creating a new group no longer creates a second one. The popup can't be closed while it's working, and the result appears next to the button once everything has gone through.
- d1d2f1f: Admin screens no longer log "Using null as an array offset is deprecated" warnings on PHP 8.5. The hidden participant and form-response pages keep their titles and access rules.
- Updated dependencies [5bc7dde]
    - fair-events-shared@0.7.1

## 1.7.0

### Minor Changes

- 68ef130: Each plugin now ships documentation of its blocks in `block-docs/`, matched
  to the release: `index.json` lists every block the plugin supplies, with its
  owning plugin, block.json, status, and when it is registered, and each block
  has a usage guide and serialized examples that open in the editor without
  validation errors. Site tooling and AI assistants can read these files from
  the installed plugin and compare them with the blocks a site reports through
  WordPress's authenticated `/wp/v2/block-types` endpoint.

### Patch Changes

- 300e901: Confirmations for deleting a registration, deleting an event, changing an event's publication and deleting a Mail History record now stay open until the request succeeds. While it runs they cannot be dismissed or confirmed twice, and a failure is shown inside the dialog so you can retry or cancel. Their titles, and those for ending a series and deleting a form submission, name the registration, event, series, record or submission they act on.
- 79f6ea4: Fair Form's blocks are now translated on sites running in German, Spanish, French or Polish: the block editor controls, block titles and descriptions, the public form's messages (including the required, email, phone, web address, date and file size checks) and the "Yes"/"No" answers in copied submissions. Their text still belonged to Fair Audience's translations, so it stayed in English. It now uses Fair Form's own translations, with the existing ones carried over. Wording is unchanged, and saved forms keep working as before.

    With **Bundled translations** on (**Settings → Fair Event Plugins**), the blocks' JavaScript now uses the translation files shipped with the plugin too; before, only the PHP text did.

- d8f427a: Remove photo authors, photo tags and the participant photo upload page. The media library no longer shows the Photo Author and tag fields, the Photo Author column and filters, the bulk upload author and tag selectors, or the "Set Photo Author" bulk action, and new uploads are no longer attributed or tagged. The Collaborators page drops its photo count column, and the Photos bundle is gone from the experimental settings; a `FAIR_AUDIENCE_EXPERIMENTAL_FEATURE_PHOTOS` constant no longer has any effect. The custom mail and event mailing editors no longer offer "Insert photo upload link". Old "Upload photos" links answer 410 Gone without checking the token or accepting files, and a photo upload link in a saved message is left out when the message is sent. File questions in Fair Form and in event signup still store the upload as a media attachment, without recording the uploader as its author. On upgrade, the photo author/tag records, the bulk upload preferences and the stored Photos choice are deleted; media files, participants and events are kept, and the cleanup can safely repeat and is retried until it succeeds. Update fair-audience-experimental first. See DEPLOYMENT.md for backup and rollback steps.
- 50eb542: Submission details open again when a submission has Date or Date & Time
  answers. Dates show the submitted calendar day and Date & Time answers the
  submitted site time, matching the questionnaire responses view.
- e392a92: Changing a submission's event no longer opens a browser alert when the save
  fails: the error appears next to the event field, the chosen event stays
  selected so the change can be retried, and Save and Cancel wait while the
  change is being saved.
- Updated dependencies [f32a184]
- Updated dependencies [21cf6c7]
- Updated dependencies [79f6ea4]
- Updated dependencies [d6adc05]
- Updated dependencies [f95eda6]
- Updated dependencies [157e1ea]
- Updated dependencies [b05c7e3]
    - fair-events-shared@0.7.0

## 1.6.0

### Minor Changes

- 9a33383: Deleting a submission from **All Answers** or **Questionnaire Responses** now asks for confirmation in the same in-page dialog instead of the browser's own confirmation box. The dialog names the respondent (or "Anonymous respondent"), the form, the submission date and its ID, so repeated submissions stay distinguishable, and says that the participant, other submissions and uploaded files are kept. A failed deletion is reported inside the dialog and can be retried, and a confirmed deletion cannot be sent twice.

    The event-assignment editor on **All Answers** now shows which submission it edits. A failed save is reported inside the dialog and keeps the chosen event for a retry, and if the list of events cannot be loaded the current assignment is kept and the list can be reloaded.

- aaafc87: The Form Submission view now shows which form a submission came from and
  the page it was sent from. The heading uses the form's title when one was
  set, and the page links to its public address when the page is published.
  Untitled forms show their form identifier, and older submissions without
  form details show "Legacy (no form id)".

    The Form column on All Answers is now shown by default and uses the same
    form names, instead of the same generic label for every submission.

- 3470321: These plugins now require WordPress 7.0 or later. Their admin lists (All
  Events, All Participants, By Event, the Fair Form answer screens, Groups,
  Collaborators and Membership Fees) rely on scripts that WordPress only
  provides from 7.0, so on older versions those screens stayed blank. The
  plugins are now built with the latest WordPress editor and admin packages;
  existing blocks and saved content keep working unchanged.

## 1.5.0

### Minor Changes

- 98c6e65: Fair Form answers collected during a ticket signup now belong to a specific ticket: the purchase's first ticket, since the signup form still collects one set of answers. A second purchase by the same person keeps its own answers instead of replacing the first one's. The "Edit ticket" popup shows the answers of that ticket, the Event Participants list shows each ticket's answers under that ticket, and the signup export names the ticket each answer set belongs to. Answers collected before this change are attached to the first ticket of the person's earliest purchase for that date and flagged for review; answers with no matching ticket, or whose ticket is removed, stay with the person and are flagged for review too. Standalone Fair Form submissions are unchanged.

### Patch Changes

- 78727b4: Pages with the Mailing Signup, Fair Form, or Simple Payment block load much less JavaScript. These blocks no longer load the block editor's component library for visitors. The forms and the payment button work as before.

## 1.4.4

### Patch Changes

- 1246f44: Remove the event photo gallery. The Photos tab of Manage Event, the public gallery page, photo likes and downloads, gallery access links, the "Send Gallery Link" action, the gallery count on Event Participants and the Images/Likes columns of By Event are gone, together with their REST routes. Old `?gallery_key=`, `?event_gallery_id=` and `/event-gallery/{id}` links now answer 410 Gone without checking the token. On upgrade, the gallery relationship, likes and access key tables are dropped; the cleanup can safely repeat and is retried until it succeeds. Media files, photo authors and tags, participant and questionnaire photo uploads, and event promotional images are kept. In fair-audience-experimental the retained photo upload and attribution features move from the `galleries` bundle to a new `photos` bundle, which inherits the stored choice. See DEPLOYMENT.md for backup and rollback steps.

## 1.4.3

### Patch Changes

- 0ffebaf: Remove unavailable ticket types from Conditional Section conditions after they load successfully in the editor.
- Updated dependencies [a96d4f1]
    - fair-events-shared@0.6.1

## 1.4.2

### Patch Changes

- 9070a19: Bulk Questionnaire Responses export now embeds photo answers as Markdown images and shows a working link for other file uploads, matching the single-response export, instead of a bare attachment ID. CSV and "one line per person" formats now show the file's URL instead of the raw ID, and the on-page table links file-upload answers directly.

## 1.4.1

### Patch Changes

- abaa3be: Give questionnaire responses' Markdown export a readable submission heading, a long-format "Submission date" label, and blank lines between every field, instead of a raw timestamp mixed in with the answers.

## 1.4.0

### Minor Changes

- 4b9d893: Add "Date" and "Date & Time" question blocks (mirroring the email/phone/url questions) that render the browser's native date/date-time picker on the frontend. Values are validated server-side as real, well-formed dates and rejected with the same error conventions as other typed fields; datetime answers are stored as site-local time. Stored answers render as localized, human-readable dates in the submission-detail and questionnaire-responses admin views. Also adds the new question types to Event Signup's block inserter (fair-audience and fair-events) and their shared validation (fair-events-shared).
- 4ec1056: Add a URL question block (mirrors the email question) that renders a mobile-friendly text input on the frontend, normalizes bare domains to `https://`, and rejects non-web values server-side. Stored answers render as links in the submission-detail and questionnaire-responses admin views. Also fixes the url and email questions never appearing in the block inserter inside Event Signup (fair-audience and fair-events), and extracts the question-block allow-list into fair-events-shared so fair-form-conditional stays in sync.
- 7932bb2: Add an opt-in "read event details from the linked page" setting to the URL question, off by default. When enabled, the submitted address is looked up as soon as the visitor leaves the field, and any structured event data it publishes (schema.org markup, falling back to social-sharing metadata or the page title) is shown live in an info bubble beneath the field, marked as read from the page. Nothing is stored — an unreachable page, a non-HTML response, or a page with no usable data simply shows no bubble. The fetch/parse logic that powers this also moves into a shared `AbstractUrlLookupController` (fair-events-shared) that fair-events' own admin lookup now extends instead of duplicating.

### Patch Changes

- Updated dependencies [4b9d893]
- Updated dependencies [4ec1056]
- Updated dependencies [49f2e0a]
- Updated dependencies [aeda159]
- Updated dependencies [f64745d]
- Updated dependencies [7932bb2]
    - fair-events-shared@0.6.0

## 1.3.0

### Minor Changes

- 3e696d0: Move the "Bundled translations" toggle out of each plugin's own settings screen into a single shared **Settings → Fair Event Plugins** screen that lists one row per active plugin. Previously saved values keep working unchanged. fair-audience and fair-payments-connector lose their Features tab (bundled-translations was its only entry); fair-timetable loses its whole Settings page; fair-platform loses its Features submenu. fair-events keeps its Features tab for the Ticketing bundle. The experimental companion plugins (fair-events-experimental, fair-audience-experimental, fair-payments-connector-experimental) now always load their bundled translation files instead of waiting on a WordPress.org language pack that will never exist for them.
- 84cfda0: The Conditional Section block, when nested inside a signup form, can now show or hide its contents based on the visitor's selected ticket type (in addition to the existing question and event-option sources) — pick one or more ticket types and an "is selected" / "is not selected" operator, and the section reacts live as the visitor changes their selection. Also fixes the Conditional Section's "Event option" condition source, which failed to appear when nested inside the unified Event Signup block (it only recognized the older, hidden legacy block).

### Patch Changes

- 183d8a2: Fix the Fair Form block's "Notification Email" so it fires on every submission, not just ones where the form collects the submitter's email address and the audience-tracking plugin is active. The notification now has its own mail path in fair-form and no longer depends on fair-audience being installed.

    Note: the recipient is now resolved from the block's attributes in the page's own content. A Fair Form block placed outside a page/post's content — for example in a full-site-editing template or template part, a widget area, or a non-synced pattern used that way — will not receive notifications. Previously this worked because the recipient was carried on the rendered block markup. If you rely on a Fair Form block in a template or template part, move it into page/post content until this is addressed in a follow-up.

- 8d196d7: Fix the Fair Form block failing to assign a form id on plain-HTTP sites (common for self-hosted staging), where `crypto.randomUUID()` is unavailable outside a secure context. The block now falls back to `crypto.getRandomValues()` when generating its id.
- 22a339f: Fix question fields (short text, phone, consent, conditional section, etc.) not being insertable into the Event Signup block's Form content area.
- 1f9fcc1: Fix long-answer question fields rendering collapsed to a single line instead of sizing to fit their content. A long-text question nested inside a Conditional Section stayed collapsed until the respondent typed in it, because the auto-grow behavior ran on hidden textareas (always 0 height) and never re-ran once the section was revealed. Long-text fields also had no styling at all outside the plain Fair Form block (e.g. in the Event Signup blocks), and could grow without limit; they now cap at roughly 12 lines and scroll internally beyond that.
- afa93d5: Derive the phone question's placeholder example from the site's timezone instead of always showing a German example — a Madrid-configured site now shows a Spanish example, a Brussels one a Belgian example, and so on across eleven countries, falling back to the German example on unmapped timezones. An explicit placeholder set on the block still always wins.
- Updated dependencies [7281a45]
- Updated dependencies [84cfda0]
- Updated dependencies [8d196d7]
- Updated dependencies [9ae94d2]
- Updated dependencies [1f9fcc1]
    - fair-events-shared@0.5.0

## 1.2.0

### Minor Changes

- a7c09e1: Standardize the Fair Form block's button on core Button block styles so it inherits the active theme like other blocks.

    Focus the per-form Questionnaire Responses table on standalone forms: participant columns, the "Add participants to group" button, and the export column picker now only appear when a loaded response actually carries a participant link, and the submission date is a clickable primary column that opens the submission detail page.

### Patch Changes

- Updated dependencies [a7c09e1]
    - fair-events-shared@0.4.0

## 1.1.0

### Minor Changes

- 4bc27cb: Add a consent checkbox question block so form authors can require visitors to accept terms and conditions before submitting.

### Patch Changes

- e84e6b3: Move the galleries and messaging bundles out of `fair-audience` into the `fair-audience-experimental` companion, gated behind their `Features::is_enabled()` flags (issue #1041). `PhotoParticipant`/`GalleryAccessKey` and `CustomMailMessage`/`ExtraMessage`/`ScheduledMessage` (plus their repositories, controllers, admin pages, media-library hooks, and the scheduled-message cron) are renamed to `FairAudienceExperimental\…` and now travel with the companion; every cross-plugin call site (`fair-events-experimental`'s gallery endpoint, stable `fair-events`' gallery page, `fair-form`'s questionnaire photo tagging, and core `fair-audience`'s email service and anonymization service) degrades gracefully via `class_exists()` guards when the companion is inactive.
- 0858018: Expand the question label field in form question blocks into a full-width, resizable textarea so long or multiline questions no longer get cropped in the editor.
- 612b9b0: Fix the consent checkbox block being registered but not insertable: add it to the allowed-blocks lists of fair-form, fair-form-conditional, and fair-audience's event-signup block.
- 612b9b0: Fix long-text answer textareas overflowing their container due to content-box sizing, and make them auto-expand to fit longer answers instead of requiring manual resizing.
- b5f328b: Fix the Answers Overview admin page rendering blank. It imported `ToggleGroupControl`/`ToggleGroupControlOption` from `@wordpress/components` under their stable names, which some WordPress versions only expose under the experimental aliases, crashing the whole React tree. The DataViews table also needed its columns listed explicitly via `view.fields`, which is required in the installed `@wordpress/dataviews` version.
- 99fd4ff: Replace the separate "Export CSV" and "Copy Markdown" buttons on the Questionnaire Responses admin page with a single "Export" button that opens a popup letting you choose columns (all or handpicked) and format (Markdown, CSV, or one line per person) before copying to clipboard or downloading the CSV.
- Updated dependencies [b007d8a]
- Updated dependencies [612b9b0]
- Updated dependencies [612b9b0]
    - fair-events-shared@0.3.0

## 1.0.0

### Major Changes

- 178d4b5: Make fair-form an empty canvas: remove hardcoded First Name / Last Name / Email / Keep Informed fields from the block; add fair-form-email field block with built-in validation; decouple submissions from fair-audience (participant_id is now nullable, submissions succeed without fair-audience active).

### Minor Changes

- c60efeb: Add grouped answer navigation: a new Answers Overview admin page with a grouping selector (by page / event / form) backed by a `GET /fair-form/v1/questionnaire-responses/grouped` endpoint. Each row links to the filtered responses list. The Fair Form top-level menu now lands on the overview; the flat "All Answers" list moves to a submenu. Event picking in Form Answers and Submission Detail now uses grouped-by-event data instead of the fair-audience soft-dependency.
- fd01f40: Initial scaffold: plugin bootstrap, PSR-4 autoloading (`FairForm` namespace), feature-flag registry, and build pipeline wired up in the monorepo.
- a4ad331: Add stable `formId` UUID and `formTitle` attributes to the Fair Form block. The UUID is minted on first insert and regenerated on paste/duplicate collision. Both values are persisted in a new `form_id` / `form_title` column on the submissions table, enabling "by form" grouping in a future release. Existing submissions land in a legacy bucket (NULL form_id).
- 5043462: Move fair-form blocks and questionnaire data layer from fair-audience into fair-form. Block names (fair-audience/fair-form*) and table names (fair*audience_questionnaire\*\*) are unchanged for backward compatibility. fair-audience degrades gracefully when fair-form is absent via class_exists guards.
- 44dd064: Move form answer admin pages (Form Answers, Questionnaire Responses, Submission Detail) from fair-audience into fair-form. The pages now appear under a new Fair Form admin menu. Cross-plugin links to fair-audience (participant detail, by-event back-link, event picker) are preserved as soft dependencies pending Phase 2.

## 0.1.0

### Minor Changes

- Initial scaffold: plugin bootstrap, PSR-4 autoloading, build pipeline.
