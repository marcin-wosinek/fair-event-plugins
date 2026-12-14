# WhatsApp weekly summary links for operators

An operator link opens a plain, public page for one community's event feed:
the **weekly summary for WhatsApp**. It lists the week's public events and
offers **Copy WhatsApp message**, so whoever posts the weekly message in the
community's WhatsApp group or community can review the week, copy the text
and paste it by hand. Opening the page or copying sends nothing anywhere.

The copied text is built by the same Fair Events code as the weekly
notification. Until an organizer words it, it is exactly what an Events
Week View block on the feed's page, showing only that feed, copies for the
same week: the same events, page title, page URL and language.

## Set up a community

Each community is an **event feed** in Fair Events → Event Feeds:

1. Add or edit the community's event feed. Its feed inputs (categories,
   iCal feeds, other Fair Events sites) decide which events are listed.
2. Choose the feed's **page**. The page gives the summary its heading (title
   and link) and, on a Polylang site, its language. It must be published and
   public: not a draft, private or password-protected.
3. Make sure the feed is enabled.
4. In Fair Events → Event notifications, the **WhatsApp** section lists
   every feed with whether its summary is available. Open the feed:
   **Open WhatsApp summary** opens the page for the current week, and
   **Copy link** copies the link to share with the operator. This works
   without the WhatsApp connection and with the WhatsApp bundle off.
5. Optionally, word the message in the same card, under **Message
   wording**, and **Save summary wording**: see
   [Word the message](#word-the-message).
6. To remind the operator on WhatsApp every week, designate them in the
   same feed view, below the summary (needs the WhatsApp bundle). The
   reminder's template button opens this link; see
   [WHATSAPP.md § Sharing reminders](../WHATSAPP.md#sharing-reminders).
   Changing the feed's slug changes the link and pauses its reminder until
   a template with the new link is chosen.

When the summary is unavailable — the feed is disabled, has no page, or
its page is no longer public — the feed view says which, with a link to the
feed in Event Feeds to fix it. The rules are the public page's own. There
is nothing else to configure: change the feed's inputs and the summary
follows.

With a Fair Events older than this plugin's Event notifications section,
the Event Feeds list keeps a **WhatsApp** column with **Open WhatsApp
summary**, and each feed's view a **Weekly summary** section, instead.

## Word the message

Each feed's message can carry the organizer's own wording, saved with
**Save summary wording** in the feed's weekly summary card, apart from
its reminder:

- **Message title** replaces the page title in the message's first
  line and the page's heading. The page link and the week's dates stay.
  Leave it empty to use the page's current title.
- **Agenda link** replaces the page link next to the title, e.g.
  `https://lamutable.es/eventos/`. It must be a full `http://` or
  `https://` address. Leave it empty to use the link of the feed's page.
- **Text above the list of events** and **Text below the list of
  events** are optional plain text; line breaks are kept.
- **Event line** is a one-line template for each event, using
  `{weekday}` (localized short weekday, or a range such as `Fri–Sun` for
  a multi-day event), `{time}` (site-local start time, empty for all-day
  events), `{title}` and `{url}` (the occurrence's own link when it has
  one, else empty). For example, `* *{weekday}, {time}, {title}:* {url}`
  gives a bulleted line with the day, time and title in bold, followed by
  the link. Everything else, WhatsApp markers included, is kept as typed;
  an empty value leaves the punctuation around it, which the operator can
  tidy before copying. Each placeholder is filled in once, so an event
  title that contains `{url}` stays as it is. Any other `{name}` is
  refused with an inline error. Leave it empty for the standard lines
  (`* Tue, 18:00, Title: link`).

The message is then: the first line (title, agenda link and the week's
localized dates), the text above, one line per event in date order and
the text below, separated by blank lines. Empty parts are left out, so a
feed without wording keeps the message it always had. Save, then
**Open WhatsApp summary** to see the result.

The event line needs a Fair Events that passes each event's weekday and
start time. With an older one, the summary keeps the standard lines and
the editor says that Fair Events needs updating.

The wording belongs to that feed only and is saved even while the
summary is unavailable or the WhatsApp feature is off. Clearing every
field restores the default message; clearing the link or the event line
alone restores that part. An editor from before the link and event line
existed saves its fields without touching them. Deleting the feed deletes its
wording. The weekly WhatsApp reminder to the collaborator keeps its own
template and wording.

## Share the link

The link carries the feed's slug in its path:

```text
https://example.com/fair-events-weekly-summary/valencia/
https://example.com/fair-events-weekly-summary/madrid/
https://example.com/fair-events-weekly-summary/barcelona/
```

Without a week, the page shows the current week, as Events Week View does.
Add `week` with an ISO week to open a given week:

```text
https://example.com/fair-events-weekly-summary/valencia/?week=2026-W44
```

On a site with plain permalinks, the same page is at
`https://example.com/?fair_weekly_summary=valencia&week=2026-W44`. The feed
view and the Event Feeds list use whichever form the site uses.

An invalid week (e.g. `2027-W53`, a week 2027 doesn't have) shows the
current week with a note. **Previous week** and **Next week** keep the
feed.

Operators need no WordPress account. Anyone who has the link can open the
page, so share it only with the people who post the summary. The page isn't
linked from anywhere on the site, and search engines are asked not to index
it.

## What the page shows

- The feed's name, the message title (the page's title by default), the
  page's URL, the week's date range and its ISO week.
- The organizer's text above and below the week's events, if any, and the
  events in order, with day and time.
- The WhatsApp message in an editable box. Whoever posts it can make
  one-off changes, such as placing venue wording outside the bold title,
  then **Copy WhatsApp message** copies exactly what the box holds:
  emoji, line breaks and formatting markers included. Edits stay in the
  open page only: reloading, or opening another week, shows the message
  built from the saved wording again.
- After copying, a confirmation. Editing the text again clears it. If the browser blocks the clipboard, the
  page says so and selects the text, so it can be copied with the device's
  own copy command.
- For a week without events, a note. The message then has only its
  heading line, like the calendar's, and the organizer's text, if any.

## What stays private

Only public events are listed, whoever opens the link, including logged-in
organizers: draft and private events never appear. A password-protected
event is listed by its title and link, as WordPress lists it elsewhere, but
its content is never included.

The link shows an "unavailable" page (HTTP 404) instead of a summary, never
another feed's, when:

- no event feed has the slug, or the feed is disabled,
- the feed has no page,
- the feed's page isn't published and public (draft, private, or
  password-protected).

## Implementation

- `src/Frontend/WeeklySummaryPage.php` registers the link's rewrite rule,
  builds links and renders the page.
- `src/Services/WeeklySummary.php` resolves the feed and builds the
  summary with Fair Events' `Notifications\SummaryBuilder`, then applies
  the feed's wording (`WeeklySummary::compose()`).
- `src/Services/SummaryWording.php` stores each feed's wording, agenda link
  and event line in its own
  non-autoloaded option, `fair_events_experimental_summary_wording_{id}`;
  `PUT /fair-events-experimental/v1/whatsapp/reminders/{id}/summary`
  saves it.
- `src/Frontend/weekly-summary.js` keeps the edited text in a per-page
  model and copies it.
- `WeeklySummary::unavailable_reason()` decides whether a feed's link
  opens a summary; the public page and the
  `GET /whatsapp/reminders` list share it.
- `src/Admin/event-notifications-whatsapp/` adds the WhatsApp section and
  feed views to Event notifications (`SummaryPanel.js` opens and copies the
  summary). With an older Fair Events, `src/Admin/sources/SourcesList.js`
  and `src/Admin/source-view/SourceViewApp.js` show it instead.
- Tests: `__tests__/Frontend/WeeklySummaryPageTest.php`,
  `__tests__/Services/SummaryWordingTest.php`,
  `src/Frontend/__tests__/weekly-summary.test.js`,
  `src/Admin/event-notifications-whatsapp/__tests__/WhatsAppFeeds.test.jsx`,
  `src/Admin/sources/__tests__/SourcesList.test.jsx`,
  `src/Admin/source-view/__tests__/SourceViewApp.test.jsx`,
  `src/API/__tests__/WhatsAppReminders.api.spec.js` and
  `e2e/fair-events-experimental-weekly-summary.spec.js` at the repository
  root.
