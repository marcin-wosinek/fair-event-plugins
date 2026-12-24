# Shared admin table

One presentation pattern for the admin lists that show items with actions.

This folder holds the shared look and a few small components: the table
(#2205, rolled out in #2206–#2209) and the header, toolbar and pagination
around it (#2210). Four lists show their rows with
[DataViews](#dataviews-conventions) and keep parts from here:

- **Event Notifications**
  (`fair-events/src/Admin/event-notifications/NotificationList.js`, #2829)
  keeps the header, toolbar and pagination, because its view is in the URL.
- **Event Feeds** (`fair-events-experimental/src/Admin/sources/SourcesList.js`,
  #2830) keeps the header, result count, messages and status labels.
- **Finance Entries** (`fair-finance/src/Admin/entries/EntriesApp.js`, #2827)
  keeps the header and toolbar, whose filters its chart and export share.
- **Transactions**
  (`fair-payments-connector/src/Admin/transactions/TransactionsApp.js`, #2828)
  keeps the header, toolbar and messages.

The shared code only renders. Each page keeps its own requests, filters,
pagination state, permissions, confirmations and mutations. There is no
column schema or data-grid abstraction: a page writes its own `thead` and
`tbody` with the cells below.

## Using it

```javascript
import {
	AdminTable,
	AdminTableHeaderCell,
	AdminTableCell,
	ItemIdentity,
	StatusLabel,
	RowActions,
	TableMessage,
	ListHeader,
	ListToolbar,
	ListToolbarField,
	MoreFiltersToggle,
	MoreFiltersPanel,
	ResultCount,
	AppliedFilters,
	SelectionSummary,
	ListPagination,
	pageRange,
} from 'fair-events-shared/src/admin-table/index.js';
import 'fair-events-shared/src/admin-table/style.css';
```

Import the module directly, not the package root, and import `style.css`
from the page's own entry point. When two entries of one plugin import it,
wp-scripts puts it in the first entry's `style-index.css` only; give the
other entry its own copy with a query, e.g.
`import 'fair-events-shared/src/admin-table/style.css?event-notifications';`. Every rule is scoped to `.fair-admin-table` or
`.fair-admin-list-*`, so the stylesheet changes no screen that doesn't use
these components.

Components read no plugin globals and call no `__()`. Pass every string
already translated in the consuming plugin's text domain, as the
[shared calendar](../calendar/README.md) does.

## Components

| Export                 | Props                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `AdminTable`           | `caption` (accessible table name, visually hidden), `className`, `children` (`thead`, `tbody`) |
| `AdminTableHeaderCell` | `variant`, `children` — renders `<th scope="col">`                                          |
| `AdminTableCell`       | `label` (column header text, shown on mobile), `variant`, `children`                         |
| `ItemIdentity`         | `title`, `fallback`, `href`, `onClick`, `meta`, `children`                                  |
| `StatusLabel`          | `tone` (`success`, `warning`, `error`, `info`, `neutral`), `children`                       |
| `RowActions`           | `primary`, `secondary`, `moreLabel`                                                         |
| `TableMessage`         | `status` (`loading`, `empty`, `no-results`, `error`), `children`, `onRetry`/`retryLabel`, `onClear`/`clearLabel`, `actions` (empty only) |
| `ListHeader`           | `title`, `actions`, `ref` (to the heading, `tabIndex={ -1 }`)                                 |
| `ListToolbar`          | `selection`, `children` (fields), `actions`, `count`, `panel`                                 |
| `ListToolbarField`     | `wide` (search), `children`                                                                   |
| `MoreFiltersToggle`    | `panelId`, `isOpen`, `onToggle`, `label`                                                      |
| `MoreFiltersPanel`     | `id`, `isOpen`, `label`, `children`                                                           |
| `ResultCount`          | `children` — `role="status"`                                                                  |
| `AppliedFilters`       | `label`, `items` (one string per applied criterion; renders nothing without any)              |
| `SelectionSummary`     | `label` (selected count), `children` (actions for the selection)                              |
| `ListPagination`       | `page`, `totalPages`, `label`, `positionLabel`, `previousLabel`, `nextLabel`, `onChange` or `pageProps` |
| `pageRange( page, perPage, total )` | Returns `{ first, last }` shown positions for the count text                     |

`variant` is `identity`, `amount`, `status` or `actions`; leave it out for
plain columns.

## Presentation rules

**Surface.** White table on the WordPress gray page background, a 1px
`#dcdcde` border, a light gray header row with muted semibold labels,
horizontal row dividers only, no zebra stripes. System font stack at 13px;
cells use 12px vertical and 16px horizontal padding.

**Identity.** The first column names the item: a semibold, linked name
(`ItemIdentity`) with muted supporting text below (slug, kind, recipient
count). Long names wrap; they are never truncated. An empty name shows a
fallback, e.g. "(untitled feed)", per
[UI guidelines § Input](../../../UI_GUIDELINES.md#input-never-silently-drop-what-the-user-typed).
Warnings and eligibility reasons the organizer must see go in
`ItemIdentity`'s `children` with the `fair-admin-table__warning` class. They
stay visible; never move them into a tooltip or the overflow menu.

**Amounts.** `variant="amount"` right-aligns the header and cell and uses
tabular digits. Always show the currency ("€1,250.00", "PLN 80.00").
Formatting and calculations stay where they are today (each page's own
money helpers); the table only aligns the result. Show "—" for a missing
amount rather than an empty cell.

**Status.** `StatusLabel` renders compact sentence-case text ("Paid",
"Pending", "Failed") after a colored dot. The text carries the meaning;
color only supports it. Tones: `success` (done, paid, sent), `warning`
(needs attention, pending), `error` (failed), `info` (scheduled, in
progress), `neutral` (off, paused, refunded, draft — hollow dot). Each color
meets 4.5:1 contrast on white.

**Actions.** The rightmost column, `variant="actions"`, holds `RowActions`:

- `primary` is the one most frequent action, shown as a text link-button
  ("Edit", "Retry"). Give `href` for navigation or `onClick` for an
  in-page action, and `accessibleLabel` to name it after the item
  ("Edit “Spring feed”").
- A link action (`href`, primary or in the menu) can also take
  `onLinkClick`, which receives the click event. A page that changes its
  view in place passes its own handler here and calls `preventDefault()` on
  a plain click, leaving modified clicks (new tab or window) to the browser.
  `ItemIdentity`'s `onClick` does the same for the identity link.
- `secondary` lists the other actions in an always-visible "⋮" menu.
  Destructive ones go last with `isDestructive`. With no secondary actions
  the menu is omitted entirely — never render an empty menu.
- `moreLabel` names the menu trigger for this item:
  `sprintf( __( 'More actions for “%s”', 'plugin' ), name )`.
- `disabled` + `disabledReason`: the action stays visible and focusable
  (`aria-disabled`) with its reason shown next to it — a disabled primary
  action shows the reason under the buttons, a disabled menu item shows it
  inside the item.
- `isBusy` + `busyLabel` (primary only): shows a pending label, e.g.
  "Sending…", and ignores clicks until the page clears it. Prevent duplicate
  submission in the page as well (see
  [UI guidelines § Pending and error behaviour](../../../UI_GUIDELINES.md#pending-and-error-behaviour)).

Actions that need confirmation open the page's own dialog, following
[UI guidelines § Popups and confirmations](../../../UI_GUIDELINES.md#popups-and-confirmations).
The shared code adds no confirmation of its own and never runs a request.

## Focus

- The menu opens with Enter/Space, moves with the arrow keys, closes on
  Escape, and returns focus to its trigger.
- Running a menu action closes the menu and focuses the trigger before
  calling `onClick`, so a `Modal` opened by the page returns focus to the
  trigger when it closes.
- Every `onClick` receives `{ restoreFocus }`. Call it when the page closes
  its own UI without removing the row (e.g. Cancel in a dialog that was not a
  `Modal`).
- When the action removes the row, its trigger is gone: move focus to a
  stable element, such as the page heading (`tabIndex={ -1 }`) or the next
  row's identity link, and announce the result with a `Notice`.

## States around the table

`TableMessage` renders the list's non-table states. The page decides which
one applies:

| State      | When                                         | Shows                                         |
| ---------- | -------------------------------------------- | --------------------------------------------- |
| loading    | First load, or a reload with nothing to show | Spinner with text, `role="status"`            |
| empty      | Loaded, nothing exists yet                   | What appears here and how to create the first item |
| no-results | Items exist, but the filters exclude all     | The filters that matched nothing, `onClear`   |
| error      | A load failed                                | Error `Notice` with the server message and `onRetry` |

Report a load failure above the table and keep the rows already shown, so
the organizer keeps their context; don't replace a loaded list with an empty
state. Report a single row's failed action next to that row or in a notice
naming the item.

## Responsive layout

At 782px and below (the WordPress admin breakpoint, so tablets in portrait
included) each row stacks into a labeled block:

1. Identity first, full width, without a label.
2. Every other cell as "label — value", using the cell's `label` prop.
   Amount and status stay visible.
3. Actions last, left-aligned, without a label.

The page must not scroll sideways at 375px. Column widths beyond the identity
and actions columns are each page's choice.

## Header, toolbar and pagination

Every list page uses the same arrangement, top to bottom. Each piece appears
only where the page already has the capability: a page never gains search,
server pagination, selection or bulk actions just to fill the layout.

1. **`ListHeader`**: the page title (`h1`) with the page's existing creation
   and import actions beside it ("Add Event Feed", "Add Entry", "Import").
   The title is the stable focus target when the focused control goes away.
2. Page-level summaries and notices (totals, warnings).
3. **`ListToolbar`**, one row, in this order:
   - `selection`: a `SelectionSummary` with the selected count ("2
     transactions selected") and the actions that apply to the selection,
     only while items are selected, only on pages with bulk actions.
   - Search first (`ListToolbarField wide`), then the frequent filters, each
     with a visible label.
   - `actions`: `MoreFiltersToggle` when there are less-used filters, a
     page's Apply/Reset buttons where filters are applied explicitly, and
     "Clear filters" only while a criterion is active.
   - `count`: `ResultCount` at the end, the range and total of the
     matching results, using the server's pagination units ("51–100 of 236
     transactions", or "12 entries" on a single page). Omit it while there
     is nothing to count; the list message explains why.
   - `panel`: `MoreFiltersPanel` with the less-used filters, under the row.
     The page keeps the open state; the panel is hidden, not unmounted, so
     its fields keep their values. Keep it open while one of its fields
     shows a validation error.
4. **`AppliedFilters`**: the criteria that produced the shown rows,
   including those inside a collapsed More filters panel. Where drafts are
   applied explicitly, or an invalid value holds the list back
   (Transactions), list the applied criteria, not the draft.
5. The table, or a `TableMessage`. An empty dataset offers its first steps
   through `actions` ("Add your first event feed", "Import transactions");
   no results offers `onClear`. Clear-filters labels may repeat the
   toolbar's: both do the same thing.
6. **`ListPagination`** below the table, aligned right: "Previous page",
   "Page N of M", "Next page", in a `nav` named by `label`. Hidden for a
   single page. The boundary buttons stay focusable (`aria-disabled`), so
   reaching the last page keeps focus on Next. Keep it mounted while the
   next page loads. Pass `pageProps` for link navigation (URL-backed pages)
   or `onChange` for in-place page changes. The page owns the page number,
   resets it to 1 on a filter or sort change, and keeps it in the URL only
   where it already does.

After "Clear filters" removes itself, move focus to a stable toolbar
control (the search field or the More filters toggle).

**Narrow screens** (782px and below): toolbar fields, actions and the count
stack full width in the same order, and the pagination buttons share the
row under the position.

### Per page

| Page          | Header actions                                 | Visible filters        | More filters                  | Selection     | Pagination              |
| ------------- | ---------------------------------------------- | ---------------------- | ----------------------------- | ------------- | ----------------------- |
| Notifications | Add a notification (moves to the add form)     | Search, Event feed     | —                             | —             | Client-side, URL-backed |
| Event Feeds   | Add Event Feed                                 | —                      | —                             | —             | — (complete list)       |
| Entries       | Add Entry, Transfer, Import, Export CSV        | Budget, Type, Matching | Dates, Link, Tag              | —             | Server, in place        |
| Transactions  | Import, Load missing Mollie fees               | Search, Status, Mode   | Dates, amounts                | Export (DataViews) | Server, DataViews footer |

Transactions keeps "Reset filters" (back to Paid + Live) next to "Clear
filters" (every criterion off).

## DataViews conventions

Lists built on `DataViews` from `@wordpress/dataviews` don't use the table
components above; a screen with its own filters may keep the header, toolbar
and `TableMessage`. The reference is **Venues**
(`fair-events/src/Admin/venues/VenuesApp.js`, #2826); follow it when moving
another admin list (#2827–#2833).

### Fields, view and row identifiers

- Keep `FIELDS`, `DEFAULT_VIEW` and `DEFAULT_LAYOUTS` at module level when
  they need no component state, otherwise memoize them.
- The item's name is the view's `titleField`, not one of its `fields`.
  DataViews then names each row's checkbox after it ("Select Blue Door
  Studio"), from the field's `getValue`.
- `getItemId` must return a **string**. DataViews compares selected IDs
  strictly, so convert numeric IDs with `String( item.id )`.
- Control the view (`view` + `onChangeView`). Switch off what the list doesn't
  support: `enableSorting`, `enableHiding` and `filterBy` on fields,
  `layout.enableMoving` on the view.
- When the default toolbar would offer settings with no effect, compose the
  screen from `DataViews.Search`, `DataViews.Layout` and `DataViews.Footer`
  as children instead.

- Keep field `render` functions stable, at module level: DataViews mounts a
  cell again when its `render` changes, which drops focus. Pass changing state
  and handlers in the items, as Event Notifications does
  (`event-notifications/listItems.js` and `listFields.js`).
- An action's `disabled` applies to every row. To disable it for one row, add
  a second, disabled action with its own `isEligible` and a label that says
  why.
- Actions are buttons. Keep a real link to the item in its title field, so it
  can open in a new tab.
- The table has no accessible name; wrap it in a labelled `section`.

### Selection, bulk actions and permissions

- Control the selection (`selection` + `onChangeSelection`) as an array of
  string IDs.
- Checkboxes appear only for rows with an action that has `supportsBulk` and
  passes `isEligible`. The callback receives the eligible selected items.
- A bulk action is also listed in each row's menu, so its label must suit one
  item and many: "Export", not "Export selected".
- "Select all" covers the rows passed in `data`. If it must cover every match,
  keep all matches on one page; with server pagination it covers the page.
- Leave an action out of `actions` when the user may not run it. This only
  hides it: the REST controller checks the permission itself.
- Actions that need confirmation open the page's own `ConfirmActionModal` from
  `callback`. DataViews' `RenderModal` adds a second modal around it.
- `isPrimary` shows an action as a button beside the menu on wide screens. Use
  it for the most frequent action. The stylesheet reveals it on hover only;
  override that, since controls must not depend on hover.

### Search and refresh

- `DataViews.Search` debounces typing (250 ms) and reports it through
  `onChangeView`. DataViews doesn't filter `data`: filter it before passing it
  in, or query the server.
- Keep the screen's matching rules when migrating. Venues matches name and
  address ignoring case and accents with its own `filterVenues()`.
- Clear the selection in `onChangeView` when `search` changes, so nothing
  hidden stays selected.
- After a refresh, remove IDs that are gone from the selection. After a
  deletion, remove the row at once and then refresh.
- The table is `inert` while `isLoading`, and a menu item that opened a dialog
  is gone when the dialog closes. Restore focus once both are over: to the
  row's Actions button, else the search field, else the page's main button.

### Loading, empty and error states

| State           | What to show                                                         |
| --------------- | -------------------------------------------------------------------- |
| First load      | Spinner with text, `role="status"`, before mounting `DataViews`      |
| Reload          | The current rows, with `isLoading`                                   |
| Nothing exists  | The page's own message with the first step; no search field           |
| No matches      | The `empty` prop; search stays available                             |
| First load fails | Error `Notice` with a retry, and never the "nothing exists" message |
| Reload fails    | The same `Notice` above the rows already loaded                      |

### Styles and responsive layout

- DataViews is bundled into each page, so WordPress doesn't load its styles.
  Import them from the page's `style.css`:
  `@import "@wordpress/dataviews/build-style/style.css";`. An import from
  JavaScript is dropped by webpack, because the package is marked
  `sideEffects: false`.
- Enqueue the built `style-index.css` in PHP with `wp-components` as its
  dependency, and `wp_style_add_data( $handle, 'rtl', 'replace' )`.
- Scope overrides to the page's wrapper class. DataViews keeps cells on one
  line and shrinks every column but the title: let long text wrap with
  `overflow-wrap: break-word` (`anywhere` collapses columns to one letter),
  and set column widths in `view.layout.styles`.
- Below 782px DataViews moves primary actions into the row menu and bulk
  actions into an "Actions" menu. Lower the cells' `min-width` so the table
  fits 375px; more columns than fit scroll inside the table, never the page.
  When every value must be readable without scrolling, stack the rows instead
  and label each value, as Finance Entries does (`labelledField()` in
  `listFields.js`, and its `style.scss`).

### Server-side filtering and pagination

- Venues loads its whole collection, which other screens also use, and
  filters in the browser. Do this only for small, unpaginated collections.
- For a paginated endpoint use `usePaginatedDataView.js` (below). Search,
  filters, sort and page then all go to the server; filtering or sorting one
  loaded page in the browser gives wrong results and totals.
- Pass its `items`, `isLoading` and `paginationInfo` to `DataViews` unchanged,
  and `onPageOutOfRange` when rows can be deleted.
- Where a new query must hide the previous rows, as in Transactions
  (`{ transactions, total, pages }` in the response body), the page loads the
  list itself and sets `isLoading` for refreshes of the same query only:
  while it is set, DataViews keeps showing the rows it had before.
- To drop text `DataViews.Search` has not reported yet (Reset, Clear), remount
  it with a new `key`. Setting `view.search` does nothing when the reported
  value hasn't changed.
- An endpoint that returns its totals in the response body, not in headers,
  keeps the page's own loader. Finance Entries
  (`fair-finance/src/Admin/entries/`) drives it from the view and passes the
  totals as `paginationInfo`.
- The table and the footer are `inert` while `isLoading`, so the header or
  page button that asked for the change loses focus. `EntriesTable.js` there
  hands it back once the rows are in.
- Clear the selection when the page or a filter changes too, unless the
  screen deliberately supports selecting across pages.

### Tests

- jsdom needs `ResizeObserver` and `PointerEvent` stand-ins
  (`fair-events/jest.setup.js`).
- Row actions other than primary ones are `menuitem`s behind the row's
  "Actions" button. Turn on fake timers before rendering to skip the search debounce.

## DataViews request lifecycle

`usePaginatedDataView.js` is the one exception to "the shared code only
renders". It serves the server-paginated `DataViews` lists — Fair Audience
**Events** (`fair-audience/src/Admin/events-list/EventsList.js`) and Fair
Events **All Events** (`fair-events/src/Admin/all-events/AllEvents.js`), #2763.
It is not re-exported from `index.js`; import the file directly:

```javascript
import usePaginatedDataView from 'fair-events-shared/src/admin-table/usePaginatedDataView.js';

const { items, isLoading, paginationInfo, queryArgs, refresh } = usePaginatedDataView( {
	path: '/fair-events/v1/event-dates/all',
	view,
	appendFilters, // optional, stable: ( params, view ) => void
	onPageOutOfRange, // optional: ( lastPage ) => set the view to that page
} );
```

- It serializes `search`, `orderby`, `order` (default `desc`), `per_page` and
  `page`, omitting empty values. Each screen appends its own filter parameters
  in `appendFilters` and keeps its fields, actions and endpoint.
- It fetches with `apiFetch( { path, parse: false } )` and reads
  `X-WP-Total` / `X-WP-TotalPages`; missing headers mean `0` items and `1`
  page, explicit zeroes are kept.
- On a failed request it logs the error, ends loading and keeps the previous
  rows and totals. A response overtaken by a newer request is ignored.
- `refresh()` repeats the current query after a change such as a deletion
  (#2794), keeping search, filters, sort and page. It resolves to `false` when
  the request failed, so the screen can offer a retry. When the page no longer
  exists, `onPageOutOfRange` receives the last available page.

## Review example

A test-only page shows every piece with synthetic rows: long names, missing
values, positive and negative amounts in several currencies, every status
tone, disabled actions with reasons and a row without secondary actions.

- Source: `example/` (not exported from the module, never shipped).
- Built by `npm run build` in fair-events-shared into
  `e2e/mu-plugins/admin-table-example/build/` (gitignored).
- Served by `e2e/mu-plugins/fair-e2e-admin-table-example.php`, which loads
  only on the wp-env tests site:
  `/wp-admin/admin.php?page=fair-e2e-admin-table-example`.
- `&scenario=` selects `loading`, `empty`, `no-results`, `pending` or
  `error`; `&layout=baseline` shows the same rows in the pre-#2205 table
  conventions; `&per_page=N` pages the rows to review pagination. The
  toolbar shows search, More filters (holding the scenario), a selection
  toggle and the count.

Tests: `src/admin-table/__tests__/` (Jest) and
`e2e/admin-table-example.spec.js` (layout, keyboard and focus in a browser).

## Pilot outcome: Event Feeds (#2206)

Event Feeds was the first page migrated; its table has since moved to
DataViews (#2830). What it settled for the rollouts:

- **Primary action is the most frequent in-page action, not navigation.**
  When the identity link already opens the item, don't repeat it as "View";
  Event Feeds shows "Edit" (opening the existing editor) as the primary
  action.
- **Copy actions go in the menu,** before the destructive action, unless the
  page establishes copying as its primary workflow. The page owns the
  clipboard call and reports the result in a `Notice` naming the item and
  what was copied. When the clipboard is unavailable or rejects the write,
  the error notice includes the text itself so it can be copied by hand; the
  menu item stays available for a retry. No separate URL columns.
- **Name repeated primary actions per item.** Pass `accessibleLabel`
  (starting with the visible label, e.g. "Edit “Spring feed”") so a screen
  reader can tell rows' actions apart; the visible text stays short.
- **Eligibility explanations stay in their own column** when they describe
  one property of the item (the WhatsApp summary hint), and in
  `ItemIdentity`'s `children` when they concern the item as a whole.
- **Keep loaded rows mounted across reloads.** Show `TableMessage`
  `loading` only before the first successful load; afterwards refresh in
  place, so a `Modal` can return focus to the row's control. A failed reload
  shows the `error` message with a retry above the rows it keeps.
- **After deleting,** remove the row from local state, then move focus to the
  page heading (`tabIndex={ -1 }`) once the confirmation has closed.
- **Import the shared stylesheet from the page entry and enqueue the page's
  built `style-index.css`** in PHP; without the enqueue the table renders
  unstyled.
