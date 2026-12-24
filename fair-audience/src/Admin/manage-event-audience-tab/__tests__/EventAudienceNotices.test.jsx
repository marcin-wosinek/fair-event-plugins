/**
 * @jest-environment jsdom
 *
 * Component tests for the Audience tab's notices (#2825): an expired payment
 * hold keeps both ways to resolve it, a failure in a dialog stays there with
 * the entered values, and failures outside a dialog stay until dismissed or
 * retried, whatever happens elsewhere on the tab.
 */
import '@testing-library/jest-dom';
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventAudience from '../EventAudience.js';

jest.mock( '@wordpress/api-fetch' );

const TICKET = {
	id: 101,
	position: 1,
	reference: 'AAAA1111',
	ticket_type_id: 3,
	ticket_type_name: 'Regular',
	status: 'confirmed',
	attended_at: null,
	activity_ids: [],
	activity_names: [],
	confirmed_activity_ids: [],
};
const person = ( id, name, overrides = {} ) => ( {
	id,
	participant_id: id,
	event_date_id: 5,
	is_series_pass: false,
	participant_name: name,
	name: name.split( ' ' )[ 0 ],
	surname: name.split( ' ' )[ 1 ],
	participant_email: `p${ id }@example.test`,
	email_profile: 'minimal',
	label: 'signed_up',
	ticket_type_id: null,
	ticket_type_name: null,
	attended_at: null,
	created_at: '2026-01-01 10:00:00',
	payment_expires_at: null,
	ticket_option_names: [],
	ticket_option_ids: [],
	tickets: [],
	cancelled_tickets: [],
	admin_comment: '',
	...overrides,
} );
const HOLDER = person( 1, 'Jane Doe', { tickets: [ TICKET ] } );
const LAPSED = person( 2, 'Lena Lapsed', {
	label: 'pending_payment',
	payment_expires_at: '2020-01-01 10:00:00',
} );

const SIBLINGS = [ 5, 6 ].map( ( id ) => ( {
	id,
	start_date: `2026-01-0${ id }`,
	start_time: '10:00:00',
} ) );

/**
 * @param {Function} write Answers every request that changes something.
 */
function renderAudience( write ) {
	apiFetch.mockImplementation( ( args ) => {
		if ( args.method ) {
			return write( args );
		}
		if ( args.path.endsWith( '/event-dates/5/participants' ) ) {
			return Promise.resolve( [ HOLDER, LAPSED ] );
		}
		if ( args.path.includes( '/siblings' ) ) {
			return Promise.resolve( SIBLINGS );
		}
		if ( args.path.endsWith( '/event-dates/5/tickets' ) ) {
			return Promise.resolve( {
				options: [ { id: 7, name: 'Workshop', short_name: 'WS' } ],
				ticket_types: [],
			} );
		}
		return Promise.resolve( [] );
	} );
	render(
		<EventAudience
			eventId={ 1 }
			eventDateId={ 5 }
			audienceUrl="admin.php?page=fair-audience&event_date_id="
			eventTitle="Weekly class"
		/>
	);
}

const failure = ( message ) => () => Promise.reject( new Error( message ) );

/**
 * A write that waits, for checking what the pending dialog allows.
 *
 * @return {Object} The write, and the function that makes it fail.
 */
function pendingWrite() {
	let reject;
	return {
		write: () =>
			new Promise( ( resolve, rejectPromise ) => {
				reject = rejectPromise;
			} ),
		fail: ( message ) => reject( new Error( message ) ),
	};
}

const noticesIn = ( container, status ) =>
	Array.from(
		container.querySelectorAll( `.components-notice.is-${ status }` )
	);

const button = ( container, name ) =>
	within( container ).getByRole( 'button', { name } );

const openLapsedHold = async () => {
	fireEvent.click( await screen.findByRole( 'button', { name: 'Review' } ) );
	return screen.getByRole( 'dialog' );
};

const failCheckIn = async () => {
	const checkIn = await screen.findByRole( 'checkbox', {
		name: 'Checked in: Ticket 1 — Regular (AAAA1111)',
	} );
	fireEvent.click( checkIn );
	await waitFor( () =>
		expect( noticesIn( document, 'error' ) ).toHaveLength( 1 )
	);
	return checkIn;
};

beforeEach( () => {
	jest.spyOn( console, 'warn' ).mockImplementation( () => {} );
	jest.spyOn( console, 'error' ).mockImplementation( () => {} );
} );

afterEach( () => {
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

describe( 'EventAudience — notices (#2825)', () => {
	it( 'offers both resolutions of an expired hold in a warning', async () => {
		const saved = [];
		renderAudience( ( { data } ) => {
			saved.push( data );
			return Promise.resolve( { label: data.label } );
		} );
		const dialog = await openLapsedHold();

		const [ warning ] = noticesIn( dialog, 'warning' );
		expect( warning ).toHaveTextContent( 'Pending payment hold expired' );
		fireEvent.click( button( warning, 'Cancel signup' ) );
		expect( warning ).toHaveTextContent( 'Will mark as Interested' );
		fireEvent.click( button( warning, 'Confirm signup' ) );
		expect( warning ).toHaveTextContent( 'Will mark as Signed up' );

		fireEvent.click( button( dialog, 'Save' ) );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( saved ).toEqual( [
			expect.objectContaining( { label: 'signed_up' } ),
		] );
		expect(
			document.querySelector( '.components-snackbar' )
		).toHaveTextContent( 'Signup confirmed.' );
	} );

	it( 'keeps the edits and the decision when saving a participant fails', async () => {
		const { write, fail } = pendingWrite();
		renderAudience( write );
		const dialog = await openLapsedHold();
		const comment = within( dialog ).getByLabelText( 'Admin comment' );
		fireEvent.change( comment, { target: { value: 'Pays in cash' } } );
		fireEvent.click( button( dialog, 'Confirm signup' ) );
		fireEvent.click( button( dialog, 'Save' ) );

		// The outcome is not known yet, so the dialog cannot be dismissed.
		expect( button( dialog, 'Cancel' ) ).toBeDisabled();
		fireEvent.click( button( dialog, 'Close' ) );
		expect( dialog ).toBeInTheDocument();

		fail( 'Could not save.' );
		await waitFor( () =>
			expect( noticesIn( dialog, 'error' ) ).toHaveLength( 1 )
		);
		expect( noticesIn( dialog, 'error' )[ 0 ] ).toHaveTextContent(
			'Could not save.'
		);
		expect( comment ).toHaveValue( 'Pays in cash' );
		expect( dialog ).toHaveTextContent( 'Will mark as Signed up' );
		expect( button( dialog, 'Save' ) ).toBeEnabled();
	} );

	it( 'keeps the move dialog open with the reason when a move fails', async () => {
		renderAudience( failure( 'That date is full.' ) );
		const [ move ] = await screen.findAllByRole( 'button', {
			name: 'Move',
		} );
		fireEvent.click( move );
		const dialog = screen.getByRole( 'dialog' );
		fireEvent.click( button( dialog, 'Move' ) );

		await waitFor( () =>
			expect( noticesIn( dialog, 'error' ) ).toHaveLength( 1 )
		);
		expect( dialog ).toHaveTextContent( 'That date is full.' );
	} );

	it( 'keeps the consent answers when recording them fails', async () => {
		renderAudience( failure( 'Could not record.' ) );
		await screen.findByRole( 'button', { name: 'Review' } );
		fireEvent.click(
			screen.getByRole( 'button', { name: /email consent/i } )
		);
		const dialog = screen.getByRole( 'dialog' );
		fireEvent.click(
			within( dialog ).getAllByRole( 'button', { name: 'No' } )[ 0 ]
		);
		const save = button( dialog, 'Save consent' );
		fireEvent.click( save );

		await waitFor( () =>
			expect( noticesIn( dialog, 'error' ) ).toHaveLength( 1 )
		);
		expect( dialog ).toHaveTextContent( 'Could not record.' );
		// Still selected: there is something to save again.
		expect( save ).toBeEnabled();
	} );

	it( 'warns, until dismissed, when some consent emails failed', async () => {
		renderAudience( () =>
			Promise.resolve( {
				upgraded: 1,
				declined: 0,
				skipped: 0,
				email_failed: 1,
			} )
		);
		await screen.findByRole( 'button', { name: 'Review' } );
		fireEvent.click(
			screen.getByRole( 'button', { name: /email consent/i } )
		);
		const dialog = screen.getByRole( 'dialog' );
		fireEvent.click(
			within( dialog ).getAllByRole( 'button', { name: 'Yes' } )[ 0 ]
		);
		fireEvent.click( button( dialog, 'Save consent' ) );

		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		const [ warning ] = noticesIn( document, 'warning' );
		expect( warning ).toHaveTextContent( '1 email(s) failed.' );
		fireEvent.click( button( warning, 'Close' ) );
		expect( warning ).not.toBeInTheDocument();
	} );

	it( 'names the ticket whose check-in failed until it is retried', async () => {
		let online = false;
		renderAudience( () =>
			online
				? Promise.resolve( {
						...TICKET,
						attended_at: '2026-01-05 10:00:00',
					} )
				: Promise.reject( new Error( 'Offline.' ) )
		);
		const checkIn = await failCheckIn();
		expect( checkIn ).not.toBeChecked();
		const [ error ] = noticesIn( document, 'error' );
		expect( error ).toHaveTextContent(
			'The check-in of Jane Doe (ticket AAAA1111) could not be saved. Try again.'
		);
		expect( error ).toHaveTextContent( 'Offline.' );

		online = true;
		fireEvent.click( checkIn );
		await waitFor( () => expect( error ).not.toBeInTheDocument() );
		await waitFor( () => expect( checkIn ).toBeChecked() );
	} );

	it( 'keeps an unresolved error when another action fails too', async () => {
		renderAudience( failure( 'Offline.' ) );
		await failCheckIn();

		jest.spyOn( window, 'open' ).mockReturnValue( null );
		fireEvent.click( screen.getByRole( 'button', { name: 'Print list' } ) );

		await waitFor( () =>
			expect( noticesIn( document, 'error' ) ).toHaveLength( 2 )
		);
		expect( noticesIn( document, 'error' )[ 1 ] ).toHaveTextContent(
			'Could not open print window. Please allow pop-ups.'
		);
	} );
} );
