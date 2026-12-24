/**
 * Component test for the transactions list "Entry" column (#1290, #1291).
 *
 * Each matched entry links to the Fair Finance entries screen focused on that
 * entry, but only while Fair Finance is active (it localizes
 * `financeEntriesUrl`). Without it the references stay plain text and no
 * anchor points at a missing screen, such as the retired
 * `fair-payments-connector-entries` slug.
 */
import '@testing-library/jest-dom';
import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import TransactionsApp from '../TransactionsApp.js';

jest.mock( '@wordpress/api-fetch' );

const TRANSACTION = {
	id: 42,
	amount: 12.5,
	currency: 'EUR',
	mollie_fee: null,
	application_fee: null,
	status: 'paid',
	testmode: false,
	description: 'Ticket purchase',
	participant: null,
	user_name: 'Jane Doe',
	entry_ids: [ 12, 34 ],
	created_at: '2026-07-01',
};

beforeEach( () => {
	apiFetch.mockImplementation( () =>
		Promise.resolve( {
			transactions: [ TRANSACTION ],
			total: 1,
			pages: 1,
		} )
	);
} );

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'TransactionsApp — entry column', () => {
	const ENTRIES_URL =
		'http://example.test/wp-admin/admin.php?page=fair-finance-entries';

	afterEach( () => {
		delete window.fairPaymentTransactions;
	} );

	it( 'links each entry to the focused Fair Finance entries screen when Finance is active', async () => {
		window.fairPaymentTransactions = { financeEntriesUrl: ENTRIES_URL };

		render( <TransactionsApp /> );

		const first = await screen.findByRole( 'link', { name: '#12' } );
		const second = screen.getByRole( 'link', { name: '#34' } );
		expect( first ).toHaveAttribute(
			'href',
			`${ ENTRIES_URL }&entry_id=12`
		);
		expect( second ).toHaveAttribute(
			'href',
			`${ ENTRIES_URL }&entry_id=34`
		);
		expect( first.closest( 'td' ) ).toHaveTextContent( /^#12, #34$/ );
	} );

	it( 'renders entry ids as plain text when Finance is inactive, with no link to a missing screen', async () => {
		window.fairPaymentTransactions = { organizationId: '' };

		render( <TransactionsApp /> );

		expect( await screen.findByText( '#12, #34' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'link', { name: /#12|#34/ } )
		).not.toBeInTheDocument();

		const staleLink = screen
			.queryAllByRole( 'link' )
			.find( ( l ) =>
				( l.getAttribute( 'href' ) || '' ).includes(
					'fair-payments-connector-entries'
				)
			);
		expect( staleLink ).toBeUndefined();
	} );
} );

describe( 'TransactionsApp — load missing Mollie fees (#1695)', () => {
	const LIST = '/fair-payments-connector/v1/transactions?';
	const RUNS = '/fair-payments-connector/v1/external-updates/runs';
	const BATCH = '/fair-payments-connector/v1/transactions/sync-mollie-batch';

	const noticeText = ( text ) =>
		screen.queryByText(
			( content, element ) =>
				content === text &&
				element?.className === 'components-notice__content'
		);

	const listCalls = () =>
		apiFetch.mock.calls.filter( ( [ options ] ) =>
			options.path.startsWith( LIST )
		);

	/**
	 * Route the list, run, batch, and finish requests; the run start and
	 * batches can be deferred to observe the running state.
	 *
	 * @param {Object} overrides Per-path responders.
	 */
	const mockRoutes = ( overrides = {} ) => {
		apiFetch.mockImplementation( ( options ) => {
			if ( options.path.startsWith( LIST ) ) {
				return Promise.resolve( {
					transactions: overrides.transactions ?? [ TRANSACTION ],
					total: 1,
					pages: 1,
				} );
			}
			if ( options.path === RUNS ) {
				return overrides.start( options );
			}
			if ( options.path === BATCH ) {
				return overrides.batch( options );
			}
			if ( options.path.startsWith( `${ RUNS }/` ) ) {
				return overrides.finish( options );
			}
			return Promise.reject( new Error( options.path ) );
		} );
	};

	const feeButton = () =>
		screen.getByRole( 'button', {
			name: /Load missing Mollie fees|Loading fees…/,
		} );

	it( 'sits beside Import in the toolbar, even when the list is empty', async () => {
		mockRoutes( { transactions: [] } );
		render( <TransactionsApp /> );

		expect(
			await screen.findByText(
				'No paid live transactions. Change the Status or Mode filter to see other transactions.'
			)
		).toBeInTheDocument();
		const button = screen.getByRole( 'button', {
			name: 'Load missing Mollie fees',
		} );
		const importButton = screen.getByRole( 'button', {
			name: 'Import',
		} );
		expect( button.parentElement ).toBe( importButton.parentElement );
	} );

	it( 'starts a logged run scoped by the Mode filter, blocks repeat clicks, shows progress, and refreshes the list', async () => {
		let resolveStart;
		const deferred = [];
		mockRoutes( {
			start: () =>
				new Promise( ( resolve ) => ( resolveStart = resolve ) ),
			batch: () => new Promise( ( resolve ) => deferred.push( resolve ) ),
			finish: () =>
				Promise.resolve( {
					run: {
						id: 5,
						status: 'succeeded',
						counts: { updated: 12 },
					},
				} ),
		} );

		render( <TransactionsApp /> );
		await screen.findByText( '#12, #34' );

		fireEvent.change( screen.getByLabelText( 'Mode' ), {
			target: { value: 'test' },
		} );
		await waitFor( () => expect( listCalls() ).toHaveLength( 2 ) );
		await screen.findByText( '#12, #34' );
		const listsBefore = listCalls().length;

		fireEvent.click( feeButton() );
		fireEvent.click( feeButton() );

		expect(
			apiFetch.mock.calls.filter(
				( [ options ] ) => options.path === RUNS
			)
		).toHaveLength( 1 );
		expect( apiFetch ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: RUNS,
				method: 'POST',
				data: {
					action: 'load_missing_mollie_fees',
					source_id: 'test',
				},
			} )
		);
		await waitFor( () =>
			expect( feeButton() ).toHaveAttribute( 'aria-disabled', 'true' )
		);
		expect( feeButton() ).toHaveTextContent( 'Loading fees…' );

		resolveStart( {
			run: { id: 5, status: 'running' },
			ids: Array.from( { length: 12 }, ( _, i ) => i + 1 ),
		} );

		await waitFor( () => expect( deferred ).toHaveLength( 1 ) );
		expect(
			apiFetch.mock.calls.find(
				( [ options ] ) => options.path === BATCH
			)[ 0 ].data
		).toEqual( {
			ids: [ 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 ],
			run_id: 5,
		} );
		deferred[ 0 ]( { updated: 10, failed: 0 } );
		await waitFor( () =>
			expect(
				noticeText(
					'Loading Mollie fees: 10 of 12 (updated: 10, failed: 0)'
				)
			).toBeInTheDocument()
		);

		await waitFor( () => expect( deferred ).toHaveLength( 2 ) );
		deferred[ 1 ]( { updated: 2, failed: 0 } );

		await waitFor( () =>
			expect( noticeText( 'Finished: 12 updated.' ) ).toBeInTheDocument()
		);
		expect( apiFetch ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: `${ RUNS }/5/finish`,
				method: 'POST',
			} )
		);
		expect( listCalls().length ).toBeGreaterThan( listsBefore );
		expect(
			screen.getByRole( 'button', { name: 'Load missing Mollie fees' } )
		).toBeEnabled();
	} );

	it( 'uses "all" as the run source when Mode is All modes', async () => {
		mockRoutes( {
			start: () =>
				Promise.resolve( {
					run: { id: 6, status: 'succeeded' },
					ids: [],
				} ),
		} );
		render( <TransactionsApp /> );
		await screen.findByText( '#12, #34' );

		fireEvent.change( screen.getByLabelText( 'Mode' ), {
			target: { value: '' },
		} );
		await waitFor( () => expect( listCalls() ).toHaveLength( 2 ) );
		await screen.findByText( '#12, #34' );
		fireEvent.click( feeButton() );

		await waitFor( () =>
			expect(
				noticeText(
					'No paid transactions are missing Mollie fee data.'
				)
			).toBeInTheDocument()
		);
		expect( apiFetch ).toHaveBeenCalledWith(
			expect.objectContaining( {
				data: {
					action: 'load_missing_mollie_fees',
					source_id: 'all',
				},
			} )
		);
	} );

	it( 'reports a partial run as a warning', async () => {
		mockRoutes( {
			start: () =>
				Promise.resolve( {
					run: { id: 7, status: 'running' },
					ids: [ 1, 2 ],
				} ),
			batch: () => Promise.reject( new Error( 'network error' ) ),
			finish: () =>
				Promise.resolve( {
					run: {
						id: 7,
						status: 'partial',
						counts: { updated: 0, failed: 2 },
						error_message: 'Some requests did not complete.',
					},
				} ),
		} );
		const { container } = render( <TransactionsApp /> );
		await screen.findByText( '#12, #34' );
		fireEvent.click( feeButton() );

		await waitFor( () =>
			expect(
				noticeText(
					'Partly completed: 2 failed. Some requests did not complete.'
				)
			).toBeInTheDocument()
		);
		expect(
			container.querySelector( '.components-notice.is-warning' )
		).toBeInTheDocument();
	} );

	it( 'shows the server refusal as an error and lets the action run again', async () => {
		mockRoutes( {
			start: () =>
				Promise.reject( {
					code: 'external_update_in_progress',
					message:
						'Another external update is still running. Wait for it to finish, then try again.',
					data: { status: 409 },
				} ),
		} );
		const { container } = render( <TransactionsApp /> );
		await screen.findByText( '#12, #34' );
		fireEvent.click( feeButton() );

		await waitFor( () =>
			expect(
				noticeText(
					'Another external update is still running. Wait for it to finish, then try again.'
				)
			).toBeInTheDocument()
		);
		expect(
			container.querySelector( '.components-notice.is-error' )
		).toBeInTheDocument();
		await waitFor( () => expect( feeButton() ).toBeEnabled() );
	} );
} );

describe( 'TransactionsApp — post-deletion success notice (#1618)', () => {
	afterEach( () => {
		window.history.pushState( {}, '', '/' );
	} );

	// The accessibility live region echoes notice text alongside the visible
	// Notice, so scope matches to the rendered notice content itself.
	const successNoticeContent = () =>
		screen.queryByText(
			( content, element ) =>
				content ===
					'Transaction deleted. The payment in Mollie or any other external service was not changed.' &&
				element?.className === 'components-notice__content'
		);

	it( 'shows a success notice for the one-use marker and strips it from the URL', async () => {
		window.history.pushState(
			{},
			'',
			'/?page=fair-payments-connector-transactions&transaction_deleted=1'
		);

		render( <TransactionsApp /> );

		await waitFor( () =>
			expect( successNoticeContent() ).toBeInTheDocument()
		);

		expect( window.location.search ).toBe(
			'?page=fair-payments-connector-transactions'
		);
	} );

	it( 'shows no success notice when the marker is absent', async () => {
		window.history.pushState(
			{},
			'',
			'/?page=fair-payments-connector-transactions'
		);

		render( <TransactionsApp /> );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalled() );
		expect( successNoticeContent() ).not.toBeInTheDocument();
	} );
} );

const LIST = '/fair-payments-connector/v1/transactions?';
const RUNS = '/fair-payments-connector/v1/external-updates/runs';

const row = ( id, overrides = {} ) => ( {
	...TRANSACTION,
	id,
	mollie_payment_id: `tr_row${ id }`,
	description: `Row ${ id }`,
	entry_ids: [],
	...overrides,
} );

const page = ( transactions, total = transactions.length, pages = 1 ) => ( {
	transactions,
	total,
	pages,
} );

const respond = ( ...args ) => Promise.resolve( page( ...args ) );

const listCalls = () =>
	apiFetch.mock.calls
		.map( ( [ options ] ) => options.path )
		.filter( ( path ) => path.startsWith( LIST ) );

const lastParams = () =>
	Object.fromEntries(
		new URLSearchParams( listCalls().at( -1 ).slice( LIST.length ) )
	);

const type = ( label, value ) =>
	fireEvent.change( screen.getByLabelText( label ), { target: { value } } );

const button = ( name ) => screen.getByRole( 'button', { name } );

const table = () => screen.getByRole( 'table' );

const header = ( label ) =>
	within( table() )
		.getByRole( 'button', { name: new RegExp( `^${ label }` ) } )
		.closest( 'th' );

const sortBy = async ( label, direction ) => {
	fireEvent.click( within( header( label ) ).getByRole( 'button' ) );
	const item = await screen.findByRole( 'menuitemradio', {
		name: `Sort ${ direction }`,
	} );
	// The menu closes and the list reloads before the click is over.
	await act( async () => {
		fireEvent.click( item );
	} );
};

const rowOf = ( id ) =>
	screen.getByRole( 'link', { name: `#${ id }` } ).closest( 'tr' );

const rowCheckbox = ( id ) =>
	screen.getByRole( 'checkbox', { name: `Select #${ id }` } );

const exportButton = () => screen.queryByRole( 'button', { name: 'Export' } );

// Let pending promises settle, then move the typing pauses on by `ms`.
const advance = ( ms = 0 ) =>
	act( async () => {
		await jest.advanceTimersByTimeAsync( ms );
	} );

describe( 'TransactionsApp — automatic filtering (#2828)', () => {
	beforeEach( () => {
		jest.useFakeTimers();
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	const open = async () => {
		render( <TransactionsApp /> );
		await advance();
	};

	it( 'loads the Paid / Live defaults and shows them as applied filters with a count', async () => {
		apiFetch.mockImplementation( () => respond( [ row( 1 ) ], 73, 2 ) );
		await open();

		expect(
			screen.getByText( '1–50 of 73 transactions' )
		).toBeInTheDocument();
		expect( lastParams() ).toEqual( {
			page: '1',
			per_page: '50',
			status: 'paid',
			mode: 'live',
			orderby: 'created_at',
			order: 'desc',
		} );
		expect( screen.getByText( 'Status: Paid' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Mode: Live' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Apply filters' } )
		).not.toBeInTheDocument();
	} );

	it( 'reloads at once for choices and dates, from page one, keeping the sort', async () => {
		apiFetch.mockImplementation( () => respond( [ row( 1 ) ], 120, 3 ) );
		await open();
		await sortBy( 'Amount', 'ascending' );
		await advance();
		fireEvent.click( button( 'Next page' ) );
		await advance();
		expect( lastParams() ).toMatchObject( {
			page: '2',
			orderby: 'amount',
		} );

		for ( const [ label, value, param ] of [
			[ 'Status', 'failed', { status: 'failed' } ],
			[ 'Mode', 'test', { mode: 'test' } ],
			[ 'From date', '2026-03-01', { date_from: '2026-03-01' } ],
			[ 'To date', '2026-03-31', { date_to: '2026-03-31' } ],
		] ) {
			const before = listCalls().length;
			type( label, value );
			expect( listCalls() ).toHaveLength( before + 1 );
			expect( lastParams() ).toMatchObject( {
				...param,
				page: '1',
				orderby: 'amount',
				order: 'asc',
			} );
			await advance();
		}
		for ( const label of [
			'Status: Failed',
			'Mode: Test',
			'From 2026-03-01',
			'Until 2026-03-31',
		] ) {
			expect( screen.getByText( label ) ).toBeInTheDocument();
		}
	} );

	it( 'waits for a pause in typing, then sends only the last search', async () => {
		await open();

		type( 'Search', 'j' );
		await advance( 100 );
		type( 'Search', 'ja' );
		await advance( 100 );
		type( 'Search', '  jane ' );
		await advance( 200 );
		expect( listCalls() ).toHaveLength( 1 );

		await advance( 100 );
		expect( listCalls() ).toHaveLength( 2 );
		expect( lastParams().search ).toBe( 'jane' );
		// What was typed stays as typed.
		expect( screen.getByLabelText( 'Search' ) ).toHaveValue( '  jane ' );
	} );

	it( 'waits for a pause in amounts, so a decimal can be finished', async () => {
		await open();

		type( 'Minimum amount', '1' );
		await advance( 100 );
		type( 'Minimum amount', '10.5' );
		await advance( 200 );
		expect( listCalls() ).toHaveLength( 1 );
		await advance( 50 );
		expect( listCalls() ).toHaveLength( 2 );
		expect( lastParams().amount_min ).toBe( '10.5' );
	} );

	it( 'combines edits, so a delayed one never undoes a newer choice', async () => {
		await open();

		type( 'Search', 'workshop' );
		type( 'Maximum amount', '25.50' );
		type( 'Status', '' );
		// The choice takes the amount typed so far with it.
		expect( lastParams() ).toMatchObject( { amount_max: '25.50' } );
		expect( lastParams() ).not.toHaveProperty( 'status' );

		await advance( 300 );
		expect( lastParams() ).toMatchObject( {
			search: 'workshop',
			amount_max: '25.50',
			mode: 'live',
		} );
		expect( lastParams() ).not.toHaveProperty( 'status' );
		expect( listCalls() ).toHaveLength( 3 );
	} );

	it( 'does not reload when an edit is undone before the pause ends', async () => {
		await open();
		type( 'Minimum amount', '1' );
		type( 'Minimum amount', '' );
		await advance( 300 );
		expect( listCalls() ).toHaveLength( 1 );
	} );

	it( 'pauses on invalid ranges, naming the filters behind the rows, and resumes once valid', async () => {
		await open();
		type( 'From date', '2026-04-02' );
		await advance();
		const before = listCalls().length;

		type( 'To date', '2026-04-01' );
		expect(
			screen.getByText(
				'The end date must be on or after the start date.'
			)
		).toBeVisible();
		type( 'Mode', 'test' );
		type( 'Search', 'later' );
		await advance( 300 );

		expect( listCalls() ).toHaveLength( before );
		expect( rowOf( 42 ) ).toBeInTheDocument();
		expect(
			screen.getByText(
				'Correct the filters above to update the list. Still showing:'
			)
		).toBeInTheDocument();
		expect( screen.getByText( 'Mode: Live' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Mode: Test' ) ).not.toBeInTheDocument();

		type( 'To date', '2026-04-03' );
		expect( listCalls() ).toHaveLength( before + 1 );
		expect( lastParams() ).toMatchObject( {
			date_from: '2026-04-02',
			date_to: '2026-04-03',
			mode: 'test',
			search: 'later',
		} );
		await advance();
		expect( screen.getByText( 'Applied filters:' ) ).toBeInTheDocument();
	} );

	it( 'explains invalid amounts and long searches without requesting them', async () => {
		await open();

		type( 'Minimum amount', '10' );
		type( 'Maximum amount', '9.99' );
		expect(
			screen.getByText(
				'The maximum amount must not be less than the minimum amount.'
			)
		).toBeInTheDocument();
		type( 'Maximum amount', '10.123' );
		expect(
			screen.getByText(
				'Enter an amount of zero or more with at most two decimal places.'
			)
		).toBeInTheDocument();
		type( 'Maximum amount', '' );
		type( 'Minimum amount', '' );
		type( 'Search', 'x'.repeat( 201 ) );
		await advance( 300 );
		expect(
			screen.getByText( 'Enter a search of at most 200 characters.' )
		).toBeInTheDocument();
		expect( listCalls() ).toHaveLength( 1 );
	} );

	it.each( [
		[ 'Reset filters', { status: 'paid', mode: 'live' } ],
		[ 'Clear filters', {} ],
	] )(
		'%s drops pending typing and reloads at once',
		async ( name, criteria ) => {
			await open();
			await sortBy( 'Transaction', 'descending' );
			await advance();
			type( 'Search', 'workshop' );
			type( 'Minimum amount', '10' );
			const before = listCalls().length;

			fireEvent.click( button( name ) );
			expect( listCalls() ).toHaveLength( before + 1 );
			await advance( 1000 );

			expect( listCalls() ).toHaveLength( before + 1 );
			expect( lastParams() ).toEqual( {
				page: '1',
				per_page: '50',
				...criteria,
				orderby: 'id',
				order: 'desc',
			} );
			expect( screen.getByLabelText( 'Search' ) ).toHaveValue( '' );
			expect( screen.getByLabelText( 'Minimum amount' ) ).toHaveValue(
				null
			);
		}
	);

	it( 'Reset clears an invalid range', async () => {
		await open();
		type( 'Maximum amount', '1.234' );
		fireEvent.click( button( 'Reset filters' ) );
		await advance( 300 );
		expect( screen.getByText( 'Applied filters:' ) ).toBeInTheDocument();
		expect( listCalls() ).toHaveLength( 2 );
	} );

	it( 'moves focus to the search field when Clear filters removes itself', async () => {
		await open();
		fireEvent.click( button( 'Clear filters' ) );
		await advance();
		expect(
			screen.queryByRole( 'button', { name: 'Clear filters' } )
		).not.toBeInTheDocument();
		expect( screen.getByLabelText( 'Search' ) ).toHaveFocus();
	} );

	it( 'ignores an older response that arrives after a newer one', async () => {
		const pending = [];
		apiFetch.mockImplementation(
			() => new Promise( ( resolve ) => pending.push( resolve ) )
		);
		await open();
		type( 'Mode', 'test' );
		expect( pending ).toHaveLength( 2 );

		pending[ 1 ]( page( [ row( 2 ) ] ) );
		await advance();
		expect( screen.getByText( 'Row 2' ) ).toBeInTheDocument();

		pending[ 0 ]( page( [ row( 1 ) ], 50 ) );
		await advance();
		expect( screen.queryByText( 'Row 1' ) ).not.toBeInTheDocument();
		expect( screen.getByText( '1 transaction' ) ).toBeInTheDocument();
	} );
} );

describe( 'TransactionsApp — selection and export', () => {
	let exported;
	let click;
	const originalBlob = global.Blob;

	beforeEach( () => {
		exported = null;
		global.Blob = class {
			constructor( parts ) {
				exported = JSON.parse( parts.join( '' ) );
			}
		};
		URL.createObjectURL = jest.fn( () => 'blob:transactions' );
		URL.revokeObjectURL = jest.fn();
		click = jest
			.spyOn( HTMLAnchorElement.prototype, 'click' )
			.mockImplementation( () => {} );
	} );

	afterEach( () => {
		click.mockRestore();
		global.Blob = originalBlob;
	} );

	const exportedIds = () => exported.map( ( t ) => t.mollie_payment_id );

	it( 'clears the selection when a filter, page or sort changes', async () => {
		apiFetch.mockImplementation( () =>
			respond( [ row( 1 ), row( 2 ) ], 120, 3 )
		);
		render( <TransactionsApp /> );
		await screen.findByText( 'Row 1' );

		for ( const change of [
			() => type( 'Status', 'open' ),
			() => fireEvent.click( button( 'Next page' ) ),
			() => fireEvent.click( button( 'Reset filters' ) ),
		] ) {
			fireEvent.click( rowCheckbox( 1 ) );
			expect( exportButton() ).toBeInTheDocument();
			const calls = listCalls().length;

			change();

			expect( exportButton() ).not.toBeInTheDocument();
			await waitFor( () =>
				expect( listCalls() ).toHaveLength( calls + 1 )
			);
			await screen.findByText( 'Row 1' );
			expect( rowCheckbox( 1 ) ).not.toBeChecked();
		}
	} );

	it( 'exports the selected page in display order, with the import schema', async () => {
		apiFetch.mockImplementation( () =>
			respond(
				[ row( 3, { event_date_id: 7 } ), row( 1 ), row( 2 ) ],
				53,
				2
			)
		);
		render( <TransactionsApp /> );
		await screen.findByText( 'Row 1' );

		fireEvent.click( rowCheckbox( 2 ) );
		fireEvent.click( rowCheckbox( 3 ) );
		fireEvent.click( exportButton() );
		await waitFor( () =>
			expect( exportedIds() ).toEqual( [ 'tr_row3', 'tr_row2' ] )
		);
		expect( exported[ 0 ] ).toEqual( {
			amount: 12.5,
			currency: 'EUR',
			mollie_fee: null,
			application_fee: null,
			status: 'paid',
			testmode: false,
			description: 'Row 3',
			created_at: '2026-07-01',
			mollie_payment_id: 'tr_row3',
			source_domain: 'localhost',
			detail_url: '',
			event_date_id: 7,
		} );
		expect(
			await screen.findByText( '2 transaction(s) exported.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
	} );

	it( 'selects every row shown and exports a single row from its menu', async () => {
		apiFetch.mockImplementation( () =>
			respond( [ row( 1 ), row( 2 ) ], 52, 2 )
		);
		render( <TransactionsApp /> );
		await screen.findByText( 'Row 1' );

		fireEvent.click(
			within( rowOf( 2 ) ).getByRole( 'button', { name: 'Actions' } )
		);
		fireEvent.click(
			await screen.findByRole( 'menuitem', { name: 'Export' } )
		);
		await waitFor( () => expect( exportedIds() ).toEqual( [ 'tr_row2' ] ) );

		fireEvent.click(
			within( table() ).getByRole( 'checkbox', { name: 'Select all' } )
		);
		expect( screen.getByText( '2 items selected' ) ).toBeInTheDocument();
		fireEvent.click( exportButton() );
		await waitFor( () =>
			expect( exportedIds() ).toEqual( [ 'tr_row1', 'tr_row2' ] )
		);
	} );

	it( 'keeps only rows a refresh returns selected, and blocks export meanwhile', async () => {
		let rows = [ row( 1 ), row( 2 ) ];
		let release;
		let hold = false;
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path === RUNS ) {
				return Promise.resolve( {
					run: { id: 9, status: 'succeeded' },
					ids: [],
				} );
			}
			return hold
				? new Promise( ( resolve ) => {
						release = () => resolve( page( rows ) );
					} )
				: respond( rows );
		} );
		render( <TransactionsApp /> );
		await screen.findByText( 'Row 1' );
		fireEvent.click( rowCheckbox( 1 ) );
		fireEvent.click( rowCheckbox( 2 ) );

		rows = [ row( 2 ) ];
		hold = true;
		fireEvent.click( button( 'Load missing Mollie fees' ) );
		await waitFor( () => expect( release ).toBeDefined() );
		// Rows stay, but can't be exported until the refresh is over.
		expect( screen.getByText( 'Row 1' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Export' ).closest( 'button' )
		).toHaveAttribute( 'aria-disabled', 'true' );

		release();
		await screen.findByText( '1 transaction' );
		expect( rowCheckbox( 2 ) ).toBeChecked();
		fireEvent.click( exportButton() );
		await waitFor( () => expect( exportedIds() ).toEqual( [ 'tr_row2' ] ) );
	} );
} );

describe( 'TransactionsApp — columns', () => {
	it( 'links the reference to the transaction, with the description underneath', async () => {
		apiFetch.mockImplementation( () =>
			respond( [ row( 7 ), row( 8, { description: '' } ) ] )
		);
		render( <TransactionsApp /> );

		const identity = await screen.findByRole( 'link', { name: '#7' } );
		expect( identity ).toHaveAttribute(
			'href',
			'admin.php?page=fair-payments-connector-transaction&transaction_id=7'
		);
		expect(
			within( identity.closest( 'td' ) ).getByText( 'Row 7' )
		).toBeInTheDocument();
		expect(
			within( rowOf( 8 ) ).getByText( '(no description)' )
		).toBeInTheDocument();
		expect(
			within( rowOf( 7 ) ).getByText( 'View details' )
		).toBeInTheDocument();
	} );

	it( 'shows stored descriptions with entities as readable text, keeping HTML-like text literal (#2300)', async () => {
		apiFetch.mockImplementation( () =>
			respond( [
				row( 630, {
					description:
						'Entrada para Minifesti "La&nbsp;Mutable", 22 de noviembre',
				} ),
				row( 631, {
					description: 'Ticket for &lt;b&gt;Rock&lt;/b&gt; &amp;amp;',
				} ),
			] )
		);
		render( <TransactionsApp /> );

		await screen.findByRole( 'link', { name: '#630' } );
		// textContent, not toHaveTextContent: its whitespace normalization
		// would hide whether &nbsp; became a non-breaking space.
		expect( rowOf( 630 ).textContent ).toContain(
			'Entrada para Minifesti "La\u00a0Mutable", 22 de noviembre'
		);
		expect( rowOf( 630 ).textContent ).not.toContain( '&nbsp;' );
		expect( rowOf( 631 ) ).toHaveTextContent(
			'Ticket for <b>Rock</b> &amp;'
		);
		expect( rowOf( 631 ).querySelector( 'b' ) ).toBeNull();
	} );

	it( 'keeps currency and two decimals for the amount and both fees, telling zero from missing', async () => {
		apiFetch.mockImplementation( () =>
			respond( [
				row( 1, {
					amount: 45,
					currency: 'PLN',
					mollie_fee: 0,
					application_fee: null,
				} ),
				row( 2, {
					amount: 12.5,
					mollie_fee: 0.5,
					application_fee: 0.9,
				} ),
			] )
		);
		render( <TransactionsApp /> );
		await screen.findByRole( 'link', { name: '#1' } );

		const first = within( rowOf( 1 ) );
		expect( first.getByText( '45.00 PLN' ) ).toBeInTheDocument();
		expect( first.getByText( 'Mollie fee: 0.00 PLN' ) ).toBeInTheDocument();
		expect( first.getByText( 'Integration fee: —' ) ).toBeInTheDocument();

		const second = within( rowOf( 2 ) );
		expect( second.getByText( '12.50 EUR' ) ).toBeInTheDocument();
		expect(
			second.getByText( 'Mollie fee: 0.50 EUR' )
		).toBeInTheDocument();
		expect(
			second.getByText( 'Integration fee: 0.90 EUR' )
		).toBeInTheDocument();
	} );

	it( 'shows status and mode as text, and keeps person fallbacks', async () => {
		apiFetch.mockImplementation( () =>
			respond( [
				row( 1, {
					status: 'pending_payment',
					testmode: true,
					participant: {
						id: 5,
						name: '',
						email: 'ada@example.test',
						admin_url: 'admin.php?participant=5',
					},
				} ),
				row( 2, { status: 'refunded', user_name: '' } ),
				row( 3, {
					participant: {
						id: 9,
						name: '',
						email: '',
						admin_url: 'admin.php?participant=9',
					},
				} ),
			] )
		);
		render( <TransactionsApp /> );
		await screen.findByRole( 'link', { name: '#1' } );

		const first = within( rowOf( 1 ) );
		expect( first.getByText( 'Pending payment' ) ).toHaveClass(
			'fair-admin-table__status--warning'
		);
		expect( first.getByText( 'Test mode' ) ).toBeInTheDocument();
		expect(
			first.getByRole( 'link', { name: 'ada@example.test' } )
		).toHaveAttribute( 'href', 'admin.php?participant=5' );

		const second = within( rowOf( 2 ) );
		expect( second.getByText( 'Refunded' ) ).toBeInTheDocument();
		expect( second.getByText( 'Live mode' ) ).toBeInTheDocument();
		expect(
			rowOf( 2 ).querySelector( '.fair-payments-transactions__person' )
		).toHaveTextContent( '—' );

		expect(
			within( rowOf( 3 ) ).getByRole( 'link', { name: '#9' } )
		).toBeInTheDocument();
	} );
} );

describe( 'TransactionsApp — sorting, pagination and states', () => {
	it( 'sorts both ways from the headers, on the current page, and hands focus back', async () => {
		apiFetch.mockImplementation( () => respond( [ row( 1 ) ], 120, 3 ) );
		render( <TransactionsApp /> );
		await screen.findByText( 'Row 1' );
		expect( header( 'Date' ) ).toHaveAttribute( 'aria-sort', 'descending' );
		fireEvent.click( button( 'Next page' ) );
		await screen.findByText( 'Row 1' );

		for ( const [ label, orderby ] of [
			[ 'Date', 'created_at' ],
			[ 'Amount', 'amount' ],
			[ 'Transaction', 'id' ],
			[ 'Status', 'status' ],
		] ) {
			for ( const [ direction, order ] of [
				[ 'ascending', 'asc' ],
				[ 'descending', 'desc' ],
			] ) {
				await sortBy( label, direction );
				await waitFor( () =>
					expect( lastParams() ).toMatchObject( {
						orderby,
						order,
						page: '2',
					} )
				);
				await screen.findByText( 'Row 1' );
				expect( header( label ) ).toHaveAttribute(
					'aria-sort',
					direction
				);
			}
		}
		await waitFor( () =>
			expect(
				within( header( 'Status' ) ).getByRole( 'button' )
			).toHaveFocus()
		);
		// Person and Entry have no server-side order.
		expect(
			within( table() ).queryByRole( 'button', {
				name: /^Person|^Entry/,
			} )
		).not.toBeInTheDocument();
	} );

	it( 'shows the range and keeps pagination and its focus while a page loads', async () => {
		apiFetch.mockImplementation( ( { path } ) => {
			const number = new URLSearchParams( path.split( '?' )[ 1 ] ).get(
				'page'
			);
			return respond( [ row( Number( number ) ) ], 120, 3 );
		} );
		render( <TransactionsApp /> );
		await screen.findByText( '1–50 of 120 transactions' );

		const next = button( 'Next page' );
		next.focus();
		fireEvent.click( next );
		await screen.findByText( '51–100 of 120 transactions' );
		fireEvent.click( next );
		await screen.findByText( '101–120 of 120 transactions' );
		expect( next ).toBeInTheDocument();
		expect( next ).toHaveFocus();
		expect( next ).toHaveAttribute( 'aria-disabled', 'true' );
	} );

	it( 'hides the previous rows while a new query loads or fails, and retries that query', async () => {
		let next;
		apiFetch.mockImplementation( () => respond( [ row( 1 ) ], 60, 2 ) );
		render( <TransactionsApp /> );
		await screen.findByText( 'Row 1' );

		apiFetch.mockImplementation(
			() =>
				new Promise( ( resolve, reject ) => {
					next = { resolve, reject };
				} )
		);
		fireEvent.click( button( 'Next page' ) );
		await waitFor( () => expect( next ).toBeDefined() );
		expect( screen.queryByText( 'Row 1' ) ).not.toBeInTheDocument();
		expect(
			screen.getByText( 'Loading transactions…' )
		).toBeInTheDocument();

		next.reject( new Error( 'Server unavailable.' ) );
		await screen.findByRole( 'button', { name: 'Try again' } );
		expect( screen.queryByText( 'Row 1' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByText( /^No transactions|^No paid/ )
		).not.toBeInTheDocument();

		apiFetch.mockImplementation( () => respond( [ row( 9 ) ], 60, 2 ) );
		fireEvent.click( button( 'Try again' ) );
		await screen.findByText( 'Row 9' );
		expect( lastParams().page ).toBe( '2' );
	} );

	it( 'keeps rows and selection when a refresh fails, then retries', async () => {
		let fail = false;
		apiFetch.mockImplementation( ( { path } ) => {
			if ( path === RUNS ) {
				return Promise.resolve( {
					run: { id: 3, status: 'succeeded' },
					ids: [],
				} );
			}
			return fail
				? Promise.reject( new Error( 'Server unavailable.' ) )
				: respond( [ row( 1 ), row( 2 ) ] );
		} );
		render( <TransactionsApp /> );
		await screen.findByText( 'Row 1' );
		fireEvent.click( rowCheckbox( 2 ) );

		fail = true;
		fireEvent.click( button( 'Load missing Mollie fees' ) );
		await screen.findByRole( 'button', { name: 'Try again' } );
		expect( screen.getByText( 'Row 1' ) ).toBeInTheDocument();
		expect( rowCheckbox( 2 ) ).toBeChecked();
		expect( screen.getByText( '2 transactions' ) ).toBeInTheDocument();

		fail = false;
		fireEvent.click( button( 'Try again' ) );
		await waitFor( () =>
			expect(
				screen.queryByRole( 'button', { name: 'Try again' } )
			).not.toBeInTheDocument()
		);
		await waitFor( () => expect( rowCheckbox( 2 ) ).toBeChecked() );
	} );

	it( 'tells an empty dataset, no paid live payments and no matches apart', async () => {
		apiFetch.mockImplementation( () => respond( [] ) );
		render( <TransactionsApp /> );
		await screen.findByText( /^No paid live transactions\./ );

		type( 'Status', 'failed' );
		expect(
			await screen.findByText( /^No transactions match these filters\./ )
		).toBeInTheDocument();
		// No count without results; the message explains why.
		expect(
			document.querySelector( '.fair-admin-list-toolbar__count' )
		).toBeNull();

		const [ , inMessage ] = screen.getAllByRole( 'button', {
			name: 'Clear filters',
		} );
		fireEvent.click( inMessage );
		expect(
			await screen.findByText( /^No transactions yet\./ )
		).toBeInTheDocument();
		fireEvent.click( button( 'Import transactions' ) );
		expect( screen.getByRole( 'dialog' ) ).toBeInTheDocument();
	} );

	it( 'keeps dates and amounts under More filters, counting the filled ones', async () => {
		render( <TransactionsApp /> );
		await screen.findByText( '1 transaction' );
		const toggle = () => button( /^More filters/ );
		expect( toggle() ).toHaveAttribute( 'aria-expanded', 'false' );

		fireEvent.click( toggle() );
		type( 'Minimum amount', '10' );
		fireEvent.click( toggle() );
		expect( toggle() ).toHaveTextContent( 'More filters (1 active)' );
		expect( toggle() ).toHaveAttribute( 'aria-expanded', 'false' );
		expect(
			await screen.findByText( 'Amount at least 10' )
		).toBeInTheDocument();

		// An error keeps the panel open.
		type( 'Maximum amount', '1.234' );
		fireEvent.click( toggle() );
		expect( toggle() ).toHaveAttribute( 'aria-expanded', 'true' );
	} );
} );
