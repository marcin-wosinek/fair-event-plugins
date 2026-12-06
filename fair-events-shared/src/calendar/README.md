# Shared admin month calendar

One implementation of the month calendar used by:

- **Event administration** — `fair-events/src/Admin/calendar/CalendarApp.js`
  (Fair Events → Calendar).
- **Event feed previews** —
  `fair-events-experimental/src/Admin/source-view/SourceViewApp.js`
  (Fair Events → Event Feeds → View).

The shared code renders the calendar and does the date arithmetic. Each page
owns its URL state, its requests and everything around the calendar (filters,
notices, feed details, legends).

## Contract

Components are plain presentation: they read no plugin globals and call no
`__()`. Consumers pass every setting and every translated string, so each
plugin's strings live in its own text domain.

| Export              | Props / signature                                                                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CalendarHeader`    | `currentDate`, `onPrevMonth`, `onNextMonth`, `onToday`, `onAddEvent?`, `groupNavigation?`, `labels`, `locale?`                                                                                                 |
| `CalendarGrid`      | `currentDate`, `events`, `startOfWeek` (0–6, default 1), `onAddEvent?`, `onSelectDate?`, `manageEventUrl?`, `forceGrid?`, `showEmptyMessage?`, `collapsePastDays?`, `revealHiddenEvents?`, `labels`, `locale?` |
| `DayCell`           | Rendered by `CalendarGrid`; exported for tests.                                                                                                                                                                |
| `month.js`          | `startOfMonth`, `addMonths`, `formatMonthParam`, `parseMonthParam`, `getCalendarDays`, `getVisibleRange`                                                                                                       |
| `eventLinks.js`     | `getEventLinkType`, `getLinkTypeIcon`, `getEventDateId`, `getEventUrl`                                                                                                                                         |
| `resolveIntlLocale` | WordPress locale (`es_ES`, `de_DE_formal`) → supported Intl tag; falls back to the language, then `en-US`                                                                                                      |

`labels` holds `previous`, `today`, `next`, `addEvent`, `untitled`,
`openDestination`, `noEvents`, `pastEvents` (strings; `pastEvents` is needed
only with `collapsePastDays`), `more( count )` (returns the
`_n()`-formatted "+N more" text) and, with `revealHiddenEvents`,
`showMore( count, date )` (the "+N more" button's accessible name, given the
hidden count and the formatted full date). With `onSelectDate`, it also
holds `addEventOn( date )` (the empty-day button's accessible name, given
the formatted full date).

- **`locale`**: the Intl tag from `resolveIntlLocale( determine_locale() )`
  for the month title, weekday headers and agenda month names, so they
  follow the user's wp-admin language rather than the browser's (#2523).
  Without it the browser language is used. Column order still comes from
  `startOfWeek`.
- **Creation actions** appear only when `onAddEvent` is passed: the header's
  Add event button and each day's "+" button.
- **`groupNavigation`**: the month controls sit beside the title instead
  of at the far end, Today is secondary like Previous and Next, and Today is
  disabled (still focusable) while the current month is shown. Pages that
  put their creation action elsewhere use it; without it the header is
  unchanged.
- **`onSelectDate`**: each empty day of the displayed month becomes one
  button covering the cell, named `labels.addEventOn( fullDate )`, that
  calls `onSelectDate( date )` for pointer, touch and keyboard alike. It
  replaces that cell's "+" button; days with events and adjacent-month days
  keep theirs. A consumer that opens a dialog from it returns focus to it
  on close; `Modal` can't when the dialog's first field takes focus before
  it records the trigger, as in the admin Quick Add.
- **Event links:** with `manageEventUrl`, local events link to their
  management page; without it, every event links to its own `url`. Events
  with a `url` also get a destination button, which opens external pages in
  a new tab with `noopener noreferrer`.
- **Untitled events** show `labels.untitled`.
- **Crowded days:** every event is in the DOM. Grid mode clamps to
  `MAX_VISIBLE_EVENTS` rows with CSS and shows "+N more"; the mobile agenda
  (≤600px) lists every event.
- **`revealHiddenEvents`**: "+N more" becomes a button that opens a
  date-titled `Modal` listing the hidden events with the same rows (links,
  destination buttons, read-only entries). The count and the list come from
  the same day events the consumer passed, so they respect its filter.
  Focus returns to the button when the dialog closes. Without it, "+N more"
  stays plain text.
- **Empty months:** the mobile agenda shows `labels.noEvents` only when
  `showEmptyMessage` is set. Pass it only after a successful load, so a
  failed or pending request is never reported as an empty month.
- **`collapsePastDays`**: in the mobile agenda of the current month, days
  before today that have events move into a collapsed native `<details>`
  disclosure labelled `labels.pastEvents`. Today's events, including earlier
  ones, stay visible. It is omitted when there are no past days, and has no
  effect in grid mode, other months or with `forceGrid`. The grid remounts
  after each load, so the disclosure starts collapsed for every month or
  filter change.
- **`forceGrid`** keeps the dated grid on mobile and suppresses the agenda
  empty message — for a page that shows its own empty-results message.

Styles: import `fair-events-shared/src/calendar/style.css` from the page's
entry point. The rules assume the calendar sits in a `Card`, with
`fair-events-calendar-card-body` on the `CardBody`.

## Intentional differences

| Behaviour                 | Administration                                                                                                  | Feed preview                                       |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Creation actions          | Add event beside the page heading, empty-day buttons, "+" on other days, quick-create modal                     | None                                               |
| Month controls            | Beside the title, all secondary; Today disabled in the current month                                            | Previous, Today (primary), Next at the end         |
| Mobile layout             | Agenda with a "Show month grid" toggle; dated grid for empty months                                             | Agenda                                             |
| Event title link          | Manage-event page for local events; event URL otherwise                                                         | Event URL (feeds include external events)          |
| Category filter           | Yes, in the URL with the month (#1850)                                                                          | No                                                 |
| Empty months and gaps     | Message above a dated grid from a three-month lookahead (#2654)                                                 | Agenda empty message                               |
| Requests                  | `/fair-events/v1/events`, 500 per page until a short page, plus a separate lookahead over the next three months | `/fair-events/v1/sources/{slug}/json`, one request |
| "+N more" (grid)          | Opens a dialog listing the hidden events (#2550)                                                                | Plain text                                         |
| Past days (mobile agenda) | Collapsed "Past events" disclosure in the current month (#2446)                                                 | All days listed                                    |
| Legend                    | Link-type legend below the grid                                                                                 | None                                               |
| Around the calendar       | Success notice after creating an event                                                                          | Feed details, feed URLs, edit modal, back link     |

Both pages keep the month in the `month` URL parameter (preserving unrelated
parameters), push a history entry per navigation, restore the month on
Back/Forward, and ignore responses to superseded requests.
