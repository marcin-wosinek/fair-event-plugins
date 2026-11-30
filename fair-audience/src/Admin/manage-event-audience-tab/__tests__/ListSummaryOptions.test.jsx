/**
 * @jest-environment jsdom
 *
 * The Audience lists in the List tab's Summary popup (#2526):
 *   - load the date's participants and activities when the popup opens,
 *   - copy the same text as the Audience tab's buttons for the unfiltered
 *     roster, including a non-stale pending payment in the activity counts,
 *   - follow the Audience availability rules,
 *   - explain a failed load and load again on request,
 *   - ignore a response for a date the popup no longer shows.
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
import EventAudience from '../EventAudience.js';
import ListSummaryOptions from '../ListSummaryOptions.js';

jest.mock( '@wordpress/api-fetch' );

const YOGA = { id: 101, name: 'Full Yoga Workshop', short_name: 'Yoga' };
const DANCE = { id: 102, name: 'Full Dance Workshop', short_name: '' };
const OPTIONS = [ YOGA, DANCE ];

let nextTicketId = 1;
const ticket = ( options ) => ( {
	id: nextTicketId++,
	reference: `REF${ nextTicketId }`,
	ticket_type_id: 3,
	ticket_type_name: 'Regular',
	status: 'confirmed',
	attended_at: null,
	activity_ids: options.map( ( o ) => o.id ),
	activity_names: options.map( ( o ) => o.name ),
	confirmed_activity_ids: options.map( ( o ) => o.id ),
} );

const participant = ( id, name, label, tickets, extra = {} ) => {
	const ids = [ ...new Set( tickets.flatMap( ( t ) => t.activity_ids ) ) ];
	return {
		id,
		participant_id: id + 10,
		event_date_id: 5,
		participant_name: name,
		participant_email: `p${ id }@x.test`,
		label,
		ticket_type_id: 3,
		ticket_type_name: 'Regular',
		attended_at: null,
		created_at: '2026-01-01 10:00:00',
		payment_expires_at: null,
		ticket_option_ids: ids,
		ticket_option_names: OPTIONS.filter( ( o ) =>
			ids.includes( o.id )
		).map( ( o ) => o.name ),
		confirmed_ticket_option_ids: ids,
		participant_ticket_option_ids: [],
		participant_ticket_option_names: [],
		tickets,
		...extra,
	};
};

const PARTICIPANTS = [
	participant( 1, 'Zoe Zed', 'signed_up', [ ticket( [ YOGA ] ) ] ),
	participant( 2, 'Amy Ash', 'signed_up', [
		ticket( [ YOGA, DANCE ] ),
		ticket( [ YOGA ] ),
	] ),
	participant( 3, 'Cal Crew', 'collaborator', [] ),
	participant( 4, 'Ivy Int', 'interested', [] ),
	// A hold still running occupies a seat for the activity counts.
	participant( 5, 'Pat Pending', 'pending_payment', [ ticket( [ DANCE ] ) ], {
		payment_expires_at: '2099-01-01 00:00:00',
	} ),
];

const LABELS = [ 'Ticket type', 'Activity', 'Activity summary', 'Participant' ];

function mockApi( { participants = PARTICIPANTS, options = OPTIONS } = {} ) {
	apiFetch.mockImplementation( ( { path } ) => {
		if ( path.endsWith( '/participants' ) ) {
			return participants instanceof Error
				? Promise.reject( participants )
				: Promise.resolve( participants );
		}
		if ( path.endsWith( '/tickets' ) ) {
			return Promise.resolve( { options, ticket_types: [] } );
		}
		return Promise.resolve( [] );
	} );
}

const option = ( name ) => screen.getByRole( 'button', { name } );

// Notices are also spoken through a live region; read the shown one.
const shownNotice = () => document.querySelector( '.components-notice' );

async function renderOptions( eventDateId = 5 ) {
	const copy = jest.fn();
	const view = render(
		<ListSummaryOptions eventDateId={ eventDateId } copy={ copy } />
	);
	await waitFor( () =>
		expect(
			view.container.querySelector( '.components-spinner' )
		).toBeNull()
	);
	return { copy, ...view };
}

// Text the Audience tab's own toolbar copies for the same data.
async function audienceCopies() {
	const writeText = jest.fn().mockResolvedValue( undefined );
	Object.defineProperty( window.navigator, 'clipboard', {
		value: { writeText },
		configurable: true,
	} );
	const { unmount } = render(
		<EventAudience eventId={ 1 } eventDateId={ 5 } audienceUrl="x" />
	);
	const toolbar = within(
		( await screen.findByText( 'Copy lists:' ) ).parentElement
	);
	await waitFor( () =>
		expect(
			toolbar.getByRole( 'button', { name: 'Activity' } )
		).toBeEnabled()
	);
	const copies = {};
	for ( const label of LABELS ) {
		await act( async () => {
			fireEvent.click( toolbar.getByRole( 'button', { name: label } ) );
		} );
		copies[ label ] = writeText.mock.calls.at( -1 )[ 0 ];
	}
	unmount();
	delete window.navigator.clipboard;
	return copies;
}

describe( 'ListSummaryOptions', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	it( 'copies the same lists as the Audience tab', async () => {
		mockApi();
		const expected = await audienceCopies();
		expect( expected.Activity ).toContain(
			'*Full Dance Workshop* (2 tickets)'
		);
		expect( expected.Participant ).toContain( '*Amy Ash* (2 tickets)\n' );
		expect( expected.Participant ).toContain( '*Zoe Zed*\n' );

		const { copy } = await renderOptions();

		for ( const label of LABELS ) {
			fireEvent.click( option( label ) );
			expect( copy ).toHaveBeenLastCalledWith(
				expected[ label ],
				expect.any( String )
			);
		}
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-audience/v1/event-dates/5/participants',
		} );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/fair-events/v1/event-dates/5/tickets',
		} );
	} );

	it( 'disables the activity lists for participants without activities', async () => {
		mockApi( { options: [] } );
		await renderOptions();

		expect( option( 'Ticket type' ) ).toBeEnabled();
		expect( option( 'Activity' ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( option( 'Activity summary' ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( option( 'Participant' ) ).toBeEnabled();
	} );

	it( 'disables every list for a date without participants', async () => {
		mockApi( { participants: [] } );
		await renderOptions();

		for ( const label of LABELS ) {
			expect( option( label ) ).toHaveAttribute(
				'aria-disabled',
				'true'
			);
		}
	} );

	it( 'needs a signed-up participant for the Participant list', async () => {
		mockApi( { participants: [ PARTICIPANTS[ 2 ], PARTICIPANTS[ 3 ] ] } );
		await renderOptions();

		expect( option( 'Ticket type' ) ).toBeEnabled();
		expect( option( 'Participant' ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
	} );

	it( 'explains a failed load and loads again on request', async () => {
		mockApi( { participants: new Error( 'Server error' ) } );
		const { copy } = await renderOptions();

		await waitFor( () =>
			expect( shownNotice() ).toHaveTextContent(
				'The participant lists could not be loaded.'
			)
		);
		fireEvent.click( option( 'Ticket type' ) );
		expect( copy ).not.toHaveBeenCalled();

		mockApi();
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );

		await waitFor( () => expect( option( 'Ticket type' ) ).toBeEnabled() );
		expect( shownNotice() ).toBeNull();
	} );

	it( 'ignores a response for a date it no longer shows', async () => {
		const pending = {};
		apiFetch.mockImplementation(
			( { path } ) =>
				new Promise( ( resolve ) => {
					pending[ path ] = resolve;
				} )
		);
		const copy = jest.fn();
		const { rerender } = render(
			<ListSummaryOptions eventDateId={ 5 } copy={ copy } />
		);
		rerender( <ListSummaryOptions eventDateId={ 6 } copy={ copy } /> );

		await act( async () => {
			pending[ '/fair-audience/v1/event-dates/6/participants' ]( [] );
			pending[ '/fair-events/v1/event-dates/6/tickets' ]( {
				options: [],
			} );
		} );
		await act( async () => {
			pending[ '/fair-audience/v1/event-dates/5/participants' ](
				PARTICIPANTS
			);
			pending[ '/fair-events/v1/event-dates/5/tickets' ]( {
				options: OPTIONS,
			} );
		} );

		expect( option( 'Ticket type' ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
	} );
} );
