/**
 * @jest-environment jsdom
 *
 * Component tests for the All Participants page:
 *   - Header/columns polish pass (#1055): "Add Participant" renders as a
 *     header page-title-action outside the card; default columns drop
 *     Phone/Instagram/Status/Email Profile in favor of a single Mailing
 *     column; profile and status filters remain available even though their
 *     columns are hidden.
 *   - Confirm-then-delete flow (#1056, #1775): deletion is confirmed in the
 *     shared deletion popup; this covers the popup opening and naming the
 *     participant, confirming (fires the DELETE request, reloads and
 *     reports it), cancelling (fires no request), and a failure staying in
 *     the popup.
 */
import '@testing-library/jest-dom';
import {
	act,
	render,
	screen,
	waitFor,
	fireEvent,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import AllParticipants from '../AllParticipants.js';

jest.mock( '@wordpress/api-fetch' );

const PARTICIPANTS = [
	{
		id: 1,
		name: 'Jane',
		surname: 'Doe',
		email: 'jane@example.com',
		phone: '',
		instagram: '',
		email_profile: 'marketing',
		status: 'confirmed',
		groups: [],
		wp_user: null,
		events_signed_up: 0,
		events_collaborated: 0,
	},
	{
		id: 2,
		name: 'John',
		surname: 'Roe',
		email: 'john@example.com',
		phone: '',
		instagram: '',
		email_profile: 'minimal',
		status: 'confirmed',
		mailing_request: {
			source: 'checkout',
			requested_at: '2026-06-01T10:00:00Z',
			expires_at: '2026-06-08T10:00:00Z',
		},
		groups: [],
		wp_user: null,
		events_signed_up: 0,
		events_collaborated: 0,
	},
	{
		id: 3,
		name: 'Amy',
		surname: 'Fox',
		email: 'amy@example.com',
		phone: '',
		instagram: '',
		email_profile: 'minimal',
		status: 'confirmed',
		groups: [],
		wp_user: null,
		events_signed_up: 0,
		events_collaborated: 0,
	},
	{
		id: 4,
		name: 'Bo',
		surname: 'Lee',
		email: 'bo@example.com',
		phone: '',
		instagram: '',
		email_profile: 'declined',
		status: 'confirmed',
		mailing_request: {
			source: 'csv_import',
			requested_at: '2026-06-01T10:00:00Z',
			expires_at: null,
		},
		groups: [],
		wp_user: null,
		events_signed_up: 0,
		events_collaborated: 0,
	},
];

const STATS = { total: 4, mailing: 1, pending: 1, declined: 1 };

function mockApiFetch() {
	apiFetch.mockImplementation( ( { path, parse } ) => {
		if (
			path.startsWith( '/fair-audience/v1/participants' ) &&
			parse === false
		) {
			return Promise.resolve( {
				headers: new Map( [
					[ 'X-WP-Total', String( PARTICIPANTS.length ) ],
					[ 'X-WP-TotalPages', '1' ],
				] ),
				json: () => Promise.resolve( PARTICIPANTS ),
			} );
		}
		if ( path === '/fair-audience/v1/participants/stats' ) {
			return Promise.resolve( STATS );
		}
		if ( path === '/fair-audience/v1/groups' ) {
			return Promise.resolve( [] );
		}
		return Promise.resolve( [] );
	} );
}

const mockParticipant = {
	id: 1,
	name: 'John',
	surname: 'Doe',
	email: 'john@example.com',
	status: 'confirmed',
	mailing_request: {
		source: 'checkout',
		requested_at: '2026-06-01T10:00:00Z',
		expires_at: '2026-06-08T10:00:00Z',
	},
};

function mockList( items ) {
	apiFetch.mockImplementation( ( opts ) => {
		if ( opts.parse === false ) {
			return Promise.resolve( {
				headers: new Map( [
					[ 'X-WP-Total', String( items.length ) ],
					[ 'X-WP-TotalPages', '1' ],
				] ),
				json: () => Promise.resolve( items ),
			} );
		}
		return Promise.resolve( {} );
	} );
}

beforeEach( () => {
	window.fairAudienceAllParticipantsData = {
		participantsUrl: 'admin.php?page=fair-audience&event_date_id=',
	};
	jest.spyOn( console, 'error' ).mockImplementation( () => {} );
	mockApiFetch();
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

describe( 'AllParticipants — header action', () => {
	it( 'renders Add Participant as a page-title-action outside the card and opens the modal', async () => {
		render( <AllParticipants /> );

		await screen.findByText( 'Jane Doe' );

		const addButton = screen.getByRole( 'button', {
			name: 'Add Participant',
		} );
		expect( addButton ).toHaveClass( 'page-title-action' );
		expect( addButton.closest( '.components-card' ) ).toBeNull();

		fireEvent.click( addButton );
		expect( await screen.findByRole( 'dialog' ) ).toBeInTheDocument();
	} );
} );

describe( 'AllParticipants — default columns', () => {
	it( 'hides Phone/Instagram/Status/Email Profile and shows Mailing', async () => {
		render( <AllParticipants /> );

		await screen.findByText( 'Jane Doe' );

		expect(
			screen.queryByRole( 'columnheader', { name: 'Phone' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'columnheader', { name: 'Instagram' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'columnheader', { name: 'Status' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'columnheader', { name: 'Email Profile' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'columnheader', { name: 'Mailing' } )
		).toBeInTheDocument();
	} );
} );

describe( 'AllParticipants — Mailing column mapping', () => {
	it( 'shows the current permission, with a pending request beside it', async () => {
		render( <AllParticipants /> );

		const janeRow = ( await screen.findByText( 'Jane Doe' ) ).closest(
			'tr'
		);
		expect(
			within( janeRow ).getByText( 'Marketing' )
		).toBeInTheDocument();

		const johnRow = screen.getByText( 'John Roe' ).closest( 'tr' );
		expect(
			within( johnRow ).getByText( 'Minimal — mailing request pending' )
		).toBeInTheDocument();

		const amyRow = screen.getByText( 'Amy Fox' ).closest( 'tr' );
		expect( within( amyRow ).getByText( 'Minimal' ) ).toBeInTheDocument();

		const boRow = screen.getByText( 'Bo Lee' ).closest( 'tr' );
		expect(
			within( boRow ).getByText( 'No — mailing request pending' )
		).toBeInTheDocument();
	} );
} );

describe( 'AllParticipants — filters preserved', () => {
	it( 'still offers profile and status filters despite hidden columns', async () => {
		render( <AllParticipants /> );

		await screen.findByText( 'Jane Doe' );

		// Floating UI positions the opened menu asynchronously; let it settle
		// inside act().
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: /add filter/i } )
			);
		} );

		expect(
			screen.getByRole( 'menuitem', { name: 'Email Profile' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'menuitem', { name: 'Status' } )
		).toBeInTheDocument();
	} );
} );

describe( 'AllParticipants — stat tiles (#1054)', () => {
	it( 'renders the tile counts from the stats endpoint', async () => {
		render( <AllParticipants /> );

		await screen.findByText( 'Jane Doe' );

		expect( screen.getByText( 'Audience total' ) ).toBeInTheDocument();
		expect( screen.getByText( 'In the mailing' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Pending confirmation' )
		).toBeInTheDocument();
		expect( screen.getByText( 'Declined' ) ).toBeInTheDocument();

		expect( screen.getAllByText( '4' ).length ).toBeGreaterThan( 0 );
		expect( screen.getAllByText( '1' ).length ).toBe( 3 );
	} );

	it( 'clicking the Pending tile filters the participants list by pending requests', async () => {
		render( <AllParticipants /> );

		await screen.findByText( 'Jane Doe' );
		apiFetch.mockClear();

		fireEvent.click(
			screen.getByText( 'Pending confirmation' ).closest( 'button' )
		);

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					path: expect.stringContaining( 'mailing_request=pending' ),
					parse: false,
				} )
			)
		);
	} );
} );

describe( 'AllParticipants — search and filters in the URL (#2466)', () => {
	afterEach( () => {
		window.history.replaceState( null, '', '/' );
	} );

	it( 'loads the search and filters from the list URL', async () => {
		window.history.replaceState(
			null,
			'',
			'/wp-admin/admin.php?page=fair-audience&search=ana%2Blist%40example.com&email_profile=marketing&status=confirmed'
		);

		render( <AllParticipants /> );
		await screen.findByText( 'Jane Doe' );

		const listPaths = apiFetch.mock.calls
			.map( ( [ options ] ) => options )
			.filter( ( options ) => options.parse === false )
			.map( ( options ) => options.path );
		const params = new URLSearchParams( listPaths[ 0 ].split( '?' )[ 1 ] );
		expect( params.get( 'search' ) ).toBe( 'ana+list@example.com' );
		expect( params.get( 'email_profile' ) ).toBe( 'marketing' );
		expect( params.get( 'status' ) ).toBe( 'confirmed' );
		expect(
			screen.getByText( 'In the mailing' ).closest( 'button' )
		).toHaveAttribute( 'aria-pressed', 'true' );
	} );

	it( 'replaces the current URL when a tile filters, and clears it again', async () => {
		window.history.replaceState(
			null,
			'',
			'/wp-admin/admin.php?page=fair-audience#list'
		);
		const pushState = jest.spyOn( window.history, 'pushState' );
		const historyLength = window.history.length;

		render( <AllParticipants /> );
		await screen.findByText( 'Jane Doe' );

		fireEvent.click(
			screen.getByText( 'In the mailing' ).closest( 'button' )
		);
		await waitFor( () =>
			expect( window.location.search ).toBe(
				'?page=fair-audience&email_profile=marketing&status=confirmed'
			)
		);
		expect( window.location.hash ).toBe( '#list' );

		fireEvent.click(
			screen.getByText( 'Audience total' ).closest( 'button' )
		);
		await waitFor( () =>
			expect( window.location.search ).toBe( '?page=fair-audience' )
		);

		expect( pushState ).not.toHaveBeenCalled();
		expect( window.history.length ).toBe( historyLength );
	} );
} );

describe( 'confirm-then-delete flow (#1056, #1775)', () => {
	const QUESTION = 'Permanently delete the participant profile of John Doe?';

	const openDelete = async () => {
		render( <AllParticipants /> );
		await waitFor( () =>
			expect( screen.getByText( 'John Doe' ) ).toBeInTheDocument()
		);

		fireEvent.click( screen.getByRole( 'button', { name: 'Actions' } ) );
		fireEvent.click( await screen.findByText( 'Delete' ) );
		return screen.findByRole( 'dialog', {
			name: 'Delete participant — John Doe',
		} );
	};

	it( 'names the participant and requires confirmation before deleting', async () => {
		mockList( [ mockParticipant ] );

		const dialog = await openDelete();

		expect( dialog ).toHaveTextContent( QUESTION );
		expect( dialog ).toHaveTextContent(
			'Deleting a profile does not cancel tickets, delete event registrations or refund payments.'
		);
		expect(
			within( dialog ).getByRole( 'button', {
				name: 'Delete participant',
			} )
		).toBeInTheDocument();
		expect( apiFetch ).not.toHaveBeenCalledWith(
			expect.objectContaining( { method: 'DELETE' } )
		);
	} );

	it( 'fires no DELETE request when cancelled', async () => {
		mockList( [ mockParticipant ] );

		const dialog = await openDelete();
		fireEvent.click(
			within( dialog ).getByRole( 'button', { name: 'Cancel' } )
		);

		await waitFor( () =>
			expect( screen.queryByText( QUESTION ) ).not.toBeInTheDocument()
		);

		expect( apiFetch ).not.toHaveBeenCalledWith(
			expect.objectContaining( { method: 'DELETE' } )
		);
	} );

	it( 'fires a DELETE request, reloads and reports it when confirmed', async () => {
		mockList( [ mockParticipant ] );

		const dialog = await openDelete();
		const listLoads = () =>
			apiFetch.mock.calls.filter(
				( [ request ] ) => request.parse === false
			).length;
		const loadsBefore = listLoads();
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Delete participant',
			} )
		);

		await waitFor( () =>
			expect( apiFetch ).toHaveBeenCalledWith(
				expect.objectContaining( {
					path: '/fair-audience/v1/participants/1',
					method: 'DELETE',
				} )
			)
		);

		await waitFor( () =>
			expect( screen.queryByText( QUESTION ) ).not.toBeInTheDocument()
		);
		// Shown in the snackbar and spoken through the live region.
		expect(
			( await screen.findAllByText( '1 participant profile deleted.' ) )
				.length
		).toBeGreaterThan( 0 );
		expect( listLoads() ).toBeGreaterThan( loadsBefore );
	} );

	it( 'keeps the popup open with the reason when the deletion fails', async () => {
		apiFetch.mockImplementation( ( opts ) => {
			if ( opts.method === 'DELETE' ) {
				return Promise.reject( {
					message: 'Failed to delete participant.',
				} );
			}
			if ( opts.parse === false ) {
				return Promise.resolve( {
					headers: new Map( [
						[ 'X-WP-Total', '1' ],
						[ 'X-WP-TotalPages', '1' ],
					] ),
					json: () => Promise.resolve( [ mockParticipant ] ),
				} );
			}
			return Promise.resolve( {} );
		} );

		const dialog = await openDelete();
		fireEvent.click(
			within( dialog ).getByRole( 'button', {
				name: 'Delete participant',
			} )
		);

		await waitFor( () =>
			expect( dialog ).toHaveTextContent(
				'Failed to delete participant.'
			)
		);
		expect( dialog ).toHaveTextContent( QUESTION );
		expect(
			screen.queryByText( '1 participant profile deleted.' )
		).not.toBeInTheDocument();
	} );
} );
