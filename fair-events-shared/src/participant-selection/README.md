# Shared participant selection

Search and selection for admin dialogs that pick participants (#2837), built on
WordPress components:

- **`MultiParticipantSelector`** — `SearchControl`, a scrollable list of
  `CheckboxControl` rows and an optional Select All / Deselect All `Button`.
- **`SingleParticipantSelector`** — `ComboboxControl`, with keyboard
  navigation, optional clearing and a loading state.

Both search a local list or call an asynchronous search, and both take an
eligibility callback and a custom ordering. The search logic itself
(`useSearchResults`, `filterBySearch`) knows nothing about participants, so
account, event and tag pickers can reuse it with their own `getSearchFields`
and `getIdentity`.

Current consumers: the Add Participants dialogs of the Event Participants page
(`fair-audience/src/Admin/event-participants/EventParticipants.js`) and the
Manage Event Audience tab
(`fair-audience/src/Admin/manage-event-audience-tab/EventAudience.js`), the
event invitation dialog (`EventParticipants.js`) and the Custom Mail recipients
(`fair-audience/src/Admin/custom-mail/RecipientPreview.js`) use the multiple
selector; the ticket holder dialog
(`fair-audience/src/Admin/manage-event-audience-tab/AssignTicketModal.js`), the
transfer dialog of Fair Finance
(`fair-finance/src/Admin/entries/components/ParticipantField.js`) and the
transaction page of Fair Payments Connector
(`fair-payments-connector/src/Admin/transaction/ParticipantField.js`) use the
single one.

Event pickers use the single selector with `getIdentity` built on
`eventIdentity( event, untitledLabel )` (`eventIdentity.js`), which gives the
decoded title and the formatted start: the link field of Fair Finance's entry,
split and transfer dialogs
(`fair-finance/src/Admin/entries/components/EventUrlField.js`) and the event of
a Fair Payments Connector transaction
(`fair-payments-connector/src/Admin/transaction/EventField.js`).

## Importing

Import the modules directly, not the package root:

```javascript
import MultiParticipantSelector from 'fair-events-shared/src/participant-selection/MultiParticipantSelector.js';
import SingleParticipantSelector from 'fair-events-shared/src/participant-selection/SingleParticipantSelector.js';
import {
	eligibleSelection,
	useItemSelection,
} from 'fair-events-shared/src/participant-selection/useItemSelection.js';
```

The components call no `__()` and read no plugin globals. Pass every string
already translated in the consuming plugin's text domain, including the
plural-aware count formatter — Fair Audience keeps its set in
`fair-audience/src/Admin/components/participantSelectionLabels.js`.

## Selection model

`useItemSelection( { getId } )` holds one instance's search text and selected
items, keyed by stable ID (`item.id` by default). It stores each selected
item, not only its ID, so `selectedItems` keeps the identity of someone a
later search or filter no longer shows. Every selector instance gets its own
hook call; instances never share state.

| Member                     | Meaning                                                     |
| -------------------------- | ----------------------------------------------------------- |
| `search`, `setSearch`      | Search text                                                 |
| `selectedIds`              | `Set` of selected IDs                                       |
| `selectedItems`            | Selected items, in selection order                          |
| `isSelected( id )`         | Whether an ID is selected                                   |
| `toggle( item )`           | Select or deselect one item                                 |
| `select( items )` / `deselect( items )` | Bulk changes                                   |
| `reset()`                  | Clear search and selection                                  |

**Hidden versus ineligible.** A search or filter only hides; a hidden selected
item stays selected and counted. An item that leaves the operation's
candidates, or for which `getIneligibleReason` returns a reason, is no longer
acted on. `eligibleSelection( selection, { candidates, getIneligibleReason } )`
returns the items to act on; use it for **both** the count a dialog shows and
the IDs it submits, so they always agree:

```javascript
const toAdd = eligibleSelection( selection, { candidates: available } );
// selectedCount={ toAdd.length } … participant_ids: toAdd.map( ( p ) => p.id )
```

**Included by default.** Custom Mail checks everyone eligible and stores only
the exclusions, so its `useRecipientSelection()`
(`fair-audience/src/Admin/custom-mail/useRecipientSelection.js`) passes an
object with the members above, derived from the exclusions, instead of
`useItemSelection()`. It leaves out the bulk members, which only
`showSelectAll` needs.

Without `candidates` (asynchronous consumers that never hold the full list),
it starts from `selectedItems`.

## `MultiParticipantSelector`

| Prop                  | Notes                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------- |
| `selection`           | From `useItemSelection()`                                                                 |
| `items`               | Local candidates, after the caller's own filters (group, role)                            |
| `searchFn`            | `( term, { signal } ) => Promise<Array>`; replaces local filtering                        |
| `debounceMs`          | Delay before an asynchronous search (300 ms)                                              |
| `minSearchLength`     | Shortest term searched asynchronously (0)                                                 |
| `ignoreBlankSearch`   | A whitespace-only search shows everything                                                 |
| `getIneligibleReason` | Item → translated reason, or `null`. Ineligible rows show the reason and can't be checked; an already selected one can still be unchecked |
| `orderItems`          | Shown items → display order                                                               |
| `getSearchFields`     | Item → searchable text (name, surname, full name, email)                                  |
| `getIdentity`         | Item → `{ name, detail }` (full name and email)                                           |
| `getDescription`      | Item → translated line under the identity (a role, a status), or `null`                   |
| `selectedCount`       | Count to report; pass `eligibleSelection(...).length`                                     |
| `showSelectAll`       | Select All / Deselect All for the **shown eligible** items                                |
| `controls`            | Elements beside the search field (a group or role `SelectControl` with a hidden label)    |
| `disabled`            | Locks the search, checkboxes, Select All and `controls`, as while an operation is pending |
| `labels`              | `search`, `searchPlaceholder`, `noResults`, and as used `selectAll`, `deselectAll`, `loading`, `searchError`, `retry`, `minSearchLength`, `unnamed( item )` |
| `formatSummary`       | `{ selected, shown }` → summary, with `_n()`                                              |

Each checkbox is labelled by the name and the email together, so people of the
same name read differently; the `getDescription` line and an ineligibility
reason are its description. Enter in the search field or on a checkbox never
submits a surrounding form. Names and emails wrap, and the list scrolls inside the dialog (at most 400px or half
the viewport).

Local use:

```javascript
const selection = useItemSelection();
const toAdd = eligibleSelection( selection, { candidates: available } );

<MultiParticipantSelector
	items={ groupFiltered }
	selection={ selection }
	selectedCount={ toAdd.length }
	showSelectAll
	labels={ participantSelectorLabels() }
	formatSummary={ formatParticipantSelectionSummary }
/>;
```

Asynchronous use with ordering and eligibility:

```javascript
const searchFn = ( term, { signal } ) =>
	apiFetch( {
		path: `/fair-audience/v1/participants?search=${ encodeURIComponent( term ) }`,
		signal,
	} );

<MultiParticipantSelector
	selection={ selection }
	searchFn={ searchFn }
	minSearchLength={ 2 }
	orderItems={ ( list ) => [ ...list ].sort( byPurchaserFirst ) }
	getIneligibleReason={ ( p ) =>
		p.has_ticket ? __( 'Already holds a ticket.', 'my-plugin' ) : null
	}
	selectedCount={
		eligibleSelection( selection, { getIneligibleReason } ).length
	}
	labels={ labels }
	formatSummary={ formatSummary }
/>;
```

## `SingleParticipantSelector`

Controlled: `value` is the chosen item (or `null`) and `onChange` receives the
whole item, so the field keeps naming it when later results no longer include
it. Takes `label`, `items` or `searchFn`, `debounceMs`, `minSearchLength`,
`allowClear` (default `true`; `false` hides the reset button and ignores
clearing), `getId`, `getIneligibleReason` (disabled option with its reason),
`orderItems`, `getSearchFields`, `getIdentity`, `getDescription` (a line under
the identity), `maxResults` (most results listed at once, after ordering),
`help`,
`hideLabelFromVision`, `disabled` (blocks searching, choosing and clearing, as
while a save is pending) and `labels` (`placeholder`, `searchError`,
`minSearchLength`, `selected` announcement, `unnamed( item )`,
`moreResults( { shown, total } )`, which replaces the help text when
`maxResults` cuts the list).

The option label is "name — email", which is what `ComboboxControl` matches
the typed text against. While searching, WordPress lists labels starting with
the typed text before the others; `orderItems` decides within each. Asynchronous results are all listed, including those
the server matched on a field the identity doesn't show (a username). While a
search runs the list is hidden and nothing can be chosen.

```javascript
const [ payer, setPayer ] = useState( existingPayer ?? null );

<SingleParticipantSelector
	label={ __( 'Participant', 'my-plugin' ) }
	value={ payer }
	onChange={ setPayer }
	searchFn={ searchFn }
	minSearchLength={ 2 }
	allowClear
	labels={ {
		minSearchLength: __( 'Type at least 2 characters.', 'my-plugin' ),
		searchError: __( 'The search failed. Try again.', 'my-plugin' ),
	} }
/>;
```

## Asynchronous search

`useSearchResults` runs the search for both components. It waits
`debounceMs` after the last keystroke, reports `short` below
`minSearchLength`, keeps the previous results listed while the next term
loads, and drops any response for a term that is no longer current. Changing
the term or unmounting aborts the pending request through `signal` (pass it
to `apiFetch`). A failure shows the server's message, or `labels.searchError`,
with a retry button when `labels.retry` is set. Selected items stay selected
through all of this.

## Testing

`__tests__/participantSelection.test.jsx` covers both selection modes, Select
All with hidden and ineligible items, duplicate names and missing fields,
asynchronous loading, empty results, errors, out-of-order responses,
independent instances and `eventIdentity`. jsdom lacks `scrollIntoView`, which `ComboboxControl`
calls; stub it in tests that open the suggestions.
