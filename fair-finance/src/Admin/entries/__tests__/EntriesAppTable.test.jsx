/**
 * DataViews list on the entries screen (#2208, #2827): each entry kind shows
 * its contextual primary action and only eligible menu actions, grouped
 * rows keep their allocations, amounts keep their currency and precision,
 * and the list distinguishes loading, empty, no-results and failure states.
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
import EntriesApp from '../EntriesApp.js';
import {
	chooseMenuItem,
	menuLabels,
	rowButton,
	rowOf,
} from './helpers/entriesList.js';

jest.mock( '@wordpress/api-fetch' );

const makeEntry = ( overrides = {} ) => ( {
	id: 7,
	entry_date: '2026-09-01',
	entry_type: 'cost',
	amount: 40,
	description: 'Venue deposit',
	budget_id: null,
	event_url: null,
	parent_entry_id: null,
	transaction_ids: [],
	imported_at: null,
	...overrides,
} );

const ORDINARY = makeEntry( {
	id: 1,
	description: 'Flyers',
	amount: 1234.5,
	budget_id: 2,
	tag: 'Marketing',
} );
const MATCHED = makeEntry( {
	id: 2,
	entry_type: 'income',
	description: 'Ticket payout',
	amount: 25,
	transaction_ids: [ 8, 9 ],
} );
const SPLIT = makeEntry( {
	id: 3,
	description: 'Teacher fees',
	amount: 300,
	children: [
		makeEntry( {
			id: 31,
			parent_entry_id: 3,
			description: 'Teacher A',
			amount: 200,
			budget_id: 2,
		} ),
		makeEntry( {
			id: 32,
			parent_entry_id: 3,
			description: '',
			amount: 100,
		} ),
	],
} );
const TRANSFER = makeEntry( {
	id: 4,
	entry_type: 'transfer',
	description: 'Cash to venue',
	amount: 120,
	children: [
		makeEntry( {
			id: 41,
			parent_entry_id: 4,
			entry_type: 'cost',
			description: 'Cash to venue',
			amount: 120,
			budget_id: 5,
		} ),
		makeEntry( {
			id: 42,
			parent_entry_id: 4,
			entry_type: 'income',
			description: 'Cash to venue',
			amount: 120,
			budget_id: 2,
		} ),
	],
} );
const EVENT_CASH = makeEntry( {
	id: 5,
	entry_type: 'income',
	description: 'Door sales',
	amount: 80.5,
	payment_source: 'event_cash',
} );

const BUDGETS = [
	{ id: 2, name: 'Venue' },
	{ id: 5, name: 'Cash box' },
];

/**
 * Route apiFetch by path.
 *
 * @param {Object}   options
 * @param {Function} options.list List response for each request (may reject).
 */
const mockApi = ( {
	list = () =>
		Promise.resolve( {
			entries: [ ORDINARY, MATCHED, SPLIT, TRANSFER, EVENT_CASH ],
			total: 5,
			pages: 1,
		} ),
} = {} ) => {
	apiFetch.mockImplementation( ( { path } ) => {
		const [ route, query = '' ] = path.split( '?' );
		switch ( route ) {
			case '/fair-finance/v1/financial-entries':
				return list( new URLSearchParams( query ) );
			case '/fair-finance/v1/budgets':
				return Promise.resolve( BUDGETS );
			case '/fair-finance/v1/financial-entries/totals':
				return Promise.resolve( {
					total_cost: 1654.5,
					total_income: 105.5,
					balance: -1549,
				} );
			case '/fair-finance/v1/financial-entries/totals-by-tag':
				return Promise.resolve( {} );
			case '/fair-finance/v1/financial-entries/unbudgeted-count':
				return Promise.resolve( { count: 0 } );
			default:
				return Promise.resolve( [] );
		}
	} );
};

// Notices are also announced in an a11y live region; match the visible one.
const IN_NOTICE = { selector: '.components-notice__content' };

afterEach( () => {
	jest.clearAllMocks();
} );

describe( 'EntriesApp — list (#2208, #2827)', () => {
	it( 'shows the contextual primary action and only eligible menu actions per entry kind', async () => {
		mockApi();
		render( <EntriesApp /> );
		await screen.findByText( 'Flyers' );

		// Ordinary entry: Edit, then Split, Match and Delete.
		expect( rowButton( 'Flyers', 'Edit' ) ).toBeInTheDocument();
		expect( ( await menuLabels( 'Flyers' ) ).labels ).toEqual( [
			'Edit',
			'Split',
			'Match',
			'Delete',
		] );

		// Matched entry offers Unmatch instead of Match.
		expect( ( await menuLabels( 'Ticket payout' ) ).labels ).toEqual( [
			'Edit',
			'Split',
			'Unmatch',
			'Delete',
		] );

		// Split parent: Edit split, Match, and a Delete that says why not.
		expect( rowButton( 'Teacher fees', 'Edit split' ) ).toBeInTheDocument();
		const split = await menuLabels( 'Teacher fees' );
		expect( split.labels ).toEqual( [
			'Edit split',
			'Match',
			'Delete (unsplit this entry first)',
		] );
		expect( split.items[ 2 ] ).toHaveAttribute( 'aria-disabled', 'true' );

		// Transfer: Edit opens the transfer editor; Delete is the only other action.
		expect( ( await menuLabels( 'Cash to venue' ) ).labels ).toEqual( [
			'Edit',
			'Delete',
		] );
		await act( async () => {
			fireEvent.click( rowButton( 'Cash to venue', 'Edit' ) );
		} );
		expect(
			await screen.findByRole( 'dialog', { name: /transfer/i } )
		).toBeInTheDocument();
	} );

	it( 'keeps event cash entries to Edit and Delete', async () => {
		mockApi();
		render( <EntriesApp /> );
		await screen.findByText( 'Door sales' );

		expect( within( rowOf( 'Door sales' ) ).getByText( 'Event cash' ) );
		expect( ( await menuLabels( 'Door sales' ) ).labels ).toEqual( [
			'Edit',
			'Delete',
		] );
	} );

	it( 'formats amounts with currency and precision, and fills missing values', async () => {
		mockApi();
		render( <EntriesApp /> );
		await screen.findByText( 'Flyers' );

		const row = rowOf( 'Flyers' );
		expect( within( row ).getByText( '€1,234.50' ) ).toBeInTheDocument();
		expect( within( row ).getByText( 'Tag: Marketing' ) ).toBeVisible();
		expect( within( row ).getByText( 'Venue' ) ).toBeInTheDocument();
		// Imported is empty: a dash, not a blank cell.
		expect( within( row ).getByText( '—' ) ).toBeInTheDocument();

		expect(
			within( rowOf( 'Ticket payout' ) ).getByText( 'Yes (2)' )
		).toBeInTheDocument();
		expect(
			within( rowOf( 'Flyers' ) ).getByText( 'No' )
		).toBeInTheDocument();
		expect(
			within( rowOf( 'Cash to venue' ) ).getByText( 'Cash box → Venue' )
		).toBeInTheDocument();
		expect(
			within( rowOf( 'Teacher fees' ) ).getByText(
				'Split into 2 allocations'
			)
		).toBeInTheDocument();
		expect( screen.getByText( '-€1,549.00' ) ).toBeInTheDocument();
	} );

	it( 'expands split and transfer allocations with their parent named', async () => {
		mockApi();
		render( <EntriesApp /> );
		await screen.findByText( 'Teacher fees' );

		expect( screen.queryByText( 'Teacher A' ) ).not.toBeInTheDocument();
		const toggles = screen.getAllByRole( 'button', {
			name: 'Show 2 allocations',
		} );
		expect( toggles ).toHaveLength( 2 );
		toggles.forEach( ( toggle ) => fireEvent.click( toggle ) );

		const allocations = within( rowOf( 'Teacher fees' ) ).getByRole(
			'list',
			{ name: 'Part of split entry “Teacher fees”' }
		);
		const [ teacherA, unnamed ] =
			within( allocations ).getAllByRole( 'listitem' );
		expect( teacherA ).toHaveTextContent( 'Teacher A€200.00Venue' );
		expect( unnamed ).toHaveTextContent( '(no description)€100.00—' );
		// Allocations are read-only.
		expect( within( allocations ).queryByRole( 'button' ) ).toBeNull();

		expect(
			within(
				screen.getByRole( 'list', {
					name: 'Part of transfer “Cash to venue”',
				} )
			)
				.getAllByRole( 'listitem' )
				.map( ( item ) => item.textContent )
		).toEqual( [
			'Cash to venueCost€120.00Cash box',
			'Cash to venueIncome€120.00Venue',
		] );
	} );

	const lastListRequest = () =>
		new URLSearchParams(
			apiFetch.mock.calls
				.map( ( [ { path } ] ) => path )
				.filter( ( path ) =>
					path.startsWith( '/fair-finance/v1/financial-entries?' )
				)
				.at( -1 )
				.split( '?' )[ 1 ]
		);

	const sortBy = async ( column, direction ) => {
		await act( async () =>
			fireEvent.click( screen.getByRole( 'button', { name: column } ) )
		);
		const item = await screen.findByRole( 'menuitemradio', {
			name: direction,
		} );
		await act( async () => fireEvent.click( item ) );
	};

	it( 'sorts from a header menu, announces the order and goes to the first page', async () => {
		mockApi( {
			list: () =>
				Promise.resolve( {
					entries: [ ORDINARY ],
					total: 120,
					pages: 3,
				} ),
		} );
		render( <EntriesApp /> );
		await screen.findByText( 'Flyers' );
		expect(
			screen.getByRole( 'columnheader', { name: /Date/ } )
		).toHaveAttribute( 'aria-sort', 'descending' );
		expect( Object.fromEntries( lastListRequest() ) ).toEqual( {
			page: '1',
			per_page: '50',
			orderby: 'entry_date',
			order: 'desc',
		} );

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Next page' } )
			)
		);
		expect( lastListRequest().get( 'page' ) ).toBe( '2' );

		await sortBy( 'Amount', 'Sort ascending' );

		expect( Object.fromEntries( lastListRequest() ) ).toEqual( {
			page: '1',
			per_page: '50',
			orderby: 'amount',
			order: 'asc',
		} );
		expect(
			screen.getByRole( 'columnheader', { name: /Amount/ } )
		).toHaveAttribute( 'aria-sort', 'ascending' );
	} );

	it( 'offers sorting only on the columns the server sorts by', async () => {
		mockApi();
		render( <EntriesApp /> );
		await screen.findByText( 'Flyers' );

		expect(
			screen
				.getAllByRole( 'columnheader' )
				.filter( ( header ) =>
					within( header ).queryByRole( 'button' )
				)
				.map( ( header ) => header.textContent.replace( /\W/g, '' ) )
		).toEqual( [ 'Date', 'Amount', 'Budget', 'Imported' ] );
	} );

	it( 'shows only the latest page asked for', async () => {
		const pending = {};
		mockApi( {
			list: ( params ) =>
				params.get( 'page' ) === '1'
					? Promise.resolve( {
							entries: [ ORDINARY ],
							total: 120,
							pages: 3,
						} )
					: new Promise( ( resolve ) => {
							pending[
								params.get( 'order' ) + params.get( 'page' )
							] = resolve;
						} ),
		} );
		render( <EntriesApp /> );
		await screen.findByText( 'Flyers' );
		const next = screen.getByRole( 'button', { name: 'Next page' } );
		await act( async () => fireEvent.click( next ) );
		// The rows stay while the next page loads.
		expect( screen.getByText( 'Flyers' ) ).toBeInTheDocument();
		await act( async () => fireEvent.click( next ) );

		await act( async () =>
			pending.desc3( { entries: [ MATCHED ], total: 120, pages: 3 } )
		);
		await act( async () =>
			pending.desc2( { entries: [ EVENT_CASH ], total: 120, pages: 3 } )
		);

		expect( screen.getByText( 'Ticket payout' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Door sales' ) ).not.toBeInTheDocument();
		expect( screen.getByText( '101–120 of 120 entries' ) ).toBeVisible();
	} );

	it( 'goes to the last page there is once the last entry of a page is deleted', async () => {
		let deleted = false;
		mockApi( {
			list: ( params ) => {
				const page = Number( params.get( 'page' ) );
				if ( deleted ) {
					return Promise.resolve( {
						entries: page === 1 ? [ ORDINARY ] : [],
						total: 50,
						pages: 1,
					} );
				}
				return Promise.resolve( {
					entries: [ page === 1 ? ORDINARY : MATCHED ],
					total: 51,
					pages: 2,
				} );
			},
		} );
		const respond = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( options ) => {
			if ( options.method === 'DELETE' ) {
				deleted = true;
				return Promise.resolve( {} );
			}
			return respond( options );
		} );
		render( <EntriesApp /> );
		await screen.findByText( 'Flyers' );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Next page' } )
			)
		);
		await chooseMenuItem( 'Ticket payout', 'Delete' );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Delete entry' } )
			)
		);

		expect( await screen.findByText( 'Flyers' ) ).toBeInTheDocument();
		expect( lastListRequest().get( 'page' ) ).toBe( '1' );
		expect( screen.getByText( '50 entries' ) ).toBeInTheDocument();
		expect( screen.queryByText( /No entries/ ) ).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'heading', { name: 'Financial Entries' } )
		).toHaveFocus();
	} );

	it( 'offers a retry when the first load fails', async () => {
		let fail = true;
		mockApi( {
			list: () =>
				fail
					? Promise.reject( { message: 'Server unavailable.' } )
					: Promise.resolve( {
							entries: [ ORDINARY ],
							total: 1,
							pages: 1,
						} ),
		} );
		render( <EntriesApp /> );

		expect(
			await screen.findByText( 'Server unavailable.', IN_NOTICE )
		).toBeInTheDocument();
		expect(
			screen.queryByText( /No entries found/ )
		).not.toBeInTheDocument();

		fail = false;
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Try again' } )
			);
		} );

		expect( await screen.findByText( 'Flyers' ) ).toBeInTheDocument();
		expect(
			screen.queryByText( 'Server unavailable.', IN_NOTICE )
		).not.toBeInTheDocument();
	} );

	it( 'tells an empty ledger apart from filters that match nothing', async () => {
		mockApi( {
			list: () => Promise.resolve( { entries: [], total: 0, pages: 0 } ),
		} );
		render( <EntriesApp /> );

		expect(
			await screen.findByText(
				'No entries found. Add your first entry to start tracking costs and income.'
			)
		).toBeInTheDocument();

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Type' ), {
				target: { value: 'income' },
			} );
		} );

		expect(
			await screen.findByText( 'No entries match the selected filters.' )
		).toBeInTheDocument();
		expect( screen.getByText( 'Type: Income' ) ).toBeInTheDocument();
		// Offered both in the toolbar and in the no-results message.
		const clearButtons = screen.getAllByRole( 'button', {
			name: 'Clear filters',
		} );
		expect( clearButtons ).toHaveLength( 2 );
		await act( async () => {
			fireEvent.click( clearButtons[ 1 ] );
		} );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Type' ) ).toHaveValue( '' )
		);
		expect(
			await screen.findByText( /No entries found/ )
		).toBeInTheDocument();
		// An empty ledger offers its first steps instead of clearing.
		expect(
			screen.getByRole( 'button', { name: 'Add your first entry' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Import entries' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Clear filters' } )
		).not.toBeInTheDocument();
	} );
} );

describe( 'EntriesApp — entity-encoded descriptions (#2412)', () => {
	const NBSP = ' ';
	const REPORTED =
		'Entrada para Minifesti "La&nbsp;Mutable", 22 de noviembre';
	const REPORTED_TEXT = `Entrada para Minifesti "La${ NBSP }Mutable", 22 de noviembre`;
	const ENCODED = makeEntry( {
		id: 61,
		description: 'Rock &amp; Roll &#8220;Live&#8221; &#x2013; Bar',
	} );
	const HTML_LIKE = makeEntry( {
		id: 62,
		description: '&lt;img src=x onerror=alert(1)&gt; <b>bold</b>',
	} );
	const DOUBLE = makeEntry( {
		id: 63,
		description: 'Tickets &amp;lt;VIP&amp;gt;',
	} );
	const SPLIT_ENCODED = makeEntry( {
		id: 64,
		description: REPORTED,
		amount: 30,
		children: [
			makeEntry( {
				id: 641,
				parent_entry_id: 64,
				description: 'Caf&eacute; &amp; drinks',
				amount: 20,
			} ),
			makeEntry( {
				id: 642,
				parent_entry_id: 64,
				description: '',
				amount: 10,
			} ),
		],
	} );
	const TRANSFER_ENCODED = makeEntry( {
		id: 65,
		entry_type: 'transfer',
		description: 'Cash &rarr; bank',
		amount: 50,
		children: [
			makeEntry( {
				id: 651,
				parent_entry_id: 65,
				entry_type: 'cost',
				description: 'Cash &rarr; bank',
				amount: 50,
				budget_id: 5,
			} ),
			makeEntry( {
				id: 652,
				parent_entry_id: 65,
				entry_type: 'income',
				description: 'Cash &rarr; bank',
				amount: 50,
				budget_id: 2,
			} ),
		],
	} );
	// Listed on its own (e.g. by a budget filter), with its parent attached.
	const LONE_CHILD = makeEntry( {
		id: 71,
		parent_entry_id: 70,
		description: 'Door &amp; bar',
		amount: 15,
		parent: makeEntry( {
			id: 70,
			description: 'Night &#8211; split',
			amount: 40,
		} ),
	} );

	const identityNames = () =>
		Array.from(
			document.querySelectorAll(
				'.fair-admin-table__identity-name, .fair-finance-entries__allocation-name'
			)
		).map( ( node ) => node.textContent );

	const metaTexts = () =>
		Array.from(
			document.querySelectorAll( '.fair-admin-table__identity-meta' )
		).map( ( node ) => node.textContent );

	beforeEach( () => {
		mockApi( {
			list: () =>
				Promise.resolve( {
					entries: [
						makeEntry( { id: 60, description: REPORTED } ),
						ENCODED,
						HTML_LIKE,
						DOUBLE,
						SPLIT_ENCODED,
						TRANSFER_ENCODED,
						LONE_CHILD,
					],
					total: 7,
					pages: 1,
				} ),
		} );
	} );

	it( 'decodes ordinary entry descriptions once, keeping markup as text', async () => {
		const { container } = render( <EntriesApp /> );
		await screen.findByText( /Rock & Roll/ );

		const names = identityNames();
		// The reported description: a real U+00A0, not a literal `&nbsp;`.
		expect( names ).toContain( REPORTED_TEXT );
		expect( names ).toContain( 'Rock & Roll “Live” – Bar' );
		expect( names ).toContain( '<img src=x onerror=alert(1)> <b>bold</b>' );
		// Intentionally encoded entity text stays literal after one decode.
		expect( names ).toContain( 'Tickets &lt;VIP&gt;' );
		expect( names.join( '' ) ).not.toContain( '&nbsp;' );
		expect( names.join( '' ) ).not.toContain( '&amp;' );

		// HTML-like text creates no elements.
		expect( container.querySelector( 'tbody img' ) ).toBeNull();
		expect( container.querySelector( 'tbody b' ) ).toBeNull();
	} );

	it( 'decodes split allocations, transfers and their parent context', async () => {
		render( <EntriesApp /> );
		await screen.findByText( /Rock & Roll/ );

		screen
			.getAllByRole( 'button', { name: 'Show 2 allocations' } )
			.forEach( ( toggle ) => fireEvent.click( toggle ) );

		const names = identityNames();
		expect( names ).toContain( 'Café & drinks' );
		expect( names ).toContain( 'Cash → bank' );
		expect( names ).toContain( 'Door & bar' );
		// An empty allocation keeps its fallback.
		expect( names ).toContain( '(no description)' );

		const meta = metaTexts();
		expect(
			screen
				.getAllByRole( 'list' )
				.map( ( list ) => list.getAttribute( 'aria-label' ) )
		).toEqual( [
			`Part of split entry “${ REPORTED_TEXT }”`,
			'Part of transfer “Cash → bank”',
		] );
		// An independently listed allocation names its parent decoded.
		expect( meta ).toContain( 'Part of split entry “Night – split”' );
		expect( meta.join( '' ) ).not.toMatch( /&[a-z#0-9]+;/i );
	} );
} );

describe( 'EntriesApp — focused transfer legs (#2479)', () => {
	const TRANSFER_PARENT = {
		...TRANSFER,
		description: 'Scholarship top-up',
		amount: 60,
		children: TRANSFER.children.map( ( child ) => ( {
			...child,
			description: 'Scholarship top-up',
			amount: 60,
		} ) ),
	};
	// The legs as a focused or budget-filtered list returns them: alone,
	// with their transfer attached as `parent`.
	const COST_LEG = {
		...TRANSFER_PARENT.children[ 0 ],
		parent: TRANSFER_PARENT,
	};
	const INCOME_LEG = {
		...TRANSFER_PARENT.children[ 1 ],
		parent: TRANSFER_PARENT,
	};
	const SPLIT_CHILD = {
		...SPLIT.children[ 0 ],
		parent: SPLIT,
	};

	const renderLegs = async ( entries ) => {
		mockApi( {
			list: () =>
				Promise.resolve( { entries, total: entries.length, pages: 1 } ),
		} );
		render( <EntriesApp /> );
		await screen.findByText( entries[ 0 ].description, {
			selector: '.fair-admin-table__identity-name',
		} );
	};

	it.each( [
		[ 'income', INCOME_LEG ],
		[ 'cost', COST_LEG ],
	] )(
		'opens the transfer editor with its direction and amount from the %s leg',
		async ( _type, leg ) => {
			await renderLegs( [ leg ] );

			const row = rowOf( 'Scholarship top-up' );
			expect( row ).toHaveTextContent(
				'Part of transfer “Scholarship top-up”'
			);
			expect( row ).not.toHaveTextContent( 'Part of split entry' );

			fireEvent.click(
				rowButton( 'Scholarship top-up', 'Edit transfer' )
			);
			const dialog = await screen.findByRole( 'dialog', {
				name: 'Edit Transfer',
			} );
			expect(
				within( dialog ).getByLabelText( 'From Budget (Source)' )
			).toHaveValue( '5' );
			expect(
				within( dialog ).getByLabelText( 'To Budget (Target)' )
			).toHaveValue( '2' );
			expect( within( dialog ).getByLabelText( 'Amount' ) ).toHaveValue(
				60
			);
			expect(
				screen.queryByRole( 'dialog', { name: 'Edit Split' } )
			).toBeNull();

			// Opening and cancelling writes nothing.
			fireEvent.click(
				within( dialog ).getByRole( 'button', { name: 'Cancel' } )
			);
			await waitFor( () =>
				expect( screen.queryByRole( 'dialog' ) ).toBeNull()
			);
			const writes = apiFetch.mock.calls.filter(
				( [ options ] ) => options.method && options.method !== 'GET'
			);
			expect( writes ).toHaveLength( 0 );
		}
	);

	it( 'keeps a genuine split allocation on the split editor', async () => {
		await renderLegs( [ SPLIT_CHILD ] );

		const row = rowOf( 'Teacher A' );
		expect( row ).toHaveTextContent( 'Part of split entry “Teacher fees”' );
		fireEvent.click( rowButton( 'Teacher A', 'Edit split' ) );
		expect(
			await screen.findByRole( 'dialog', { name: 'Edit Split' } )
		).toBeInTheDocument();
	} );
} );

describe( 'EntriesApp — transfer that settles a cash sale (#2872)', () => {
	const SETTLING = {
		...TRANSFER,
		settled_sale: {
			id: 9,
			event_date_id: 42,
			event_finance_url: 'admin.php?page=event&tab=finance',
		},
	};

	it( 'says so, sends corrections to the event and keeps notes editable', async () => {
		mockApi( {
			list: () =>
				Promise.resolve( {
					entries: [ SETTLING ],
					total: 1,
					pages: 1,
				} ),
		} );
		render( <EntriesApp /> );
		await screen.findByText( 'Cash to venue' );

		expect(
			within( rowOf( 'Cash to venue' ) ).getByText(
				'Settles a cash sale of an event'
			)
		).toBeInTheDocument();
		const { labels, items } = await menuLabels( 'Cash to venue' );
		expect( labels ).toEqual( [
			'Edit',
			'Delete (delete the cash sale on the event instead)',
		] );
		expect( items[ 1 ] ).toHaveAttribute( 'aria-disabled', 'true' );

		await act( async () => {
			fireEvent.click( rowButton( 'Cash to venue', 'Edit' ) );
		} );
		const dialog = await screen.findByRole( 'dialog', {
			name: /transfer/i,
		} );
		for ( const label of [
			'Amount',
			'Accounting date',
			'From Budget (Source)',
			'To Budget (Target)',
		] ) {
			expect( within( dialog ).getByLabelText( label ) ).toBeDisabled();
		}
		expect(
			within( dialog ).getByLabelText( /Description/ )
		).toBeEnabled();
		expect(
			within( dialog ).getByRole( 'link', {
				name: 'Open the event’s finances',
			} )
		).toHaveAttribute( 'href', SETTLING.settled_sale.event_finance_url );
	} );
} );
