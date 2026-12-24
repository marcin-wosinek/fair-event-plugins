/**
 * WordPress dependencies
 */
import {
	useState,
	useEffect,
	useCallback,
	useMemo,
	useRef,
	Fragment,
} from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import {
	Notice,
	SelectControl,
	TextControl,
	Button,
} from '@wordpress/components';
import { DataViews } from '@wordpress/dataviews';
import {
	StatusLabel,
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
import { decodeEntityText } from 'fair-events-shared/src/event-utils.js';

/**
 * Internal dependencies
 */
import ImportTransactionsModal from './components/ImportTransactionsModal.js';
import MollieFeeFeedback from '../external-updates/components/MollieFeeFeedback.js';
import useMollieFeeLoad from '../external-updates/useMollieFeeLoad.js';

const STATUS_OPTIONS = [
	{ label: __( 'All statuses', 'fair-payments-connector' ), value: '' },
	{ label: __( 'Paid', 'fair-payments-connector' ), value: 'paid' },
	{ label: __( 'Pending', 'fair-payments-connector' ), value: 'pending' },
	{ label: __( 'Open', 'fair-payments-connector' ), value: 'open' },
	{ label: __( 'Failed', 'fair-payments-connector' ), value: 'failed' },
	{ label: __( 'Canceled', 'fair-payments-connector' ), value: 'canceled' },
	{ label: __( 'Expired', 'fair-payments-connector' ), value: 'expired' },
	{ label: __( 'Draft', 'fair-payments-connector' ), value: 'draft' },
	{
		label: __( 'Pending payment', 'fair-payments-connector' ),
		value: 'pending_payment',
	},
];

const MODE_OPTIONS = [
	{ label: __( 'Live', 'fair-payments-connector' ), value: 'live' },
	{ label: __( 'Test', 'fair-payments-connector' ), value: 'test' },
	{ label: __( 'All modes', 'fair-payments-connector' ), value: '' },
];

// What the screen shows before the organizer changes anything, and what
// "Reset filters" returns to.
const DEFAULT_CRITERIA = {
	status: 'paid',
	mode: 'live',
	search: '',
	dateFrom: '',
	dateTo: '',
	amountMin: '',
	amountMax: '',
};

const DEFAULT_QUERY = {
	criteria: DEFAULT_CRITERIA,
	page: 1,
	orderby: 'created_at',
	order: 'desc',
};

// `query` is the query object these rows answer, so rows from a previous
// query are never presented as matching a newer one.
const EMPTY_RESULT = { transactions: [], total: 0, pages: 0, query: null };

// Every criterion off: nothing is hidden, so no rows means no transactions.
const UNFILTERED_CRITERIA = { ...DEFAULT_CRITERIA, status: '', mode: '' };

// Transactions per page, as requested from the server.
const PER_PAGE = 50;

// The endpoint refuses longer searches.
const MAX_SEARCH_LENGTH = 200;

// Typing an amount reloads the list after this pause, like DataViews.Search.
const TYPING_DELAY = 250;

const MORE_FILTERS_ID = 'fair-payments-transactions-more-filters';

// Criteria kept under More filters; Search, Status and Mode stay visible.
const MORE_CRITERIA = [ 'dateFrom', 'dateTo', 'amountMin', 'amountMax' ];

const AMOUNT_PATTERN = /^\d{1,9}(\.\d{1,2})?$/;

const DEFAULT_LAYOUTS = { table: {} };

// The parts of the view that never change; sort, page and search follow the
// screen's own state. The sortable fields' IDs are the endpoint's `orderby`
// values.
const BASE_VIEW = {
	type: 'table',
	perPage: PER_PAGE,
	filters: [],
	titleField: 'id',
	descriptionField: 'description',
	fields: [ 'person', 'created_at', 'amount', 'status', 'entries' ],
	layout: {
		enableMoving: false,
		styles: { amount: { align: 'end' } },
	},
};

const sameCriteria = ( a, b ) =>
	Object.keys( DEFAULT_CRITERIA ).every( ( key ) => a[ key ] === b[ key ] );

const trimCriteria = ( criteria ) => ( {
	...criteria,
	search: criteria.search.trim(),
	amountMin: criteria.amountMin.trim(),
	amountMax: criteria.amountMax.trim(),
} );

const optionLabel = ( options, value ) =>
	options.find( ( option ) => option.value === value )?.label ?? value;

/**
 * Validate criteria the same way the REST endpoint does.
 *
 * @param {Object} criteria Draft criteria.
 * @return {Object} Message per invalid field; empty when the criteria can be applied.
 */
const getCriteriaErrors = ( criteria ) => {
	const errors = {};
	const { search, amountMin, amountMax, dateFrom, dateTo } =
		trimCriteria( criteria );

	// Counted in characters, not UTF-16 units, as the server does.
	if ( [ ...search ].length > MAX_SEARCH_LENGTH ) {
		errors.search = __(
			'Enter a search of at most 200 characters.',
			'fair-payments-connector'
		);
	}

	[
		[ 'amountMin', amountMin ],
		[ 'amountMax', amountMax ],
	].forEach( ( [ key, value ] ) => {
		if ( value !== '' && ! AMOUNT_PATTERN.test( value ) ) {
			errors[ key ] = __(
				'Enter an amount of zero or more with at most two decimal places.',
				'fair-payments-connector'
			);
		}
	} );

	if (
		! errors.amountMin &&
		! errors.amountMax &&
		amountMin !== '' &&
		amountMax !== '' &&
		Number( amountMin ) > Number( amountMax )
	) {
		errors.amountMax = __(
			'The maximum amount must not be less than the minimum amount.',
			'fair-payments-connector'
		);
	}

	if ( dateFrom && dateTo && dateFrom > dateTo ) {
		errors.dateTo = __(
			'The end date must be on or after the start date.',
			'fair-payments-connector'
		);
	}

	return errors;
};

/**
 * One translatable label per applied criterion.
 *
 * @param {Object} criteria Applied criteria.
 * @return {string[]} Labels.
 */
const describeCriteria = ( criteria ) => {
	const labels = [
		sprintf(
			// translators: %s is the selected transaction status, e.g. "Paid".
			__( 'Status: %s', 'fair-payments-connector' ),
			optionLabel( STATUS_OPTIONS, criteria.status )
		),
		sprintf(
			// translators: %s is the selected payment mode, e.g. "Live".
			__( 'Mode: %s', 'fair-payments-connector' ),
			optionLabel( MODE_OPTIONS, criteria.mode )
		),
	];

	if ( criteria.search ) {
		labels.push(
			sprintf(
				// translators: %s is the text the organizer searched for.
				__( 'Search: %s', 'fair-payments-connector' ),
				criteria.search
			)
		);
	}
	if ( criteria.dateFrom ) {
		labels.push(
			sprintf(
				// translators: %s is a date, e.g. 2026-03-01.
				__( 'From %s', 'fair-payments-connector' ),
				criteria.dateFrom
			)
		);
	}
	if ( criteria.dateTo ) {
		labels.push(
			sprintf(
				// translators: %s is a date, e.g. 2026-03-31.
				__( 'Until %s', 'fair-payments-connector' ),
				criteria.dateTo
			)
		);
	}
	if ( criteria.amountMin !== '' ) {
		labels.push(
			sprintf(
				// translators: %s is an amount, e.g. 10.00.
				__( 'Amount at least %s', 'fair-payments-connector' ),
				criteria.amountMin
			)
		);
	}
	if ( criteria.amountMax !== '' ) {
		labels.push(
			sprintf(
				// translators: %s is an amount, e.g. 50.00.
				__( 'Amount at most %s', 'fair-payments-connector' ),
				criteria.amountMax
			)
		);
	}

	return labels;
};

const buildListPath = ( { criteria, page, orderby, order } ) => {
	const params = new URLSearchParams();
	params.append( 'page', page );
	params.append( 'per_page', PER_PAGE );
	[
		[ 'status', criteria.status ],
		[ 'mode', criteria.mode ],
		[ 'search', criteria.search ],
		[ 'date_from', criteria.dateFrom ],
		[ 'date_to', criteria.dateTo ],
		[ 'amount_min', criteria.amountMin ],
		[ 'amount_max', criteria.amountMax ],
	].forEach( ( [ name, value ] ) => {
		if ( value !== '' ) {
			params.append( name, value );
		}
	} );
	params.append( 'orderby', orderby );
	params.append( 'order', order );

	return `/fair-payments-connector/v1/transactions?${ params.toString() }`;
};

const FIELD_ERROR_STYLE = { color: '#d63638' };

const STATUS_TONES = {
	paid: 'success',
	failed: 'error',
	canceled: 'error',
	expired: 'error',
	open: 'warning',
	pending: 'warning',
	pending_payment: 'warning',
};

/**
 * Translated sentence-case status text; an unknown stored value is shown
 * as recorded, capitalized.
 *
 * @param {string} status Stored status.
 * @return {string} Label.
 */
const statusLabel = ( status ) => {
	const known = STATUS_OPTIONS.find(
		( option ) => option.value !== '' && option.value === status
	);
	if ( known ) {
		return known.label;
	}
	return status ? status.charAt( 0 ).toUpperCase() + status.slice( 1 ) : '—';
};

/**
 * Amount with two decimals and its currency, or a dash when missing. Zero
 * stays "0.00", so a recorded zero fee is told apart from a missing one.
 *
 * @param {number|null} amount   Amount.
 * @param {string}      currency Currency code.
 * @return {string} Formatted amount.
 */
const formatMoney = ( amount, currency ) =>
	amount === null || amount === undefined || Number.isNaN( Number( amount ) )
		? '—'
		: `${ Number( amount ).toFixed( 2 ) } ${ currency }`;

const transactionUrl = ( id ) =>
	`admin.php?page=fair-payments-connector-transaction&transaction_id=${ id }`;

// DataViews compares selected IDs as strings.
const getTransactionId = ( transaction ) => String( transaction.id );

const renderPerson = ( { item: t } ) => {
	let person = t.user_name || '—';
	if ( t.participant ) {
		person = (
			<a href={ t.participant.admin_url }>
				{ t.participant.name ||
					t.participant.email ||
					`#${ t.participant.id }` }
			</a>
		);
	}
	return (
		<span className="fair-payments-transactions__person">{ person }</span>
	);
};

const renderAmount = ( { item: t } ) => (
	<div className="fair-payments-transactions__amount">
		<span className="fair-payments-transactions__amount-main">
			{ formatMoney( t.amount, t.currency ) }
		</span>
		<span className="fair-payments-transactions__fee">
			{ sprintf(
				// translators: %s is the Mollie fee with its currency, e.g. "0.54 EUR", or "—" when not recorded.
				__( 'Mollie fee: %s', 'fair-payments-connector' ),
				formatMoney( t.mollie_fee, t.currency )
			) }
		</span>
		<span className="fair-payments-transactions__fee">
			{ sprintf(
				// translators: %s is the integration fee with its currency, e.g. "0.90 EUR", or "—" when not recorded.
				__( 'Integration fee: %s', 'fair-payments-connector' ),
				formatMoney( t.application_fee, t.currency )
			) }
		</span>
	</div>
);

const renderStatus = ( { item: t } ) => (
	<div className="fair-payments-transactions__status">
		<StatusLabel tone={ STATUS_TONES[ t.status ] }>
			{ statusLabel( t.status ) }
		</StatusLabel>
		<span
			className={ `fair-payments-transactions__mode fair-payments-transactions__mode--${
				t.testmode ? 'test' : 'live'
			}` }
		>
			{ t.testmode
				? __( 'Test mode', 'fair-payments-connector' )
				: __( 'Live mode', 'fair-payments-connector' ) }
		</span>
	</div>
);

/**
 * Column definitions. Filters live in the toolbar and every column stays
 * visible, so DataViews' own filter and hiding controls are off.
 *
 * @param {string|undefined} financeEntriesUrl Fair Finance entries screen, or
 *                                             undefined while it is inactive.
 * @return {Object[]} DataViews fields.
 */
const getFields = ( financeEntriesUrl ) =>
	[
		{
			id: 'id',
			label: __( 'Transaction', 'fair-payments-connector' ),
			enableSorting: true,
			// Also names the row's checkbox: "Select #42".
			getValue: ( { item } ) => `#${ item.id }`,
			render: ( { item } ) => (
				<a
					className="fair-payments-transactions__reference"
					href={ transactionUrl( item.id ) }
				>
					{ `#${ item.id }` }
				</a>
			),
		},
		{
			id: 'description',
			label: __( 'Description', 'fair-payments-connector' ),
			render: ( { item } ) => (
				<span className="fair-payments-transactions__description">
					{ decodeEntityText( item.description ) ||
						__( '(no description)', 'fair-payments-connector' ) }
				</span>
			),
		},
		{
			id: 'person',
			label: __( 'Person', 'fair-payments-connector' ),
			render: renderPerson,
		},
		{
			id: 'created_at',
			label: __( 'Date', 'fair-payments-connector' ),
			enableSorting: true,
			render: ( { item } ) => (
				<span className="fair-payments-transactions__date">
					{ item.created_at }
				</span>
			),
		},
		{
			id: 'amount',
			label: __( 'Amount', 'fair-payments-connector' ),
			enableSorting: true,
			render: renderAmount,
		},
		{
			id: 'status',
			label: __( 'Status', 'fair-payments-connector' ),
			enableSorting: true,
			render: renderStatus,
		},
		{
			id: 'entries',
			label: __( 'Entry', 'fair-payments-connector' ),
			render: ( { item } ) => {
				if ( ! item.entry_ids || item.entry_ids.length === 0 ) {
					return '—';
				}
				return (
					<span>
						{ item.entry_ids.map( ( entryId, index ) => (
							<Fragment key={ entryId }>
								{ index > 0 && ', ' }
								{ financeEntriesUrl ? (
									<a
										href={ `${ financeEntriesUrl }&entry_id=${ entryId }` }
									>
										{ `#${ entryId }` }
									</a>
								) : (
									`#${ entryId }`
								) }
							</Fragment>
						) ) }
					</span>
				);
			},
		},
	].map( ( field ) => ( {
		enableSorting: false,
		enableHiding: false,
		filterBy: false,
		...field,
	} ) );

/**
 * Download transactions as `transactions.json`, the format Import reads.
 *
 * @param {Object[]} transactions Transactions in display order.
 */
const downloadTransactions = ( transactions ) => {
	const sourceDomain = window.location.hostname;
	const toExport = transactions.map( ( t ) => ( {
		amount: t.amount,
		currency: t.currency,
		mollie_fee: t.mollie_fee,
		application_fee: t.application_fee,
		status: t.status,
		testmode: t.testmode,
		description: t.description,
		created_at: t.created_at,
		mollie_payment_id: t.mollie_payment_id,
		source_domain: sourceDomain,
		detail_url: t.event_url || '',
		event_date_id: t.event_date_id ?? null,
	} ) );

	const blob = new Blob( [ JSON.stringify( toExport, null, 2 ) ], {
		type: 'application/json',
	} );
	const url = URL.createObjectURL( blob );
	const a = document.createElement( 'a' );
	a.href = url;
	a.download = 'transactions.json';
	a.click();
	URL.revokeObjectURL( url );
};

const TransactionsApp = () => {
	// Present only while Fair Finance is active; entry references stay plain
	// text otherwise so no link points at a missing screen.
	const financeEntriesUrl = window.fairPaymentTransactions?.financeEntriesUrl;
	// What the filter controls show. Valid edits move into the query on their
	// own; invalid ones stay here until they are corrected.
	const [ draft, setDraft ] = useState( DEFAULT_CRITERIA );
	const [ query, setQuery ] = useState( DEFAULT_QUERY );
	const [ result, setResult ] = useState( EMPTY_RESULT );
	const [ loading, setLoading ] = useState( true );
	// Like the result, a failure and a selection belong to one query.
	const [ failure, setFailure ] = useState( { query: null, message: '' } );
	const [ selection, setSelection ] = useState( { query: null, ids: [] } );
	const [ success, setSuccess ] = useState( null );
	const [ isImportModalOpen, setIsImportModalOpen ] = useState( false );
	const [ loadingFees, setLoadingFees ] = useState( false );
	const [ moreFiltersOpen, setMoreFiltersOpen ] = useState( false );
	// Remounts DataViews.Search: the only way to drop text it has not
	// reported yet.
	const [ searchKey, setSearchKey ] = useState( 0 );
	// A ref closes the gap before re-render, so a double click can't start
	// two fee runs.
	const feesBusyRef = useRef( false );
	const queryRef = useRef( query );
	// The newest draft, for edits combined after a pause.
	const draftRef = useRef( draft );
	const typingTimerRef = useRef( null );
	// Identifies the newest list request, so an older response arriving late
	// can't replace newer results.
	const requestRef = useRef( 0 );
	const listRef = useRef( null );
	const importButtonRef = useRef( null );
	// Finds the control that gets focus back once the list has settled.
	const focusAfterLoadRef = useRef( null );
	const focusSearchRef = useRef( false );

	// Rows are shown only for the query that produced them. A refresh of the
	// same query (retry, fee load, import) keeps them on screen; a new
	// filter, sort or page hides them until its own response arrives.
	const isCurrent = result.query === query;
	const transactions = isCurrent ? result.transactions : [];
	const loadError = failure.query === query ? failure.message : null;
	const isBusy = loading || ( ! isCurrent && ! loadError );
	const { criteria } = query;
	const draftErrors = getCriteriaErrors( draft );
	const isPaused = Object.keys( draftErrors ).length > 0;

	// One-use success marker set by the transaction detail page after a
	// deletion redirect; shown once and stripped so a refresh doesn't repeat it.
	useEffect( () => {
		const params = new URLSearchParams( window.location.search );
		if ( ! params.get( 'transaction_deleted' ) ) {
			return;
		}

		setSuccess(
			__(
				'Transaction deleted. The payment in Mollie or any other external service was not changed.',
				'fair-payments-connector'
			)
		);

		params.delete( 'transaction_deleted' );
		const remaining = params.toString();
		window.history.replaceState(
			{},
			'',
			window.location.pathname +
				( remaining ? `?${ remaining }` : '' ) +
				window.location.hash
		);
	}, [] );

	const loadTransactions = useCallback( async () => {
		const requestId = ++requestRef.current;
		const requested = queryRef.current;
		setLoading( true );
		setFailure( { query: null, message: '' } );

		try {
			const data = await apiFetch( {
				path: buildListPath( requested ),
			} );
			if ( requestId !== requestRef.current ) {
				return;
			}

			setResult( {
				transactions: data.transactions,
				total: data.total,
				pages: data.pages,
				query: requested,
			} );
			// A refresh keeps only the selected rows that are still shown.
			const visibleIds = new Set(
				data.transactions.map( getTransactionId )
			);
			setSelection( ( prev ) => ( {
				...prev,
				ids: prev.ids.filter( ( id ) => visibleIds.has( id ) ),
			} ) );
		} catch ( err ) {
			if ( requestId !== requestRef.current ) {
				return;
			}

			// Keep the rows and selection already shown; a failure of a new
			// query has none of its own, since they belong to the old one.
			setFailure( {
				query: requested,
				message:
					err.message ||
					__(
						'Failed to load transactions.',
						'fair-payments-connector'
					),
			} );
		} finally {
			if ( requestId === requestRef.current ) {
				setLoading( false );
			}
		}
	}, [] );

	useEffect( () => {
		queryRef.current = query;
		loadTransactions();
	}, [ query, loadTransactions ] );

	useEffect( () => () => clearTimeout( typingTimerRef.current ), [] );

	// Sorting unmounts the header that was used, and an import can replace
	// the button that opened it. Hand focus back once the list has settled,
	// unless the user has moved on by then.
	useEffect( () => {
		if ( isBusy || isImportModalOpen || ! focusAfterLoadRef.current ) {
			return;
		}
		const findTarget = focusAfterLoadRef.current;
		focusAfterLoadRef.current = null;
		const { activeElement } = document;
		if ( ! activeElement || activeElement === document.body ) {
			findTarget()?.focus();
		}
	}, [ isBusy, isImportModalOpen, result ] );

	// Clear filters removes itself; the search field is always there.
	useEffect( () => {
		if ( focusSearchRef.current ) {
			focusSearchRef.current = false;
			listRef.current?.querySelector( 'input[type="search"]' )?.focus();
		}
	}, [ searchKey ] );

	// Page and sort changes keep the criteria. Every new query object loads
	// its own rows and leaves the selection made on the previous ones behind.
	const changeQuery = ( changes ) =>
		setQuery( ( prev ) => ( { ...prev, ...changes } ) );

	// Move the newest draft into the query, unless a value is invalid or the
	// list already answers it.
	const applyDraft = () => {
		clearTimeout( typingTimerRef.current );
		const applied = trimCriteria( draftRef.current );
		if ( Object.keys( getCriteriaErrors( applied ) ).length > 0 ) {
			return;
		}
		setQuery( ( prev ) =>
			sameCriteria( prev.criteria, applied )
				? prev
				: { ...prev, criteria: applied, page: 1 }
		);
	};

	const updateDraft = ( changes ) => {
		clearTimeout( typingTimerRef.current );
		draftRef.current = { ...draftRef.current, ...changes };
		setDraft( draftRef.current );
	};

	const setFilter = ( field ) => ( value ) => {
		updateDraft( { [ field ]: value } );
		applyDraft();
	};

	const setTypedFilter = ( field ) => ( value ) => {
		updateDraft( { [ field ]: value } );
		typingTimerRef.current = setTimeout( applyDraft, TYPING_DELAY );
	};

	// Reset and Clear replace every criterion at once, drop pending typing
	// and reload even when nothing changed.
	const replaceCriteria = ( next ) => {
		updateDraft( next );
		setSearchKey( ( key ) => key + 1 );
		changeQuery( { criteria: next, page: 1 } );
	};
	const handleReset = () => replaceCriteria( DEFAULT_CRITERIA );
	const handleClear = () => {
		focusSearchRef.current = true;
		replaceCriteria( UNFILTERED_CRITERIA );
	};

	const handleFilterSubmit = ( event ) => {
		event.preventDefault();
		applyDraft();
	};

	const fieldHelp = ( field, help ) =>
		draftErrors[ field ] ? (
			<span style={ FIELD_ERROR_STYLE }>{ draftErrors[ field ] }</span>
		) : (
			help
		);

	// The fee run is logged on External Updates like any other; this page
	// scopes it with the displayed Mode and refreshes the list when it ends.
	const feeLoad = useMollieFeeLoad( {
		onBegin: () => {
			if ( feesBusyRef.current ) {
				return false;
			}
			feesBusyRef.current = true;
			setLoadingFees( true );
			return true;
		},
		onEnd: () => {
			feesBusyRef.current = false;
			setLoadingFees( false );
			loadTransactions();
		},
	} );

	const handleImported = ( message ) => {
		setSuccess( message );
		setIsImportModalOpen( false );
		focusAfterLoadRef.current = () => importButtonRef.current;
		loadTransactions();
	};

	const fields = useMemo(
		() => getFields( financeEntriesUrl ),
		[ financeEntriesUrl ]
	);

	const actions = useMemo(
		() => [
			{
				id: 'view',
				label: __( 'View details', 'fair-payments-connector' ),
				isPrimary: true,
				callback: ( [ item ] ) => {
					window.location.href = transactionUrl( item.id );
				},
			},
			{
				id: 'export',
				label: __( 'Export', 'fair-payments-connector' ),
				supportsBulk: true,
				disabled: isBusy,
				callback: ( items ) => {
					downloadTransactions( items );
					setSuccess(
						// translators: %d is the number of exported transactions
						__(
							'%d transaction(s) exported.',
							'fair-payments-connector'
						).replace( '%d', items.length )
					);
				},
			},
		],
		[ isBusy ]
	);

	const view = useMemo(
		() => ( {
			...BASE_VIEW,
			search: draft.search,
			page: query.page,
			sort: { field: query.orderby, direction: query.order },
		} ),
		[ draft.search, query.page, query.orderby, query.order ]
	);

	const handleChangeView = ( nextView ) => {
		// DataViews also asks for page one here; applying the draft does it.
		if ( nextView.search !== view.search ) {
			setFilter( 'search' )( nextView.search );
			return;
		}

		const { field, direction } = nextView.sort;
		if ( field !== query.orderby || direction !== query.order ) {
			focusAfterLoadRef.current = () =>
				listRef.current?.querySelector( 'th[aria-sort] button' );
			changeQuery( { orderby: field, order: direction } );
			return;
		}

		if ( nextView.page !== query.page ) {
			changeQuery( { page: nextView.page } );
		}
	};

	const isUnfiltered = sameCriteria( criteria, UNFILTERED_CRITERIA );
	let emptyMessage;
	if ( isUnfiltered ) {
		emptyMessage = (
			<TableMessage
				status="empty"
				actions={
					<Button
						variant="secondary"
						onClick={ () => setIsImportModalOpen( true ) }
					>
						{ __(
							'Import transactions',
							'fair-payments-connector'
						) }
					</Button>
				}
			>
				{ __(
					'No transactions yet. Payments appear here once someone pays or after an import.',
					'fair-payments-connector'
				) }
			</TableMessage>
		);
	} else {
		emptyMessage = (
			<TableMessage
				status="no-results"
				onClear={ handleClear }
				clearLabel={ __( 'Clear filters', 'fair-payments-connector' ) }
			>
				{ sameCriteria( criteria, DEFAULT_CRITERIA )
					? __(
							'No paid live transactions. Change the Status or Mode filter to see other transactions.',
							'fair-payments-connector'
						)
					: __(
							'No transactions match these filters. Change them or select “Reset filters”.',
							'fair-payments-connector'
						) }
			</TableMessage>
		);
	}

	// An error under More filters keeps the panel open, so the reason the
	// list stopped following the filters stays visible.
	const moreHasError = MORE_CRITERIA.some( ( key ) => draftErrors[ key ] );
	const isMoreOpen = moreFiltersOpen || moreHasError;
	const moreActive = MORE_CRITERIA.filter(
		( key ) => draft[ key ].trim() !== ''
	).length;
	const moreFiltersLabel = moreActive
		? sprintf(
				// translators: %d is the number of filled-in filters under More filters.
				_n(
					'More filters (%d active)',
					'More filters (%d active)',
					moreActive,
					'fair-payments-connector'
				),
				moreActive
			)
		: __( 'More filters', 'fair-payments-connector' );

	const { first, last } = pageRange( query.page, PER_PAGE, result.total );
	let resultCountText = null;
	if ( isCurrent && result.total > 0 ) {
		resultCountText =
			result.pages > 1
				? sprintf(
						// translators: 1: first shown position, 2: last shown position, 3: number of transactions matching the applied filters.
						_n(
							'%1$d–%2$d of %3$d transaction',
							'%1$d–%2$d of %3$d transactions',
							result.total,
							'fair-payments-connector'
						),
						first,
						last,
						result.total
					)
				: sprintf(
						// translators: %d is the number of transactions matching the applied filters.
						_n(
							'%d transaction',
							'%d transactions',
							result.total,
							'fair-payments-connector'
						),
						result.total
					);
	}

	const paginationInfo = useMemo(
		() => ( { totalItems: result.total, totalPages: result.pages } ),
		[ result.total, result.pages ]
	);
	// The table shows rows, or why there are none; a query without an answer
	// yet has neither.
	const showLayout =
		transactions.length > 0 || ( isCurrent && ! isBusy && ! loadError );
	// Stays mounted while another page loads, so the button that was used
	// keeps focus; hidden when that load fails.
	const showFooter = result.pages > 1 && ( isCurrent || ! loadError );

	return (
		<div className="wrap fair-payments-transactions">
			<ListHeader
				title={ __(
					'Payment Transactions',
					'fair-payments-connector'
				) }
				actions={
					<>
						<Button
							ref={ importButtonRef }
							variant="secondary"
							onClick={ () => setIsImportModalOpen( true ) }
						>
							{ __( 'Import', 'fair-payments-connector' ) }
						</Button>
						<Button
							variant="secondary"
							onClick={ () => feeLoad.load( criteria.mode ) }
							isBusy={ loadingFees }
							disabled={ loadingFees }
							accessibleWhenDisabled
						>
							{ loadingFees
								? __(
										'Loading fees…',
										'fair-payments-connector'
									)
								: __(
										'Load missing Mollie fees',
										'fair-payments-connector'
									) }
						</Button>
					</>
				}
			/>

			<section
				ref={ listRef }
				aria-label={ __(
					'Payment transactions',
					'fair-payments-connector'
				) }
			>
				{ /*
				 * `isLoading` is for refreshes only: while it is set,
				 * DataViews keeps showing the rows it had before.
				 */ }
				<DataViews
					data={ transactions }
					fields={ fields }
					view={ view }
					onChangeView={ handleChangeView }
					actions={ actions }
					defaultLayouts={ DEFAULT_LAYOUTS }
					getItemId={ getTransactionId }
					isLoading={ loading && isCurrent }
					paginationInfo={ paginationInfo }
					selection={ selection.query === query ? selection.ids : [] }
					onChangeSelection={ ( ids ) =>
						setSelection( { query, ids } )
					}
					empty={ emptyMessage }
				>
					<form
						onSubmit={ handleFilterSubmit }
						noValidate
						aria-label={ __(
							'Filter transactions',
							'fair-payments-connector'
						) }
					>
						<ListToolbar
							actions={
								<>
									<MoreFiltersToggle
										panelId={ MORE_FILTERS_ID }
										isOpen={ isMoreOpen }
										onToggle={ () =>
											setMoreFiltersOpen( ! isMoreOpen )
										}
										label={ moreFiltersLabel }
									/>
									<Button
										variant="tertiary"
										onClick={ handleReset }
									>
										{ __(
											'Reset filters',
											'fair-payments-connector'
										) }
									</Button>
									{ ! (
										isUnfiltered &&
										sameCriteria(
											draft,
											UNFILTERED_CRITERIA
										)
									) && (
										<Button
											variant="tertiary"
											onClick={ handleClear }
										>
											{ __(
												'Clear filters',
												'fair-payments-connector'
											) }
										</Button>
									) }
								</>
							}
							count={
								resultCountText && (
									<ResultCount>
										{ resultCountText }
									</ResultCount>
								)
							}
							panel={
								<MoreFiltersPanel
									id={ MORE_FILTERS_ID }
									isOpen={ isMoreOpen }
									label={ __(
										'More filters',
										'fair-payments-connector'
									) }
								>
									<TextControl
										type="date"
										label={ __(
											'From date',
											'fair-payments-connector'
										) }
										value={ draft.dateFrom }
										onChange={ setFilter( 'dateFrom' ) }
										__nextHasNoMarginBottom
										__next40pxDefaultSize
									/>
									<TextControl
										type="date"
										label={ __(
											'To date',
											'fair-payments-connector'
										) }
										help={ fieldHelp( 'dateTo' ) }
										value={ draft.dateTo }
										onChange={ setFilter( 'dateTo' ) }
										__nextHasNoMarginBottom
										__next40pxDefaultSize
									/>
									<TextControl
										type="number"
										min={ 0 }
										step="0.01"
										label={ __(
											'Minimum amount',
											'fair-payments-connector'
										) }
										help={ fieldHelp( 'amountMin' ) }
										value={ draft.amountMin }
										onChange={ setTypedFilter(
											'amountMin'
										) }
										__nextHasNoMarginBottom
										__next40pxDefaultSize
									/>
									<TextControl
										type="number"
										min={ 0 }
										step="0.01"
										label={ __(
											'Maximum amount',
											'fair-payments-connector'
										) }
										help={ fieldHelp( 'amountMax' ) }
										value={ draft.amountMax }
										onChange={ setTypedFilter(
											'amountMax'
										) }
										__nextHasNoMarginBottom
										__next40pxDefaultSize
									/>
									<p className="description fair-admin-list-toolbar__panel-note">
										{ __(
											'Dates include the whole day in the site timezone. Amounts are compared as recorded, in each transaction’s own currency, without conversion.',
											'fair-payments-connector'
										) }
									</p>
								</MoreFiltersPanel>
							}
						>
							<ListToolbarField wide>
								<div className="fair-payments-transactions__search">
									<DataViews.Search
										key={ searchKey }
										label={ __(
											'Search',
											'fair-payments-connector'
										) }
									/>
									<p className="description">
										{ fieldHelp(
											'search',
											__(
												'Transaction ID, Mollie payment ID, description, or person name or email.',
												'fair-payments-connector'
											)
										) }
									</p>
								</div>
							</ListToolbarField>
							<ListToolbarField>
								<SelectControl
									label={ __(
										'Status',
										'fair-payments-connector'
									) }
									value={ draft.status }
									options={ STATUS_OPTIONS }
									onChange={ setFilter( 'status' ) }
									__nextHasNoMarginBottom
									__next40pxDefaultSize
								/>
							</ListToolbarField>
							<ListToolbarField>
								<SelectControl
									label={ __(
										'Mode',
										'fair-payments-connector'
									) }
									value={ draft.mode }
									options={ MODE_OPTIONS }
									onChange={ setFilter( 'mode' ) }
									__nextHasNoMarginBottom
									__next40pxDefaultSize
								/>
							</ListToolbarField>
						</ListToolbar>
					</form>

					{ success && (
						<Notice
							status="success"
							isDismissible
							onRemove={ () => setSuccess( null ) }
						>
							{ success }
						</Notice>
					) }

					<MollieFeeFeedback
						progress={ feeLoad.progress }
						result={ feeLoad.result }
						clearResult={ feeLoad.clearResult }
					/>

					{ /* The criteria that produced the shown rows, not the draft. */ }
					<AppliedFilters
						label={
							isPaused
								? __(
										'Correct the filters above to update the list. Still showing:',
										'fair-payments-connector'
									)
								: __(
										'Applied filters:',
										'fair-payments-connector'
									)
						}
						items={ describeCriteria( criteria ) }
					/>

					{ loadError && ! loading && (
						<TableMessage
							status="error"
							onRetry={ loadTransactions }
							retryLabel={ __(
								'Try again',
								'fair-payments-connector'
							) }
						>
							{ loadError }
						</TableMessage>
					) }
					{ isBusy && (
						<TableMessage status="loading">
							{ __(
								'Loading transactions…',
								'fair-payments-connector'
							) }
						</TableMessage>
					) }

					{ ( showLayout || showFooter ) && (
						<div className="fair-payments-transactions__list">
							{ showLayout && <DataViews.Layout /> }
							{ showFooter && <DataViews.Footer /> }
						</div>
					) }
				</DataViews>
			</section>

			{ isImportModalOpen && (
				<ImportTransactionsModal
					onClose={ () => setIsImportModalOpen( false ) }
					onImported={ handleImported }
				/>
			) }
		</div>
	);
};

export default TransactionsApp;
