/**
 * WordPress dependencies
 */
import {
	useState,
	useEffect,
	useCallback,
	useMemo,
	useRef,
} from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';
import apiFetch from '@wordpress/api-fetch';
import {
	Card,
	CardBody,
	Button,
	Spinner,
	Notice,
	SelectControl,
	TextControl,
	__experimentalVStack as VStack,
	__experimentalHStack as HStack,
} from '@wordpress/components';

/**
 * Internal dependencies
 */
import EntryForm from './components/EntryForm.js';
import MatchModal from './components/MatchModal.js';
import UnmatchModal from './components/UnmatchModal.js';
import ImportModal from './components/ImportModal.js';
import SplitModal from './components/SplitModal.js';
import TransferModal from './components/TransferModal.js';
import TagChart from './components/TagChart.js';
import ConfirmActionModal, {
	useConfirmAction,
} from '../components/ConfirmActionModal.js';
import { budgetLabel } from '../components/budgetChoices.js';
import EntriesTable from './EntriesTable.js';
import {
	entryLabel,
	formatAmount,
	getBudgetName,
	getEventUrlLabel,
} from './entryDisplay.js';
import { buildEntriesCsv, downloadCsv } from './exportEntriesCsv.js';
import { createActions } from './listFields.js';
import {
	TableMessage,
	ListHeader,
	ListToolbar,
	ListToolbarField,
	MoreFiltersToggle,
	MoreFiltersPanel,
	ResultCount,
	AppliedFilters,
	pageRange,
} from 'fair-events-shared/src/admin-table/index.js';

const eventsEnabled = window.fairPaymentSettings?.eventsEnabled === '1';

const EVENT_DATE_PREFIX = 'id:';
const EVENT_URL_PREFIX = 'url:';

/**
 * Build the Link filter options: local event dates first, then URL-only
 * links. A URL that exactly matches a local event date's display URL is
 * merged into that event date's option, so administrators see one option
 * per event regardless of how each entry stores its link.
 *
 * @param {Array<{label: string, id: string, url: string|null}>} eventDates Local event dates.
 * @param {string[]}                                             eventUrls  Distinct entry URLs.
 * @return {Array<{label: string, value: string}>} Select options.
 */
const buildEventFilterOptions = ( eventDates, eventUrls ) => {
	const localUrls = new Set(
		eventDates.map( ( eventDate ) => eventDate.url ).filter( Boolean )
	);
	return [
		...eventDates.map( ( eventDate ) => ( {
			label: eventDate.label,
			value: EVENT_DATE_PREFIX + eventDate.id,
		} ) ),
		...eventUrls
			.filter( ( url ) => ! localUrls.has( url ) )
			.map( ( url ) => ( {
				label: getEventUrlLabel( url ),
				value: EVENT_URL_PREFIX + url,
			} ) ),
	];
};

/**
 * The Link filter value for the current filters.
 *
 * @param {Object} filters Active filters.
 * @return {string} Select value, empty when no link is selected.
 */
const getEventFilterValue = ( filters ) => {
	if ( filters.event_date_id ) {
		return EVENT_DATE_PREFIX + filters.event_date_id;
	}
	if ( filters.event_url ) {
		return EVENT_URL_PREFIX + filters.event_url;
	}
	return '';
};

// The view is controlled: its page and sort go to the server, which returns
// the rows of that page only.
const DEFAULT_VIEW = {
	type: 'table',
	filters: [],
	page: 1,
	perPage: 50,
	sort: { field: 'entry_date', direction: 'desc' },
	titleField: 'description',
	fields: [
		'entry_date',
		'type',
		'amount',
		'budget_id',
		...( eventsEnabled ? [ 'link' ] : [] ),
		'matched',
		'imported_at',
	],
	layout: {
		enableMoving: false,
		// Every column fits a 1280px wide screen.
		density: 'compact',
		styles: { amount: { align: 'end' }, budget_id: { minWidth: '120px' } },
	},
};

const MORE_FILTERS_ID = 'fair-finance-entries-more-filters';

// Filters kept under More filters; the others stay visible.
const MORE_FILTER_KEYS = [
	'date_from',
	'date_to',
	'event_date_id',
	'event_url',
	'tag',
];

// Tag filter value the API reserves for untagged entries.
const UNTAGGED = 'none';

const DEFAULT_FILTERS = {
	date_from: '',
	date_to: '',
	budget_id: '',
	event_url: '',
	event_date_id: '',
	tag: '',
	entry_type: '',
	unmatched: false,
};

/**
 * Read the focused entry from the `entry_id` URL parameter.
 *
 * @return {{id: number|null, invalid: boolean}} The focused entry ID, or
 *     `invalid` when the parameter is present but not a positive integer.
 */
const readFocusFromUrl = () => {
	const raw = new URLSearchParams( window.location.search ).get( 'entry_id' );
	if ( raw === null ) {
		return { id: null, invalid: false };
	}
	if ( ! /^[1-9]\d*$/.test( raw ) ) {
		return { id: null, invalid: true };
	}
	return { id: Number.parseInt( raw, 10 ), invalid: false };
};

/**
 * The number of entries awaiting a budget, with distinct loading and error
 * states so neither can be mistaken for zero.
 *
 * @param {Object}   props         Props.
 * @param {Object}   props.state   `{ status: 'loading'|'success'|'error', count }`.
 * @param {Function} props.onRetry Reloads the count after a failure.
 */
const UnbudgetedCount = ( { state, onRetry } ) => {
	const errorMessage = __(
		'The number of entries without a budget could not be loaded.',
		'fair-finance'
	);
	let content = null;
	if ( state.status === 'success' ) {
		content = (
			<strong>
				{ sprintf(
					/* translators: %d: number of financial entries without a budget */
					_n(
						'%d entry is waiting for a budget.',
						'%d entries are waiting for a budget.',
						state.count,
						'fair-finance'
					),
					state.count
				) }
			</strong>
		);
	} else if ( state.status === 'loading' ) {
		content = (
			<>
				<Spinner />
				<span>
					{ __(
						'Counting entries without a budget…',
						'fair-finance'
					) }
				</span>
			</>
		);
	}

	// Notice announces the error itself, so it sits outside the status region,
	// which stays mounted (empty) to announce a later retry.
	return (
		<div>
			<div className="fair-finance-unbudgeted-count" role="status">
				{ content }
			</div>
			{ state.status === 'error' && (
				<Notice
					status="error"
					isDismissible={ false }
					spokenMessage={ errorMessage }
				>
					{ errorMessage }{ ' ' }
					<Button variant="link" onClick={ onRetry }>
						{ __( 'Retry', 'fair-finance' ) }
					</Button>
				</Notice>
			) }
		</div>
	);
};

const EntriesApp = () => {
	// Focus is read before the first data request so a focused link never
	// loads the full list first.
	const [ focus, setFocus ] = useState( readFocusFromUrl );
	const isFocused = focus.id !== null || focus.invalid;
	const entriesRequestRef = useRef( 0 );
	const totalsRequestRef = useRef( 0 );
	const tagChartRequestRef = useRef( 0 );
	const unbudgetedRequestRef = useRef( 0 );
	const [ entries, setEntries ] = useState( [] );
	const [ budgets, setBudgets ] = useState( [] );
	const [ eventUrls, setEventUrls ] = useState( [] );
	const [ eventDates, setEventDates ] = useState( [] );
	const [ tags, setTags ] = useState( [] );
	// Tag chart for the filters in `query`; it is only rendered while that
	// query still matches the current filter selection.
	const [ tagChart, setTagChart ] = useState( {
		query: null,
		status: 'loading',
		data: {},
	} );
	// Entries awaiting a budget, across the whole ledger. Independent of the
	// table's filters, pagination, sorting and focus.
	const [ unbudgeted, setUnbudgeted ] = useState( {
		status: 'loading',
		count: null,
	} );
	const [ totals, setTotals ] = useState( {
		total_cost: 0,
		total_income: 0,
		balance: 0,
	} );
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const { page, perPage, sort } = view;
	const [ pagination, setPagination ] = useState( { total: 0, pages: 0 } );
	const [ filters, setFilters ] = useState( DEFAULT_FILTERS );
	const [ loading, setLoading ] = useState( true );
	// Rows stay mounted after the first successful load, so dialogs can
	// return focus to the row that opened them.
	const [ hasLoaded, setHasLoaded ] = useState( false );
	const [ loadError, setLoadError ] = useState( null );
	const headingRef = useRef( null );
	const listRef = useRef( null );
	// The entry whose row gets keyboard focus once its dialog is gone.
	const focusEntryIdRef = useRef( null );
	const [ exportLoading, setExportLoading ] = useState( false );
	const [ error, setError ] = useState( null );
	const [ success, setSuccess ] = useState( null );

	// Modal states
	const [ isFormOpen, setIsFormOpen ] = useState( false );
	const [ editingEntry, setEditingEntry ] = useState( null );
	const [ matchingEntry, setMatchingEntry ] = useState( null );
	const [ unmatchingEntry, setUnmatchingEntry ] = useState( null );
	const [ isImportOpen, setIsImportOpen ] = useState( false );
	const [ splittingEntry, setSplittingEntry ] = useState( null );
	const deleteEntry = useConfirmAction();
	const unsplitEntry = useConfirmAction();
	const [ isTransferOpen, setIsTransferOpen ] = useState( false );
	const [ transferEntry, setTransferEntry ] = useState( null );
	const [ expandedEntries, setExpandedEntries ] = useState( {} );
	const [ moreFiltersOpen, setMoreFiltersOpen ] = useState( false );

	// A menu item that opened a dialog is gone by the time the dialog closes.
	// Focus the row's menu instead, or the heading when the row is gone too.
	const isDialogOpen =
		isFormOpen ||
		isTransferOpen ||
		!! matchingEntry ||
		!! unmatchingEntry ||
		!! splittingEntry ||
		!! deleteEntry.target;
	useEffect( () => {
		if ( isDialogOpen || focusEntryIdRef.current === null ) {
			return;
		}
		const { activeElement, body } = document;
		if ( ! activeElement || activeElement === body ) {
			const row = listRef.current
				?.querySelector(
					`[data-entry-id="${ focusEntryIdRef.current }"]`
				)
				?.closest( 'tr' );
			(
				row?.querySelector( '.dataviews-all-actions-button' ) ||
				headingRef.current
			)?.focus();
		}
		focusEntryIdRef.current = null;
	}, [ isDialogOpen ] );

	useEffect( () => {
		loadBudgets();

		const params = new URLSearchParams( window.location.search );
		const budgetId = params.get( 'budget_id' );
		if ( budgetId ) {
			setFilters( ( prev ) => ( { ...prev, budget_id: budgetId } ) );
		}
		if ( eventsEnabled ) {
			loadEventUrls();
			loadEventDateOptions();

			const params = new URLSearchParams( window.location.search );
			const eventDateId = params.get( 'event_date_id' );
			if ( eventDateId ) {
				setFilters( ( prev ) => ( {
					...prev,
					event_date_id: eventDateId,
				} ) );
			}
		}
		loadTags();
		loadUnbudgetedCount();
	}, [] );

	useEffect( () => {
		if ( focus.invalid ) {
			setLoading( false );
			return;
		}
		loadEntries();
		loadTotals();
	}, [ filters, page, sort, focus ] );

	// The tag chart follows the filters only: paging and sorting leave it
	// alone, and it is hidden while a single entry is focused.
	useEffect( () => {
		if ( focus.invalid ) {
			return;
		}
		if ( focus.id !== null ) {
			// Drop any response still in flight for the previous view.
			tagChartRequestRef.current++;
			return;
		}
		void loadTagTotals();
	}, [ filters, focus ] );

	/**
	 * Append the active filters to request params. A focused entry takes
	 * precedence over every ordinary filter.
	 *
	 * @param {URLSearchParams} params                    Params to extend.
	 * @param {Object}          options                   Options.
	 * @param {boolean}         options.includeEntryType  Whether to send the type filter.
	 */
	const appendFilterParams = ( params, { includeEntryType } ) => {
		if ( focus.id !== null ) {
			params.append( 'entry_id', focus.id );
			return;
		}
		if ( filters.date_from )
			params.append( 'date_from', filters.date_from );
		if ( filters.date_to ) params.append( 'date_to', filters.date_to );
		if ( filters.budget_id )
			params.append( 'budget_id', filters.budget_id );
		if ( filters.event_url )
			params.append( 'event_url', filters.event_url );
		if ( filters.event_date_id )
			params.append( 'event_date_id', filters.event_date_id );
		if ( filters.tag ) params.append( 'tag', filters.tag );
		if ( includeEntryType && filters.entry_type )
			params.append( 'entry_type', filters.entry_type );
		if ( filters.unmatched ) params.append( 'unmatched', 'true' );
	};

	const tagChartQuery = ( () => {
		const params = new URLSearchParams();
		appendFilterParams( params, { includeEntryType: true } );
		return params.toString();
	} )();

	const goToFirstPage = () => setView( ( prev ) => ( { ...prev, page: 1 } ) );

	const clearFocus = () => {
		const url = new URL( window.location.href );
		url.searchParams.delete( 'entry_id' );
		window.history.replaceState( null, '', url.toString() );

		setError( null );
		setLoadError( null );
		setFilters( DEFAULT_FILTERS );
		goToFirstPage();
		setFocus( { id: null, invalid: false } );
	};

	const loadBudgets = async () => {
		try {
			const data = await apiFetch( {
				path: '/fair-finance/v1/budgets',
			} );
			setBudgets( data );
		} catch ( err ) {
			console.error( 'Failed to load budgets:', err );
		}
	};

	const loadEventUrls = async () => {
		try {
			const data = await apiFetch( {
				path: '/fair-finance/v1/financial-entries/event-urls',
			} );
			setEventUrls( data );
		} catch ( err ) {
			console.error( 'Failed to load event URLs:', err );
		}
	};

	const loadEventDateOptions = async () => {
		try {
			const ids = await apiFetch( {
				path: '/fair-finance/v1/financial-entries/event-date-ids',
			} );
			if ( ids.length === 0 ) {
				setEventDates( [] );
				return;
			}
			try {
				const events = await apiFetch( {
					path: `/fair-events/v1/event-dates/batch?ids=${ ids.join(
						','
					) }`,
				} );
				setEventDates(
					events.map( ( event ) => ( {
						label:
							decodeEntityText( event.title ) ||
							getEventUrlLabel( event.display_url || '' ),
						id: event.id.toString(),
						url: event.display_url || null,
					} ) )
				);
			} catch {
				// fair-events not available, fall back to bare IDs.
				setEventDates(
					ids.map( ( id ) => ( {
						label: `#${ id }`,
						id: id.toString(),
						url: null,
					} ) )
				);
			}
		} catch ( err ) {
			console.error( 'Failed to load event date IDs:', err );
		}
	};

	const loadTags = async () => {
		try {
			const data = await apiFetch( {
				path: '/fair-finance/v1/financial-entries/tags',
			} );
			setTags( Array.isArray( data ) ? data : [] );
		} catch ( err ) {
			console.error( 'Failed to load tags:', err );
		}
	};

	const loadTagTotals = async () => {
		if ( focus.id !== null ) {
			return;
		}

		// Only the latest request may update the chart, and its data is
		// stored with the filters it was loaded for.
		const requestId = ++tagChartRequestRef.current;
		const query = tagChartQuery;
		setTagChart( ( prev ) =>
			prev.query === query && prev.status !== 'error'
				? prev
				: { query, status: 'loading', data: {} }
		);

		try {
			const data = await apiFetch( {
				path: `/fair-finance/v1/financial-entries/totals-by-tag?${ query }`,
			} );
			if ( requestId !== tagChartRequestRef.current ) {
				return;
			}
			setTagChart( { query, status: 'success', data: data || {} } );
		} catch ( err ) {
			if ( requestId !== tagChartRequestRef.current ) {
				return;
			}
			console.error( 'Failed to load tag totals:', err );
			setTagChart( { query, status: 'error', data: {} } );
		}
	};

	/**
	 * Load the current page of entries.
	 *
	 * @param {Object}  options       Options.
	 * @param {boolean} options.quiet Keep the table mounted while reloading,
	 *                                so focus can return to a row's control,
	 *                                and keep the rows if the reload fails.
	 */
	const loadEntries = async ( { quiet = false } = {} ) => {
		// Only the latest request may update the list, so a slow response
		// for a previous view (e.g. before focus was cleared) is dropped.
		const requestId = ++entriesRequestRef.current;
		let isLeavingPage = false;
		if ( ! quiet ) {
			setLoading( true );
		}
		setLoadError( null );

		try {
			const params = new URLSearchParams();
			params.append( 'page', page );
			params.append( 'per_page', perPage );
			appendFilterParams( params, { includeEntryType: true } );
			params.append( 'orderby', sort.field );
			params.append( 'order', sort.direction );

			const data = await apiFetch( {
				path: `/fair-finance/v1/financial-entries?${ params.toString() }`,
			} );
			if ( requestId !== entriesRequestRef.current ) {
				return;
			}

			// The page is gone, e.g. its last entry was deleted: load the
			// last one there is.
			if ( data.entries.length === 0 && page > 1 ) {
				isLeavingPage = true;
				setLoading( true );
				setView( ( prev ) => ( {
					...prev,
					page: Math.max( 1, Math.min( data.pages, page - 1 ) ),
				} ) );
				return;
			}

			setEntries( data.entries );
			setHasLoaded( true );
			setPagination( { total: data.total, pages: data.pages } );
		} catch ( err ) {
			if ( requestId !== entriesRequestRef.current ) {
				return;
			}
			// A quiet refresh keeps the rows already shown, so the
			// organizer keeps their place; retry from the message.
			if ( quiet ) {
				setLoadError(
					__(
						'The list could not be refreshed. Try again to see the current entries.',
						'fair-finance'
					)
				);
				return;
			}
			setEntries( [] );
			setLoadError(
				err.message || __( 'Failed to load entries.', 'fair-finance' )
			);
		} finally {
			if ( requestId === entriesRequestRef.current && ! isLeavingPage ) {
				setLoading( false );
			}
		}
	};

	const loadTotals = async () => {
		const requestId = ++totalsRequestRef.current;
		try {
			const params = new URLSearchParams();
			appendFilterParams( params, { includeEntryType: false } );

			const data = await apiFetch( {
				path: `/fair-finance/v1/financial-entries/totals?${ params.toString() }`,
			} );
			if ( requestId !== totalsRequestRef.current ) {
				return;
			}

			setTotals( data );
		} catch ( err ) {
			console.error( 'Failed to load totals:', err );
		}
	};

	const loadUnbudgetedCount = async () => {
		// Only the latest request may update the count, so a slow response
		// from before a save never overwrites the refreshed value.
		const requestId = ++unbudgetedRequestRef.current;
		setUnbudgeted( { status: 'loading', count: null } );
		try {
			const data = await apiFetch( {
				path: '/fair-finance/v1/financial-entries/unbudgeted-count',
			} );
			if ( requestId !== unbudgetedRequestRef.current ) {
				return;
			}
			const count = Number( data?.count );
			if ( ! Number.isInteger( count ) || count < 0 ) {
				throw new Error( 'Invalid unbudgeted count response.' );
			}
			setUnbudgeted( { status: 'success', count } );
		} catch {
			if ( requestId !== unbudgetedRequestRef.current ) {
				return;
			}
			setUnbudgeted( { status: 'error', count: null } );
		}
	};

	const exportCsv = async () => {
		setExportLoading( true );
		try {
			const params = new URLSearchParams();
			appendFilterParams( params, { includeEntryType: true } );
			params.append( 'orderby', sort.field );
			params.append( 'order', sort.direction );
			params.append( 'per_page', 100 );

			let allEntries = [];
			let exportPage = 1;
			let totalPages = 1;
			do {
				params.set( 'page', exportPage );
				const data = await apiFetch( {
					path: `/fair-finance/v1/financial-entries?${ params.toString() }`,
				} );
				allEntries = allEntries.concat( data.entries );
				totalPages = data.pages;
				exportPage++;
			} while ( exportPage <= totalPages );

			let scope = 'all';
			if ( focus.id !== null ) {
				scope = `entry-${ focus.id }`;
			} else if ( filters.budget_id ) {
				scope = `budget-${ filters.budget_id }`;
			}
			const filename = `fair-finance-entries-${ scope }.csv`;
			downloadCsv( buildEntriesCsv( allEntries, budgets ), filename );
		} catch ( err ) {
			setError(
				err.message || __( 'Failed to export entries.', 'fair-finance' )
			);
		} finally {
			setExportLoading( false );
		}
	};

	const handleCreate = () => {
		setEditingEntry( null );
		setIsFormOpen( true );
	};

	const handleEdit = ( entry ) => {
		setEditingEntry( entry );
		setIsFormOpen( true );
	};

	// Mutations refresh in place: the rows stay mounted, so a dialog can
	// return focus to the control that opened it.
	const reloadAfterRemoval = ( { quiet = true } = {} ) => {
		void loadEntries( { quiet } );
		loadTotals();
		void loadTagTotals();
		loadUnbudgetedCount();
		if ( eventsEnabled ) {
			loadEventUrls();
			loadEventDateOptions();
		}
	};

	const handleDelete = () =>
		deleteEntry.run(
			async ( entry ) => {
				await apiFetch( {
					path: `/fair-finance/v1/financial-entries/${ entry.id }`,
					method: 'DELETE',
				} );
				setError( null );
				setSuccess(
					sprintf(
						/* translators: %s: financial entry description */
						__( 'Entry “%s” deleted.', 'fair-finance' ),
						entryLabel( entry )
					)
				);
				// Drop the row at once, also when the refresh fails.
				const remaining = entries.filter(
					( { id } ) => id !== entry.id
				);
				setEntries( remaining );
				reloadAfterRemoval( { quiet: remaining.length > 0 } );
			},
			__( 'The entry could not be deleted. Try again.', 'fair-finance' )
		);

	const handleFormSave = () => {
		setIsFormOpen( false );
		setEditingEntry( null );
		setSuccess(
			editingEntry
				? __( 'Entry updated successfully.', 'fair-finance' )
				: __( 'Entry created successfully.', 'fair-finance' )
		);
		loadEntries( { quiet: true } );
		loadTotals();
		void loadTagTotals();
		loadTags();
		loadUnbudgetedCount();
		if ( eventsEnabled ) {
			loadEventUrls();
			loadEventDateOptions();
		}
	};

	const handleFormCancel = () => {
		setIsFormOpen( false );
		setEditingEntry( null );
	};

	const handleMatch = ( entry ) => {
		setMatchingEntry( entry );
	};

	const handleUnmatch = ( entry ) => {
		setSuccess( null );
		setUnmatchingEntry( entry );
	};

	const handleUnmatchComplete = () => {
		setUnmatchingEntry( null );
		setSuccess( __( 'Entry unmatched successfully.', 'fair-finance' ) );
		loadEntries( { quiet: true } );
		loadUnbudgetedCount();
	};

	const handleUnmatchCancel = () => {
		setUnmatchingEntry( null );
	};

	const handleMatchComplete = () => {
		setMatchingEntry( null );
		setSuccess( __( 'Entry matched to transaction.', 'fair-finance' ) );
		loadEntries( { quiet: true } );
		loadUnbudgetedCount();
	};

	const handleMatchCancel = () => {
		setMatchingEntry( null );
	};

	const handleImport = () => {
		setIsImportOpen( true );
	};

	const handleImportComplete = () => {
		setIsImportOpen( false );
		setSuccess( __( 'Entries imported successfully.', 'fair-finance' ) );
		loadEntries( { quiet: true } );
		loadTotals();
		void loadTagTotals();
		loadUnbudgetedCount();
		if ( eventsEnabled ) {
			loadEventUrls();
			loadEventDateOptions();
		}
	};

	const handleImportCancel = () => {
		setIsImportOpen( false );
	};

	const handleSplit = ( entry ) => {
		setSplittingEntry( entry );
	};

	const handleSplitComplete = () => {
		const wasEdit =
			splittingEntry?.children && splittingEntry.children.length > 0;
		setSplittingEntry( null );
		setSuccess(
			wasEdit
				? __( 'Split updated successfully.', 'fair-finance' )
				: __( 'Entry split successfully.', 'fair-finance' )
		);
		loadEntries( { quiet: true } );
		loadTotals();
		// Allocation tags feed the suggestions and the tag chart, which is
		// hidden (and not loaded) while an entry is focused.
		loadTags();
		void loadTagTotals();
		loadUnbudgetedCount();
		if ( eventsEnabled ) {
			loadEventUrls();
			loadEventDateOptions();
		}
	};

	const handleSplitCancel = () => {
		setSplittingEntry( null );
	};

	const handleUnsplit = () =>
		unsplitEntry.run(
			async ( entry ) => {
				await apiFetch( {
					path: `/fair-finance/v1/financial-entries/${ entry.id }/split`,
					method: 'DELETE',
				} );
				setSplittingEntry( null );
				setError( null );
				setSuccess(
					sprintf(
						/* translators: %s: financial entry description */
						__( 'Entry “%s” unsplit.', 'fair-finance' ),
						entryLabel( entry )
					)
				);
				reloadAfterRemoval();
			},
			__( 'The entry could not be unsplit. Try again.', 'fair-finance' )
		);

	const handleTransfer = () => {
		setTransferEntry( null );
		setIsTransferOpen( true );
	};

	const handleEditTransfer = ( entry ) => {
		setTransferEntry( entry );
		setIsTransferOpen( true );
	};

	const handleTransferSave = () => {
		setIsTransferOpen( false );
		setTransferEntry( null );
		setSuccess(
			transferEntry
				? __( 'Transfer updated successfully.', 'fair-finance' )
				: __( 'Transfer created successfully.', 'fair-finance' )
		);
		loadEntries( { quiet: true } );
		loadTotals();
		void loadTagTotals();
		// A new or changed tag joins the suggestions and the tag filter.
		// loadTags() reports its own errors.
		void loadTags();
		loadUnbudgetedCount();
		if ( eventsEnabled ) {
			loadEventUrls();
			loadEventDateOptions();
		}
	};

	const handleTransferCancel = () => {
		setIsTransferOpen( false );
		setTransferEntry( null );
	};

	const toggleExpanded = useCallback( ( entryId ) => {
		setExpandedEntries( ( prev ) => ( {
			...prev,
			[ entryId ]: ! prev[ entryId ],
		} ) );
	}, [] );

	const actions = useMemo(
		() =>
			createActions(
				{
					onEdit: handleEdit,
					onEditSplit: handleSplit,
					onEditTransfer: handleEditTransfer,
					onMatch: handleMatch,
					onUnmatch: handleUnmatch,
					onDelete: deleteEntry.open,
				},
				( entry ) => {
					focusEntryIdRef.current = entry.id;
				}
			),
		// The handlers only call state setters.
		[]
	);

	const handleFilterChange = ( key, value ) => {
		setFilters( ( prev ) => ( { ...prev, [ key ]: value } ) );
		goToFirstPage();
	};

	/**
	 * Select a link: a local event date or a URL-only link. The other link
	 * field is cleared so list, totals and export all use one selection.
	 *
	 * @param {string} value Prefixed option value, or empty to clear.
	 */
	const handleEventFilterChange = ( value ) => {
		const eventDateId = value.startsWith( EVENT_DATE_PREFIX )
			? value.slice( EVENT_DATE_PREFIX.length )
			: '';
		const eventUrl = value.startsWith( EVENT_URL_PREFIX )
			? value.slice( EVENT_URL_PREFIX.length )
			: '';
		setFilters( ( prev ) => ( {
			...prev,
			event_date_id: eventDateId,
			event_url: eventUrl,
		} ) );
		goToFirstPage();
	};

	const handleChangeView = ( nextView ) => {
		const isSorted =
			nextView.sort.field !== sort.field ||
			nextView.sort.direction !== sort.direction;
		setView( isSorted ? { ...nextView, page: 1 } : nextView );
	};

	// Date and amount, so entries sharing a description stay distinguishable.
	const entrySummary = ( entry ) =>
		sprintf(
			/* translators: 1: entry date, 2: entry amount */
			__( 'Dated %1$s, %2$s.', 'fair-finance' ),
			entry.entry_date,
			formatAmount( entry.amount )
		);

	const budgetOptions = [
		{ label: __( 'All Budgets', 'fair-finance' ), value: '' },
		...budgets.map( ( budget ) => ( {
			label: budgetLabel( budget ),
			value: String( budget.id ),
		} ) ),
		{ label: __( 'Unbudgeted', 'fair-finance' ), value: 'none' },
	];

	const eventFilterOptions = buildEventFilterOptions( eventDates, eventUrls );

	const hasActiveFilters = Object.keys( DEFAULT_FILTERS ).some(
		( key ) => filters[ key ] !== DEFAULT_FILTERS[ key ]
	);

	const clearFilters = () => {
		setFilters( DEFAULT_FILTERS );
		goToFirstPage();
	};

	const TYPE_OPTIONS = [
		{ label: __( 'All Types', 'fair-finance' ), value: '' },
		{ label: __( 'Cost', 'fair-finance' ), value: 'cost' },
		{ label: __( 'Income', 'fair-finance' ), value: 'income' },
		{ label: __( 'Transfer', 'fair-finance' ), value: 'transfer' },
	];
	const optionLabel = ( options, value ) =>
		options.find( ( option ) => option.value === value )?.label ?? value;

	const budgetControl = (
		<SelectControl
			label={ __( 'Budget', 'fair-finance' ) }
			value={ filters.budget_id }
			options={ budgetOptions }
			onChange={ ( value ) => handleFilterChange( 'budget_id', value ) }
			__nextHasNoMarginBottom
			__next40pxDefaultSize
		/>
	);
	const typeControl = (
		<SelectControl
			label={ __( 'Type', 'fair-finance' ) }
			value={ filters.entry_type }
			options={ TYPE_OPTIONS }
			onChange={ ( value ) => handleFilterChange( 'entry_type', value ) }
			__nextHasNoMarginBottom
			__next40pxDefaultSize
		/>
	);
	const matchingControl = (
		<SelectControl
			label={ __( 'Matching', 'fair-finance' ) }
			value={ filters.unmatched ? 'unmatched' : '' }
			options={ [
				{ label: __( 'All', 'fair-finance' ), value: '' },
				{
					label: __( 'Unmatched Only', 'fair-finance' ),
					value: 'unmatched',
				},
			] }
			onChange={ ( value ) =>
				handleFilterChange( 'unmatched', value === 'unmatched' )
			}
			__nextHasNoMarginBottom
			__next40pxDefaultSize
		/>
	);
	const dateFromControl = (
		<TextControl
			label={ __( 'From Date', 'fair-finance' ) }
			value={ filters.date_from }
			onChange={ ( value ) => handleFilterChange( 'date_from', value ) }
			type="date"
			__nextHasNoMarginBottom
			__next40pxDefaultSize
		/>
	);
	const dateToControl = (
		<TextControl
			label={ __( 'To Date', 'fair-finance' ) }
			value={ filters.date_to }
			onChange={ ( value ) => handleFilterChange( 'date_to', value ) }
			type="date"
			__nextHasNoMarginBottom
			__next40pxDefaultSize
		/>
	);
	const linkOptions = [
		{ label: __( 'All Links', 'fair-finance' ), value: '' },
		...eventFilterOptions,
	];
	const linkControl = eventsEnabled && eventFilterOptions.length > 0 && (
		<SelectControl
			label={ __( 'Link', 'fair-finance' ) }
			value={ getEventFilterValue( filters ) }
			options={ linkOptions }
			onChange={ handleEventFilterChange }
			__nextHasNoMarginBottom
			__next40pxDefaultSize
		/>
	);
	// "No tag" is always offered, so the control shows even before any tag
	// exists. The reserved value `none` selects untagged entries.
	const tagOptions = [
		{ label: __( 'All Tags', 'fair-finance' ), value: '' },
		{ label: __( 'No tag', 'fair-finance' ), value: UNTAGGED },
		...tags.map( ( tag ) => ( { label: tag, value: tag } ) ),
	];
	const tagControl = (
		<SelectControl
			label={ __( 'Tag', 'fair-finance' ) }
			value={ filters.tag }
			options={ tagOptions }
			onChange={ ( value ) => handleFilterChange( 'tag', value ) }
			__nextHasNoMarginBottom
			__next40pxDefaultSize
		/>
	);

	// A link from another screen (e.g. an event date) may set a filter
	// before its options load; it is still named, by its stored value.
	const linkValue = getEventFilterValue( filters );
	const linkLabel =
		linkOptions.find( ( option ) => option.value === linkValue )?.label ??
		( filters.event_url ||
			sprintf(
				/* translators: %s: event date ID */
				__( 'Event date #%s', 'fair-finance' ),
				filters.event_date_id
			) );

	const appliedFilters = [];
	if ( filters.budget_id ) {
		appliedFilters.push(
			sprintf(
				/* translators: %s: budget name */
				__( 'Budget: %s', 'fair-finance' ),
				optionLabel( budgetOptions, filters.budget_id )
			)
		);
	}
	if ( filters.entry_type ) {
		appliedFilters.push(
			sprintf(
				/* translators: %s: entry type, e.g. "Cost" */
				__( 'Type: %s', 'fair-finance' ),
				optionLabel( TYPE_OPTIONS, filters.entry_type )
			)
		);
	}
	if ( filters.unmatched ) {
		appliedFilters.push( __( 'Unmatched only', 'fair-finance' ) );
	}
	if ( filters.date_from ) {
		appliedFilters.push(
			sprintf(
				/* translators: %s: a date, e.g. 2026-03-01 */
				__( 'From %s', 'fair-finance' ),
				filters.date_from
			)
		);
	}
	if ( filters.date_to ) {
		appliedFilters.push(
			sprintf(
				/* translators: %s: a date, e.g. 2026-03-31 */
				__( 'Until %s', 'fair-finance' ),
				filters.date_to
			)
		);
	}
	if ( filters.event_date_id || filters.event_url ) {
		appliedFilters.push(
			sprintf(
				/* translators: %s: event or link name */
				__( 'Link: %s', 'fair-finance' ),
				linkLabel
			)
		);
	}
	if ( filters.tag ) {
		appliedFilters.push(
			sprintf(
				/* translators: %s: tag */
				__( 'Tag: %s', 'fair-finance' ),
				filters.tag === UNTAGGED
					? __( 'No tag', 'fair-finance' )
					: filters.tag
			)
		);
	}

	const moreActive = MORE_FILTER_KEYS.filter(
		( key ) => filters[ key ] !== DEFAULT_FILTERS[ key ]
	).length;
	const moreFiltersLabel = moreActive
		? sprintf(
				/* translators: %d: number of active filters under More filters */
				_n(
					'More filters (%d active)',
					'More filters (%d active)',
					moreActive,
					'fair-finance'
				),
				moreActive
			)
		: __( 'More filters', 'fair-finance' );

	// The server pages top-level entries; split allocations shown under
	// them are not counted separately.
	const { first, last } = pageRange( page, perPage, pagination.total );
	const resultCountText =
		pagination.pages > 1
			? sprintf(
					/* translators: 1: first shown position, 2: last shown position, 3: number of entries */
					_n(
						'%1$d–%2$d of %3$d entry',
						'%1$d–%2$d of %3$d entries',
						pagination.total,
						'fair-finance'
					),
					first,
					last,
					pagination.total
				)
			: sprintf(
					/* translators: %d: number of entries */
					_n(
						'%d entry',
						'%d entries',
						pagination.total,
						'fair-finance'
					),
					pagination.total
				);

	const retryLoad = () => {
		loadEntries( { quiet: hasLoaded && entries.length > 0 } );
		loadTotals();
		void loadTagTotals();
	};

	const loadErrorMessage = loadError && (
		<TableMessage
			status="error"
			onRetry={ retryLoad }
			retryLabel={ __( 'Try again', 'fair-finance' ) }
		>
			{ loadError }
		</TableMessage>
	);

	let listBody = null;
	if ( focus.invalid ) {
		listBody = null;
	} else if ( entries.length > 0 ) {
		listBody = (
			<>
				{ loadErrorMessage }
				<div ref={ listRef }>
					<EntriesTable
						entries={ entries }
						budgets={ budgets }
						view={ view }
						onChangeView={ handleChangeView }
						total={ pagination.total }
						pages={ pagination.pages }
						actions={ actions }
						isLoading={ loading }
						expandedEntries={ expandedEntries }
						toggleExpanded={ toggleExpanded }
					/>
				</div>
			</>
		);
	} else if ( loading ) {
		listBody = (
			<TableMessage status="loading">
				{ __( 'Loading entries…', 'fair-finance' ) }
			</TableMessage>
		);
	} else if ( loadError ) {
		listBody = loadErrorMessage;
	} else if ( hasLoaded && focus.id !== null ) {
		listBody = (
			<TableMessage status="empty">
				{ sprintf(
					/* translators: %d: financial entry ID. */
					__(
						'Entry #%d was not found. It may have been deleted.',
						'fair-finance'
					),
					focus.id
				) }
			</TableMessage>
		);
	} else if ( hasLoaded && hasActiveFilters ) {
		listBody = (
			<TableMessage
				status="no-results"
				onClear={ clearFilters }
				clearLabel={ __( 'Clear filters', 'fair-finance' ) }
			>
				{ __(
					'No entries match the selected filters.',
					'fair-finance'
				) }
			</TableMessage>
		);
	} else if ( hasLoaded ) {
		listBody = (
			<TableMessage
				status="empty"
				actions={
					<>
						<Button variant="secondary" onClick={ handleCreate }>
							{ __( 'Add your first entry', 'fair-finance' ) }
						</Button>
						<Button variant="tertiary" onClick={ handleImport }>
							{ __( 'Import entries', 'fair-finance' ) }
						</Button>
					</>
				}
			>
				{ __(
					'No entries found. Add your first entry to start tracking costs and income.',
					'fair-finance'
				) }
			</TableMessage>
		);
	}

	return (
		<div className="wrap fair-finance-entries-page">
			<VStack spacing={ 4 }>
				<ListHeader
					ref={ headingRef }
					title={ __( 'Financial Entries', 'fair-finance' ) }
					actions={
						<>
							<Button variant="primary" onClick={ handleCreate }>
								{ __( 'Add Entry', 'fair-finance' ) }
							</Button>
							<Button
								variant="secondary"
								onClick={ handleTransfer }
							>
								{ __( 'Transfer', 'fair-finance' ) }
							</Button>
							<Button
								variant="secondary"
								onClick={ handleImport }
							>
								{ __( 'Import', 'fair-finance' ) }
							</Button>
							<Button
								variant="secondary"
								onClick={ exportCsv }
								disabled={
									exportLoading || entries.length === 0
								}
								isBusy={ exportLoading }
							>
								{ __( 'Export CSV', 'fair-finance' ) }
							</Button>
						</>
					}
				/>
				{ /* Totals Summary */ }
				{ ! focus.invalid && (
					<Card>
						<CardBody>
							<HStack
								justify="space-around"
								className="fair-finance-entries-summary"
							>
								<div style={ { textAlign: 'center' } }>
									<div
										style={ {
											fontSize: '24px',
											fontWeight: 'bold',
											color: '#d63638',
										} }
									>
										{ formatAmount( totals.total_cost ) }
									</div>
									<div style={ { color: '#666' } }>
										{ __( 'Total Costs', 'fair-finance' ) }
									</div>
								</div>
								<div style={ { textAlign: 'center' } }>
									<div
										style={ {
											fontSize: '24px',
											fontWeight: 'bold',
											color: '#007017',
										} }
									>
										{ formatAmount( totals.total_income ) }
									</div>
									<div style={ { color: '#666' } }>
										{ __( 'Total Income', 'fair-finance' ) }
									</div>
								</div>
								<div style={ { textAlign: 'center' } }>
									<div
										style={ {
											fontSize: '24px',
											fontWeight: 'bold',
											color:
												totals.balance >= 0
													? '#007017'
													: '#d63638',
										} }
									>
										{ formatAmount( totals.balance ) }
									</div>
									<div style={ { color: '#666' } }>
										{ __( 'Balance', 'fair-finance' ) }
									</div>
								</div>
							</HStack>
						</CardBody>
					</Card>
				) }

				{ /* Tag Chart (follows the filters, hidden while focused) */ }
				{ ! isFocused &&
					( tagChart.query !== tagChartQuery ||
						tagChart.status === 'loading' ) && (
						<Card>
							<CardBody>
								<HStack justify="flex-start" spacing={ 2 }>
									<Spinner />
									<span>
										{ __(
											'Loading tag chart…',
											'fair-finance'
										) }
									</span>
								</HStack>
							</CardBody>
						</Card>
					) }
				{ ! isFocused &&
					tagChart.query === tagChartQuery &&
					tagChart.status === 'error' && (
						<Notice status="error" isDismissible={ false }>
							{ __(
								'The tag chart could not be loaded.',
								'fair-finance'
							) }{ ' ' }
							<Button variant="link" onClick={ loadTagTotals }>
								{ __( 'Try again', 'fair-finance' ) }
							</Button>
						</Notice>
					) }
				{ ! isFocused &&
					tagChart.query === tagChartQuery &&
					tagChart.status === 'success' &&
					Object.keys( tagChart.data ).length > 0 && (
						<Card>
							<CardBody>
								<TagChart data={ tagChart.data } />
							</CardBody>
						</Card>
					) }

				{ /* Entries awaiting a budget (whole ledger) */ }
				<UnbudgetedCount
					state={ unbudgeted }
					onRetry={ loadUnbudgetedCount }
				/>

				{ /* Focused entry: replaces the filters */ }
				{ isFocused && (
					<Notice
						status={ focus.invalid ? 'error' : 'info' }
						isDismissible={ false }
						actions={ [
							{
								label: __( 'Show all entries', 'fair-finance' ),
								onClick: clearFocus,
								variant: 'secondary',
							},
						] }
					>
						{ focus.invalid
							? __(
									'This entry link is not valid.',
									'fair-finance'
								)
							: sprintf(
									/* translators: %d: financial entry ID. */
									__( 'Showing entry #%d', 'fair-finance' ),
									focus.id
								) }
					</Notice>
				) }

				{ /* Filters: frequent ones visible, the rest under More filters */ }
				{ ! isFocused && (
					<div>
						<ListToolbar
							actions={
								<>
									<MoreFiltersToggle
										panelId={ MORE_FILTERS_ID }
										isOpen={ moreFiltersOpen }
										onToggle={ () =>
											setMoreFiltersOpen(
												( open ) => ! open
											)
										}
										label={ moreFiltersLabel }
									/>
									{ hasActiveFilters && (
										<Button
											variant="tertiary"
											onClick={ () => {
												clearFilters();
												// This button goes away; keep
												// focus in the toolbar.
												document
													.querySelector(
														`[aria-controls="${ MORE_FILTERS_ID }"]`
													)
													?.focus();
											} }
										>
											{ __(
												'Clear filters',
												'fair-finance'
											) }
										</Button>
									) }
								</>
							}
							count={
								hasLoaded &&
								! loadError &&
								entries.length > 0 && (
									<ResultCount>
										{ resultCountText }
									</ResultCount>
								)
							}
							panel={
								<MoreFiltersPanel
									id={ MORE_FILTERS_ID }
									isOpen={ moreFiltersOpen }
									label={ __(
										'More filters',
										'fair-finance'
									) }
								>
									{ dateFromControl }
									{ dateToControl }
									{ linkControl }
									{ tagControl }
								</MoreFiltersPanel>
							}
						>
							<ListToolbarField>
								{ budgetControl }
							</ListToolbarField>
							<ListToolbarField>{ typeControl }</ListToolbarField>
							<ListToolbarField>
								{ matchingControl }
							</ListToolbarField>
						</ListToolbar>
						<AppliedFilters
							label={ __( 'Applied filters:', 'fair-finance' ) }
							items={ appliedFilters }
						/>
					</div>
				) }

				{ /* Notices */ }
				{ error && (
					<Notice
						status="error"
						isDismissible
						onRemove={ () => setError( null ) }
					>
						{ error }
					</Notice>
				) }

				{ success && (
					<Notice
						status="success"
						isDismissible
						onRemove={ () => setSuccess( null ) }
					>
						{ success }
					</Notice>
				) }

				{ listBody }
			</VStack>

			{ /* Entry Form Modal */ }
			{ isFormOpen && (
				<EntryForm
					entry={ editingEntry }
					budgets={ budgets }
					eventsEnabled={ eventsEnabled }
					tags={ tags }
					onSave={ handleFormSave }
					onCancel={ handleFormCancel }
				/>
			) }

			{ /* Match Modal */ }
			{ matchingEntry && (
				<MatchModal
					entry={ matchingEntry }
					onMatch={ handleMatchComplete }
					onCancel={ handleMatchCancel }
				/>
			) }

			{ /* Unmatch Modal */ }
			{ unmatchingEntry && (
				<UnmatchModal
					entry={ unmatchingEntry }
					onUnmatched={ handleUnmatchComplete }
					onCancel={ handleUnmatchCancel }
				/>
			) }

			{ /* Import Modal */ }
			{ isImportOpen && (
				<ImportModal
					onImport={ handleImportComplete }
					onCancel={ handleImportCancel }
				/>
			) }

			{ /* Split Modal */ }
			{ splittingEntry && (
				<SplitModal
					entry={ splittingEntry }
					budgets={ budgets }
					tags={ tags }
					eventsEnabled={ eventsEnabled }
					onSplit={ handleSplitComplete }
					onCancel={ handleSplitCancel }
					onUnsplit={ () => unsplitEntry.open( splittingEntry ) }
					// Rendered inside the split editor: a sibling modal would
					// dismiss it, losing its edits when the unsplit is cancelled.
					confirmation={
						unsplitEntry.target && (
							<ConfirmActionModal
								title={ sprintf(
									/* translators: %s: financial entry description */
									__( 'Unsplit entry — %s', 'fair-finance' ),
									entryLabel( unsplitEntry.target )
								) }
								confirmLabel={ __(
									'Unsplit entry',
									'fair-finance'
								) }
								busyLabel={ __(
									'Unsplitting…',
									'fair-finance'
								) }
								isDestructive
								isBusy={ unsplitEntry.isBusy }
								error={ unsplitEntry.error }
								onConfirm={ handleUnsplit }
								onCancel={ unsplitEntry.close }
							>
								<p>{ entrySummary( unsplitEntry.target ) }</p>
								<p>
									{ sprintf(
										/* translators: %d: number of split allocations */
										_n(
											'This deletes its %d allocation:',
											'This deletes all %d of its allocations:',
											unsplitEntry.target.children
												?.length || 0,
											'fair-finance'
										),
										unsplitEntry.target.children?.length ||
											0
									) }
								</p>
								<ul>
									{ (
										unsplitEntry.target.children || []
									).map( ( child ) => (
										<li key={ child.id }>
											{ sprintf(
												/* translators: 1: allocation amount, 2: budget name */
												__(
													'%1$s to %2$s',
													'fair-finance'
												),
												formatAmount( child.amount ),
												child.budget_id
													? getBudgetName(
															budgets,
															child.budget_id
														)
													: __(
															'Unbudgeted',
															'fair-finance'
														)
											) }
										</li>
									) ) }
								</ul>
								<p>
									{ __(
										'The entry itself and its matched transactions are kept. You can split it again later.',
										'fair-finance'
									) }
								</p>
							</ConfirmActionModal>
						)
					}
				/>
			) }

			{ deleteEntry.target && (
				<ConfirmActionModal
					title={ sprintf(
						'transfer' === deleteEntry.target.entry_type
							? /* translators: %s: transfer description */
								__( 'Delete transfer — %s', 'fair-finance' )
							: /* translators: %s: financial entry description */
								__( 'Delete entry — %s', 'fair-finance' ),
						entryLabel( deleteEntry.target )
					) }
					confirmLabel={
						'transfer' === deleteEntry.target.entry_type
							? __( 'Delete transfer', 'fair-finance' )
							: __( 'Delete entry', 'fair-finance' )
					}
					busyLabel={ __( 'Deleting…', 'fair-finance' ) }
					isDestructive
					isBusy={ deleteEntry.isBusy }
					error={ deleteEntry.error }
					onConfirm={ handleDelete }
					onCancel={ deleteEntry.close }
				>
					<p>{ entrySummary( deleteEntry.target ) }</p>
					{ 'transfer' === deleteEntry.target.entry_type && (
						<p>
							{ __(
								'Both of its budget allocations are deleted with it.',
								'fair-finance'
							) }
						</p>
					) }
					{ deleteEntry.target.transaction_ids?.length > 0 && (
						<p>
							{ sprintf(
								/* translators: %d: number of matched transactions */
								_n(
									'It is matched to %d transaction, which is not deleted.',
									'It is matched to %d transactions, which are not deleted.',
									deleteEntry.target.transaction_ids.length,
									'fair-finance'
								),
								deleteEntry.target.transaction_ids.length
							) }
						</p>
					) }
					<p>{ __( 'This cannot be undone.', 'fair-finance' ) }</p>
				</ConfirmActionModal>
			) }

			{ /* Transfer Modal */ }
			{ isTransferOpen && (
				<TransferModal
					entry={ transferEntry }
					budgets={ budgets }
					tags={ tags }
					eventsEnabled={ eventsEnabled }
					onSave={ handleTransferSave }
					onCancel={ handleTransferCancel }
				/>
			) }
		</div>
	);
};

export default EntriesApp;
