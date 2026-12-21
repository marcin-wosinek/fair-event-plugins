/**
 * @jest-environment jsdom
 *
 * Component tests for series nesting in AllEvents (#1202).
 *
 * Covers:
 *   - Series masters are collapsed by default; generated children are not rendered.
 *   - Toggling the disclosure button reveals the nested date rows.
 *   - Nested date rows show their date, not "(untitled event)".
 */
import '@testing-library/jest-dom';
import {
	act,
	render,
	screen,
	fireEvent,
	waitFor,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

jest.mock( '@wordpress/api-fetch' );

window.fairEventsAllEventsData = {
	manageEventUrl: '#manage-event?',
	canDelete: true,
};

const AllEvents = require( '../AllEvents.js' ).default;

function jsonResponse( data, headers = {} ) {
	return {
		headers: {
			get: ( name ) => headers[ name.toLowerCase() ] ?? null,
		},
		json: () => Promise.resolve( data ),
	};
}

const masterEvent = {
	id: 1,
	event_id: null,
	title: 'Summer Workshops',
	start_date: '2037-02-01',
	start_time: '10:00:00',
	end_date: '2037-02-01',
	end_time: '12:00:00',
	all_day: false,
	occurrence_type: 'master',
	master_id: null,
	link_type: 'none',
	external_url: null,
	venue_id: null,
	status: 'active',
	display_url: null,
	categories: [],
	children_count: 2,
	children: [
		{
			id: 2,
			title: '',
			start_date: '2037-02-01',
			start_time: '10:00:00',
			occurrence_type: 'generated',
			master_id: 1,
			status: 'active',
			categories: [],
			copy_url: '#series-source-url',
		},
		{
			id: 3,
			title: '',
			start_date: '2037-02-08',
			start_time: '10:00:00',
			occurrence_type: 'generated',
			master_id: 1,
			status: 'active',
			categories: [],
		},
	],
};

const copyableEvent = {
	id: 10,
	title: 'Copyable Event',
	start_date: '2037-03-01',
	start_time: '10:00:00',
	occurrence_type: 'single',
	master_id: null,
	status: 'active',
	categories: [],
	copy_url: '#exact-server-url',
};

const linkedEvents = [
	{
		...copyableEvent,
		id: 20,
		title: 'Published Event',
		post: {
			title: 'Published Post',
			status: 'publish',
			status_label: 'Published',
			edit_url: '#published-edit-url',
		},
	},
	{
		...copyableEvent,
		id: 21,
		title: 'Pending Event',
		post: {
			title: 'Pending Post',
			status: 'pending',
			status_label: 'Localized pending review',
			edit_url: '#pending-edit-url',
		},
	},
	{
		...copyableEvent,
		id: 22,
		title: 'Custom Event',
		post: {
			title: 'Custom Post',
			status: 'needs_review-soon',
			status_label: 'Needs Review Soon',
			edit_url: '#custom-edit-url',
		},
	},
];

const venues = [
	{ id: 5, name: 'Community Hall' },
	{ id: 6, name: 'Garden Pavilion' },
];

// The list request uses `parse: false` and returns the header/json shell from
// jsonResponse(); the venues request expects a plain array. Route each mocked
// call by path so overriding the list response in a test never breaks venues.
function mockEventsResponse( listResponse ) {
	apiFetch.mockImplementation( ( { path } ) => {
		if ( path && path.startsWith( '/fair-events/v1/venues' ) ) {
			return Promise.resolve( venues );
		}
		return Promise.resolve( listResponse );
	} );
}

beforeEach( () => {
	window.CSS.supports = jest.fn( () => false );
	mockEventsResponse(
		jsonResponse( [ masterEvent ], {
			'x-wp-total': '1',
			'x-wp-totalpages': '1',
		} )
	);
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

it( 'renders the series collapsed by default, without its nested dates', async () => {
	render( <AllEvents /> );

	await waitFor( () =>
		expect( screen.getByText( 'Summer Workshops' ) ).toBeInTheDocument()
	);

	expect(
		screen.getByRole( 'button', { name: 'Expand series dates' } )
	).toBeInTheDocument();
	expect( screen.queryByText( '(untitled event)' ) ).not.toBeInTheDocument();
	expect( screen.getAllByRole( 'row' ) ).toHaveLength( 2 ); // header + master.
} );

it( 'reveals nested date rows when the disclosure button is toggled', async () => {
	render( <AllEvents /> );

	await waitFor( () =>
		expect( screen.getByText( 'Summer Workshops' ) ).toBeInTheDocument()
	);

	fireEvent.click(
		screen.getByRole( 'button', { name: 'Expand series dates' } )
	);

	await waitFor( () =>
		expect( screen.getAllByRole( 'row' ) ).toHaveLength( 4 )
	); // header + master + 2 children.

	expect( screen.queryByText( '(untitled event)' ) ).not.toBeInTheDocument();
	expect(
		screen.getByRole( 'button', { name: 'Collapse series dates' } )
	).toBeInTheDocument();
} );

it( 'keeps Edit and Copy in the actions menu for eligible rows', async () => {
	mockEventsResponse(
		jsonResponse( [ copyableEvent, masterEvent ], {
			'x-wp-total': '2',
			'x-wp-totalpages': '1',
		} )
	);

	render( <AllEvents /> );
	await screen.findByText( 'Copyable Event' );

	const copyableRow = screen.getByRole( 'row', { name: /Copyable Event/ } );
	expect(
		within( copyableRow ).queryByRole( 'button', { name: 'Edit' } )
	).not.toBeInTheDocument();

	fireEvent.click(
		within( copyableRow ).getByRole( 'button', { name: 'Actions' } )
	);

	expect( screen.getAllByRole( 'menuitem', { name: 'Edit' } ) ).toHaveLength(
		1
	);
	expect(
		screen.getByRole( 'menuitem', { name: 'Copy' } )
	).toBeInTheDocument();

	fireEvent.click( screen.getByRole( 'menuitem', { name: 'Edit' } ) );
	expect( window.location.href ).toContain( 'event_date_id=10' );
} );

it( 'shows Edit without Copy in the actions menu for ineligible rows', async () => {
	mockEventsResponse(
		jsonResponse( [ masterEvent ], {
			'x-wp-total': '1',
			'x-wp-totalpages': '1',
		} )
	);

	render( <AllEvents /> );
	await screen.findByText( 'Summer Workshops' );

	const masterRow = screen.getByRole( 'row', { name: /Summer Workshops/ } );
	expect(
		within( masterRow ).queryByRole( 'button', { name: 'Edit' } )
	).not.toBeInTheDocument();
	// Floating UI positions the opened menu asynchronously; let it settle
	// inside act().
	await act( async () => {
		fireEvent.click(
			within( masterRow ).getByRole( 'button', { name: 'Actions' } )
		);
	} );

	expect( screen.getAllByRole( 'menuitem', { name: 'Edit' } ) ).toHaveLength(
		1
	);
	expect(
		screen.queryByRole( 'menuitem', { name: 'Copy' } )
	).not.toBeInTheDocument();
} );

it( 'navigates to the server-provided Copy URL', async () => {
	mockEventsResponse(
		jsonResponse( [ copyableEvent ], {
			'x-wp-total': '1',
			'x-wp-totalpages': '1',
		} )
	);

	render( <AllEvents /> );
	await screen.findByText( 'Copyable Event' );

	const copyableRow = screen.getByRole( 'row', { name: /Copyable Event/ } );
	fireEvent.click(
		within( copyableRow ).getByRole( 'button', { name: 'Actions' } )
	);
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Copy' } ) );
	expect( window.location.href ).toContain( '#exact-server-url' );
} );

it( 'uses the series source URL for an expanded generated occurrence', async () => {
	render( <AllEvents /> );
	await screen.findByText( 'Summer Workshops' );
	fireEvent.click(
		screen.getByRole( 'button', { name: 'Expand series dates' } )
	);

	const generatedRow = screen
		.getAllByRole( 'row' )
		.find( ( row ) => row.textContent.includes( 'Series date' ) );
	fireEvent.click(
		within( generatedRow ).getByRole( 'button', { name: 'Actions' } )
	);
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Copy' } ) );
	expect( window.location.href ).toContain( '#series-source-url' );
} );

it( 'shows human-readable linked-post statuses while preserving edit links', async () => {
	mockEventsResponse(
		jsonResponse( linkedEvents, {
			'x-wp-total': '3',
			'x-wp-totalpages': '1',
		} )
	);

	render( <AllEvents /> );

	expect( await screen.findByText( '(Published)' ) ).toBeInTheDocument();
	expect(
		screen.getByText( '(Localized pending review)' )
	).toBeInTheDocument();
	expect( screen.getByText( '(Needs Review Soon)' ) ).toBeInTheDocument();
	expect(
		screen.getByRole( 'link', { name: 'Published Post (Published)' } )
	).toHaveAttribute( 'href', '#published-edit-url' );
} );

it( 'renders the venue name and a "No location" fallback in the Location column', async () => {
	const venueEvent = {
		...copyableEvent,
		id: 30,
		title: 'Venue Event',
		venue_id: 5,
	};
	mockEventsResponse(
		jsonResponse( [ venueEvent, masterEvent ], {
			'x-wp-total': '2',
			'x-wp-totalpages': '1',
		} )
	);

	render( <AllEvents /> );
	await screen.findByText( 'Venue Event' );

	const venueRow = screen.getByRole( 'row', { name: /Venue Event/ } );
	expect(
		within( venueRow ).getByText( 'Community Hall' )
	).toBeInTheDocument();

	const masterRow = screen.getByRole( 'row', { name: /Summer Workshops/ } );
	expect(
		within( masterRow ).getByText( 'No location' )
	).toBeInTheDocument();
} );

it( 'requests events for the selected venue when the Location filter is used', async () => {
	render( <AllEvents /> );
	await screen.findByText( 'Summer Workshops' );

	fireEvent.click( screen.getByRole( 'button', { name: 'Add filter' } ) );
	fireEvent.click(
		await screen.findByRole( 'menuitem', { name: 'Location' } )
	);
	fireEvent.click(
		await screen.findByRole( 'option', { name: 'Community Hall' } )
	);

	await waitFor( () => {
		const venueRequest = apiFetch.mock.calls.find(
			( [ request ] ) =>
				request.path.includes( '/event-dates/all' ) &&
				request.path.includes( 'venue_id=5' )
		);
		expect( venueRequest ).toBeTruthy();
	} );
} );

// Shared list request lifecycle (#2763): search, sort, page size, pages,
// header totals, empty and failed requests, and the list-specific filters.

function listRequestParams() {
	const listCalls = apiFetch.mock.calls.filter( ( [ request ] ) =>
		request.path.startsWith( '/fair-events/v1/event-dates/all' )
	);
	const { path } = listCalls.at( -1 )[ 0 ];
	return new URLSearchParams( path.split( '?' )[ 1 ] || '' );
}

it( 'requests the default page and keeps server totals when a series expands', async () => {
	mockEventsResponse(
		jsonResponse( [ masterEvent ], {
			'x-wp-total': '76',
			'x-wp-totalpages': '4',
		} )
	);

	render( <AllEvents /> );
	await screen.findByText( 'Summer Workshops' );

	expect( listRequestParams().toString() ).toBe(
		'orderby=start_date&order=desc&per_page=25&page=1'
	);
	expect( screen.getByText( 'of 4' ) ).toBeInTheDocument();

	fireEvent.click(
		screen.getByRole( 'button', { name: 'Expand series dates' } )
	);
	await waitFor( () =>
		expect( screen.getAllByRole( 'row' ) ).toHaveLength( 4 )
	);

	expect( screen.getByText( 'of 4' ) ).toBeInTheDocument();
	expect(
		apiFetch.mock.calls.filter( ( [ request ] ) =>
			request.path.startsWith( '/fair-events/v1/event-dates/all' )
		)
	).toHaveLength( 1 );
} );

it( 'sends search, sort, page size and page changes to the list endpoint', async () => {
	mockEventsResponse(
		jsonResponse( [ copyableEvent ], {
			'x-wp-total': '76',
			'x-wp-totalpages': '4',
		} )
	);

	render( <AllEvents /> );
	await screen.findByText( 'Copyable Event' );

	fireEvent.change( screen.getByRole( 'searchbox' ), {
		target: { value: 'yoga' },
	} );
	await waitFor( () =>
		expect( listRequestParams().get( 'search' ) ).toBe( 'yoga' )
	);

	await act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name: 'Name' } ) )
	);
	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: 'Sort ascending' } )
		)
	);
	await waitFor( () => {
		expect( listRequestParams().get( 'orderby' ) ).toBe( 'title' );
		expect( listRequestParams().get( 'order' ) ).toBe( 'asc' );
	} );

	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'View options' } )
		)
	);
	await act( async () =>
		fireEvent.click( screen.getByRole( 'radio', { name: '50' } ) )
	);
	await waitFor( () =>
		expect( listRequestParams().get( 'per_page' ) ).toBe( '50' )
	);
	fireEvent.keyDown( document.activeElement, { key: 'Escape' } );

	await act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name: 'Next page' } ) )
	);
	await waitFor( () =>
		expect( listRequestParams().get( 'page' ) ).toBe( '2' )
	);
	expect( listRequestParams().get( 'search' ) ).toBe( 'yoga' );
} );

it.each( [
	[ 'Link Type', 'External', 'link_type=external' ],
	[ 'Type', 'Series', 'occurrence_type=master' ],
	[ 'Location', 'No location', 'venue_id=none' ],
] )(
	'sends the %s filter as a list-specific parameter',
	async ( fieldLabel, optionLabel, expectedParam ) => {
		render( <AllEvents /> );
		await screen.findByText( 'Summer Workshops' );

		fireEvent.click( screen.getByRole( 'button', { name: 'Add filter' } ) );
		fireEvent.click(
			await screen.findByRole( 'menuitem', { name: fieldLabel } )
		);
		fireEvent.click(
			await screen.findByRole( 'option', { name: optionLabel } )
		);

		await waitFor( () =>
			expect( listRequestParams().toString() ).toContain( expectedParam )
		);
	}
);

it( 'shows the empty state when no event dates match', async () => {
	mockEventsResponse(
		jsonResponse( [], { 'x-wp-total': '0', 'x-wp-totalpages': '0' } )
	);

	render( <AllEvents /> );

	expect( await screen.findByText( 'No results' ) ).toBeInTheDocument();
	expect(
		screen.queryByRole( 'button', { name: 'Expand series dates' } )
	).not.toBeInTheDocument();
} );

it( 'keeps the previous rows and totals when a list request fails', async () => {
	mockEventsResponse(
		jsonResponse( [ masterEvent ], {
			'x-wp-total': '76',
			'x-wp-totalpages': '4',
		} )
	);

	render( <AllEvents /> );
	await screen.findByText( 'Summer Workshops' );

	const failure = new Error( 'Network down' );
	apiFetch.mockImplementation( ( { path } ) =>
		path.startsWith( '/fair-events/v1/venues' )
			? Promise.resolve( venues )
			: Promise.reject( failure )
	);

	await act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name: 'Next page' } ) )
	);

	await waitFor( () =>
		expect( console ).toHaveErroredWith( 'Error loading list:', failure )
	);
	expect( screen.getByText( 'Summer Workshops' ) ).toBeInTheDocument();
	expect( screen.getByText( 'of 4' ) ).toBeInTheDocument();
} );

describe( 'deleting from the list (#2794)', () => {
	const LIST = '/fair-events/v1/event-dates/all';
	const totals = ( items, pages = 1 ) => ( {
		'x-wp-total': String( items ),
		'x-wp-totalpages': String( pages ),
	} );
	const occurrence = {
		...masterEvent.children[ 0 ],
		title: null,
		effective_title: 'Summer &amp; Workshops',
	};
	const series = {
		...masterEvent,
		children: [
			occurrence,
			{ ...masterEvent.children[ 1 ], status: 'cancelled' },
		],
	};

	let lists;
	let onDelete;
	const deleteCalls = () =>
		apiFetch.mock.calls.filter( ( [ o ] ) => o.method === 'DELETE' );
	const listCalls = () =>
		apiFetch.mock.calls.filter( ( [ o ] ) => o.path.startsWith( LIST ) );

	// `lists` holds the successive list responses; the last one repeats.
	beforeEach( () => {
		onDelete = () => Promise.resolve( { deleted: true } );
		apiFetch.mockImplementation( ( { path, method } ) => {
			if ( method === 'DELETE' ) {
				return onDelete();
			}
			if ( path.startsWith( LIST ) ) {
				const next = lists.length > 1 ? lists.shift() : lists[ 0 ];
				return next instanceof Error
					? Promise.reject( next )
					: Promise.resolve( next );
			}
			return Promise.resolve( venues );
		} );
	} );

	const openMenu = async ( row ) =>
		act( async () => {
			fireEvent.click(
				within( row ).getByRole( 'button', { name: 'Actions' } )
			);
		} );
	const openDialog = async ( row, action ) => {
		await openMenu( row );
		await act( async () => {
			fireEvent.click( screen.getByRole( 'menuitem', { name: action } ) );
		} );
		return screen.getByRole( 'dialog' );
	};
	const confirm = ( dialog, name ) =>
		act( async () => {
			fireEvent.click( within( dialog ).getByRole( 'button', { name } ) );
		} );
	const expandSeries = () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Expand series dates' } )
		);
	const occurrenceRows = () =>
		screen
			.getAllByRole( 'row' )
			.filter( ( row ) => row.textContent.includes( 'Series date' ) );
	const seriesRow = () =>
		screen.getByRole( 'row', { name: /Summer Workshops/ } );

	it( 'offers each kind of row its own action', async () => {
		lists = [ jsonResponse( [ copyableEvent, series ], totals( 2 ) ) ];
		render( <AllEvents /> );
		await screen.findByText( 'Copyable Event' );
		expandSeries();

		for ( const [ row, action ] of [
			[
				screen.getByRole( 'row', { name: /Copyable Event/ } ),
				'Delete event',
			],
			[ seriesRow(), 'Delete series' ],
			[ occurrenceRows()[ 0 ], 'Delete occurrence' ],
			[ occurrenceRows()[ 1 ], 'Delete occurrence' ],
		] ) {
			await openMenu( row );
			expect(
				screen
					.getAllByRole( 'menuitem', { name: /^Delete/ } )
					.map( ( item ) => item.textContent )
			).toEqual( [ action ] );
			await act( async () => {
				fireEvent.keyDown( document.activeElement, { key: 'Escape' } );
			} );
		}
	} );

	it( 'names the event and its date, and cancelling deletes nothing', async () => {
		lists = [ jsonResponse( [ copyableEvent ], totals( 1 ) ) ];
		render( <AllEvents /> );
		await screen.findByText( 'Copyable Event' );
		const row = screen.getByRole( 'row', { name: /Copyable Event/ } );
		const dialog = await openDialog( row, 'Delete event' );

		expect( dialog ).toHaveAccessibleName(
			/^Delete event — Copyable Event, March 1, 2037 10:00/
		);
		expect( dialog ).toHaveTextContent( 'This cannot be undone.' );
		expect( dialog ).toHaveTextContent( 'Linked pages are kept.' );

		await confirm( dialog, 'Cancel' );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( deleteCalls() ).toHaveLength( 0 );
		expect(
			within( row ).getByRole( 'button', { name: 'Actions' } )
		).toHaveFocus();
	} );

	it( 'counts every date of a series, its first and cancelled ones included', async () => {
		lists = [
			jsonResponse( [ series ], totals( 1 ) ),
			jsonResponse( [], totals( 0, 0 ) ),
		];
		render( <AllEvents /> );
		await screen.findByText( 'Summer Workshops' );
		const dialog = await openDialog( seriesRow(), 'Delete series' );

		expect( dialog ).toHaveAccessibleName(
			'Delete series — Summer Workshops (3 dates)'
		);
		await confirm( dialog, 'Delete series' );
		expect( deleteCalls()[ 0 ][ 0 ].path ).toBe(
			'/fair-events/v1/event-dates/1'
		);
		expect( await screen.findByText( 'No results' ) ).toBeInTheDocument();
		expect( screen.getByRole( 'searchbox' ) ).toHaveFocus();
	} );

	it( 'deletes one date under its inherited title and keeps the series open', async () => {
		lists = [
			jsonResponse( [ series ], totals( 1 ) ),
			jsonResponse(
				[
					{
						...series,
						children: [ series.children[ 1 ] ],
						children_count: 1,
					},
				],
				totals( 1 )
			),
		];
		render( <AllEvents /> );
		await screen.findByText( 'Summer Workshops' );
		expandSeries();
		const dialog = await openDialog(
			occurrenceRows()[ 0 ],
			'Delete occurrence'
		);

		expect( dialog ).toHaveAccessibleName(
			/^Delete occurrence — Summer & Workshops, February 1, 2037 10:00/
		);
		expect( dialog ).toHaveTextContent(
			'The series, its other dates and linked pages are kept.'
		);

		await confirm( dialog, 'Delete occurrence' );
		expect( deleteCalls()[ 0 ][ 0 ].path ).toBe(
			'/fair-events/v1/event-dates/2'
		);
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect(
			screen.getByText(
				/Summer & Workshops on February 1, 2037.*deleted/,
				{
					selector: '.components-notice__content',
				}
			)
		).toBeInTheDocument();
		expect( occurrenceRows() ).toHaveLength( 1 );
		expect( screen.getByText( /\(1 dates\)/ ) ).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Collapse series dates' } )
		).toHaveFocus();
		// The same query again: search, filters, sort and page are kept.
		expect( listCalls() ).toHaveLength( 2 );
		expect( listCalls()[ 1 ] ).toEqual( listCalls()[ 0 ] );
	} );

	it( 'submits once while pending and keeps the dialog on failure', async () => {
		lists = [ jsonResponse( [ copyableEvent ], totals( 1 ) ) ];
		let reject;
		onDelete = () =>
			new Promise( ( _, rej ) => {
				reject = rej;
			} );
		render( <AllEvents /> );
		await screen.findByText( 'Copyable Event' );
		const dialog = await openDialog(
			screen.getByRole( 'row', { name: /Copyable Event/ } ),
			'Delete event'
		);
		const button = within( dialog ).getByRole( 'button', {
			name: 'Delete event',
		} );
		fireEvent.click( button );
		fireEvent.click( button );

		expect( deleteCalls() ).toHaveLength( 1 );
		expect(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		).toBeDisabled();

		await act( async () => {
			reject( {
				code: 'rest_event_date_has_records',
				message: 'This event has registrations.',
			} );
		} );
		expect(
			within( dialog ).getByText( 'This event has registrations.', {
				selector: '.components-notice__content',
			} )
		).toBeInTheDocument();
		expect( listCalls() ).toHaveLength( 1 );
		expect( screen.getByText( 'Copyable Event' ) ).toBeInTheDocument();
	} );

	it( 'treats an event that is already gone as deleted', async () => {
		lists = [
			jsonResponse( [ copyableEvent ], totals( 1 ) ),
			jsonResponse( [], totals( 0, 0 ) ),
		];
		onDelete = () =>
			Promise.reject( { code: 'rest_event_date_not_found' } );
		render( <AllEvents /> );
		await screen.findByText( 'Copyable Event' );
		await confirm(
			await openDialog(
				screen.getByRole( 'row', { name: /Copyable Event/ } ),
				'Delete event'
			),
			'Delete event'
		);

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( await screen.findByText( 'No results' ) ).toBeInTheDocument();
	} );

	it( 'moves to the last page when the current one became empty', async () => {
		const last = { ...copyableEvent, id: 11, title: 'Last Event' };
		lists = [
			jsonResponse( [ copyableEvent ], totals( 26, 2 ) ),
			jsonResponse( [ last ], totals( 26, 2 ) ),
			jsonResponse( [], totals( 25, 1 ) ),
			jsonResponse( [ copyableEvent ], totals( 25, 1 ) ),
		];
		render( <AllEvents /> );
		await screen.findByText( 'Copyable Event' );
		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Next page' } )
			)
		);
		await confirm(
			await openDialog(
				screen.getByRole( 'row', { name: /Last Event/ } ),
				'Delete event'
			),
			'Delete event'
		);

		expect(
			await screen.findByText( 'Copyable Event' )
		).toBeInTheDocument();
		expect( listRequestParams().get( 'page' ) ).toBe( '1' );
	} );

	it( 'reports a failed refresh apart from the deletion and retries it', async () => {
		const failure = new Error( 'Network down' );
		lists = [
			jsonResponse( [ copyableEvent, series ], totals( 2 ) ),
			failure,
			jsonResponse( [ series ], totals( 1 ) ),
		];
		render( <AllEvents /> );
		await screen.findByText( 'Copyable Event' );
		await confirm(
			await openDialog(
				screen.getByRole( 'row', { name: /Copyable Event/ } ),
				'Delete event'
			),
			'Delete event'
		);

		expect( console ).toHaveErroredWith( 'Error loading list:', failure );
		expect(
			screen.queryByRole( 'row', { name: /Copyable Event/ } )
		).not.toBeInTheDocument();
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Refresh the list' } )
			);
		} );
		expect(
			screen.queryByRole( 'button', { name: 'Refresh the list' } )
		).not.toBeInTheDocument();
		expect( deleteCalls() ).toHaveLength( 1 );
	} );
} );

it( 'offers no deletion without the capability', async () => {
	window.fairEventsAllEventsData.canDelete = false;
	render( <AllEvents /> );
	const row = await screen.findByRole( 'row', { name: /Summer Workshops/ } );
	await act( async () => {
		fireEvent.click(
			within( row ).getByRole( 'button', { name: 'Actions' } )
		);
	} );
	window.fairEventsAllEventsData.canDelete = true;

	expect(
		screen.getByRole( 'menuitem', { name: 'Edit' } )
	).toBeInTheDocument();
	expect(
		screen.queryByRole( 'menuitem', { name: /^Delete/ } )
	).not.toBeInTheDocument();
} );
