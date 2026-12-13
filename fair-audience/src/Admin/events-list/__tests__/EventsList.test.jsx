/**
 * @jest-environment jsdom
 *
 * Component tests for the Fair Audience Events list (#2763).
 *
 * The list's search, sort, page size, pagination and totals run through the
 * shared usePaginatedDataView hook; these tests pin the requests it sends to
 * /fair-audience/v1/events and how it renders the responses.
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

jest.mock( '@wordpress/api-fetch' );

const EventsList = require( '../EventsList.js' ).default;

const SUPPORTED_PARAMS = [ 'search', 'orderby', 'order', 'per_page', 'page' ];

function listResponse( data, headers = {} ) {
	return {
		headers: {
			get: ( name ) => headers[ name.toLowerCase() ] ?? null,
		},
		json: () => Promise.resolve( data ),
	};
}

function event( id, title, participants ) {
	return {
		event_id: id,
		event_date_id: id + 100,
		title,
		event_date: '2037-02-01 10:00:00',
		participants,
		link: `#view-${ id }`,
	};
}

const firstPage = [
	event( 1, 'Spring Gala', 12 ),
	event( 2, 'Jazz Night', 4 ),
];

function lastRequestParams() {
	const { path } = apiFetch.mock.calls.at( -1 )[ 0 ];
	const [ base, query = '' ] = path.split( '?' );
	return { base, params: new URLSearchParams( query ) };
}

beforeEach( () => {
	window.CSS.supports = jest.fn( () => false );
	apiFetch.mockResolvedValue(
		listResponse( firstPage, {
			'x-wp-total': '60',
			'x-wp-totalpages': '3',
		} )
	);
} );

afterEach( () => {
	jest.clearAllMocks();
} );

it( 'requests the first page with the default sort and shows header totals', async () => {
	render( <EventsList /> );

	expect( await screen.findByText( 'Spring Gala' ) ).toBeInTheDocument();
	expect( screen.getByText( 'Jazz Night' ) ).toBeInTheDocument();
	expect( screen.getByText( 'of 3' ) ).toBeInTheDocument();
	expect(
		screen.getByRole( 'link', { name: 'Spring Gala' } )
	).toHaveAttribute(
		'href',
		'admin.php?page=fair-audience-event-participants&event_date_id=101'
	);

	const { base, params } = lastRequestParams();
	expect( base ).toBe( '/fair-audience/v1/events' );
	expect( params.toString() ).toBe(
		'orderby=event_date&order=desc&per_page=25&page=1'
	);
	expect( apiFetch.mock.calls[ 0 ][ 0 ].parse ).toBe( false );
} );

it( 'sends search, participant sort, page size and page changes', async () => {
	render( <EventsList /> );
	await screen.findByText( 'Spring Gala' );

	fireEvent.change( screen.getByRole( 'searchbox' ), {
		target: { value: 'gala' },
	} );
	await waitFor( () =>
		expect( lastRequestParams().params.get( 'search' ) ).toBe( 'gala' )
	);

	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Participants' } )
		)
	);
	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'menuitemradio', { name: 'Sort ascending' } )
		)
	);
	await waitFor( () => {
		const { params } = lastRequestParams();
		expect( params.get( 'orderby' ) ).toBe( 'participants' );
		expect( params.get( 'order' ) ).toBe( 'asc' );
	} );

	await act( async () =>
		fireEvent.click(
			screen.getByRole( 'button', { name: 'View options' } )
		)
	);
	await act( async () =>
		fireEvent.click( screen.getByRole( 'radio', { name: '10' } ) )
	);
	await waitFor( () =>
		expect( lastRequestParams().params.get( 'per_page' ) ).toBe( '10' )
	);
	fireEvent.keyDown( document.activeElement, { key: 'Escape' } );

	await act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name: 'Next page' } ) )
	);
	await waitFor( () =>
		expect( lastRequestParams().params.get( 'page' ) ).toBe( '2' )
	);

	const { params } = lastRequestParams();
	expect( params.get( 'search' ) ).toBe( 'gala' );
	expect( params.get( 'orderby' ) ).toBe( 'participants' );
	expect( params.get( 'per_page' ) ).toBe( '10' );

	// The events endpoint takes no list-specific filters.
	for ( const [ request ] of apiFetch.mock.calls ) {
		const query = new URLSearchParams( request.path.split( '?' )[ 1 ] );
		for ( const key of query.keys() ) {
			expect( SUPPORTED_PARAMS ).toContain( key );
		}
	}
} );

it( 'renders participant counts with a zero fallback', async () => {
	apiFetch.mockResolvedValue(
		listResponse( [ event( 3, 'Quiet Morning', 0 ), firstPage[ 0 ] ], {
			'x-wp-total': '2',
			'x-wp-totalpages': '1',
		} )
	);

	render( <EventsList /> );
	await screen.findByText( 'Quiet Morning' );

	const row = screen.getByRole( 'row', { name: /Quiet Morning/ } );
	expect( within( row ).getByText( '0' ) ).toBeInTheDocument();
	const galaRow = screen.getByRole( 'row', { name: /Spring Gala/ } );
	expect( within( galaRow ).getByText( '12' ) ).toBeInTheDocument();
} );

it( 'shows the empty state when the server returns no events', async () => {
	apiFetch.mockResolvedValue(
		listResponse( [], { 'x-wp-total': '0', 'x-wp-totalpages': '0' } )
	);

	render( <EventsList /> );

	expect( await screen.findByText( 'No results' ) ).toBeInTheDocument();
	expect( screen.queryByRole( 'link' ) ).not.toBeInTheDocument();
} );

it( 'keeps the previous rows and totals when a request fails', async () => {
	render( <EventsList /> );
	await screen.findByText( 'Spring Gala' );

	const failure = new Error( 'Network down' );
	apiFetch.mockRejectedValue( failure );

	await act( async () =>
		fireEvent.click( screen.getByRole( 'button', { name: 'Next page' } ) )
	);

	await waitFor( () =>
		expect( console ).toHaveErroredWith( 'Error loading list:', failure )
	);
	expect( screen.getByText( 'Spring Gala' ) ).toBeInTheDocument();
	expect( screen.getByText( 'of 3' ) ).toBeInTheDocument();
} );
