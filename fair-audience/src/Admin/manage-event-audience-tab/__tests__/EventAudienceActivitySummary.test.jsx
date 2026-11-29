/**
 * @jest-environment jsdom
 *
 * The Activity and Activity summary copy actions report the same ticket
 * counts as the table's "Total — tickets" row, under the current filters:
 *   - Each eligible ticket counts on its own, so a participant with two
 *     tickets for one activity adds two, while appearing once in its roster.
 *   - Participant-level selections without a ticket never add to the count.
 *   - A configured activity without eligible tickets reports zero.
 */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import EventAudience from '../EventAudience.js';

jest.mock( '@wordpress/api-fetch' );

const YOGA = { id: 101, name: 'Full Yoga Workshop', short_name: 'Yoga' };
const DANCE = { id: 102, name: 'Full Dance Workshop', short_name: '' };
const MEDITATION = {
	id: 103,
	name: 'Evening Meditation',
	short_name: 'Meditation',
};
const POTTERY = { id: 104, name: 'Pottery Studio', short_name: 'Clay' };
const PAINTING = { id: 105, name: 'Painting Class', short_name: '' };

const TICKET_OPTIONS = [ YOGA, DANCE, MEDITATION, POTTERY, PAINTING ];

let nextTicketId = 1;
const ticket = ( reference, options ) => ( {
	id: nextTicketId++,
	reference,
	signup_id: 40,
	ticket_type_id: 3,
	ticket_type_name: 'Regular',
	status: 'confirmed',
	attended_at: null,
	activity_ids: options.map( ( o ) => o.id ),
	activity_names: options.map( ( o ) => o.name ),
	confirmed_activity_ids: options.map( ( o ) => o.id ),
} );

const participant = ( id, name, tickets, scopeOptions = [] ) => {
	const ids = new Set( scopeOptions.map( ( o ) => o.id ) );
	tickets.forEach( ( t ) => t.activity_ids.forEach( ( a ) => ids.add( a ) ) );
	const optionIds = Array.from( ids );
	return {
		id,
		participant_id: id + 10,
		event_date_id: 5,
		participant_name: name,
		participant_email: `${ name.split( ' ' )[ 0 ].toLowerCase() }@x.test`,
		label: 'signed_up',
		ticket_type_id: 3,
		ticket_type_name: 'Regular',
		attended_at: null,
		created_at: '2026-01-01 10:00:00',
		payment_expires_at: null,
		ticket_option_ids: optionIds,
		ticket_option_names: TICKET_OPTIONS.filter( ( o ) =>
			optionIds.includes( o.id )
		).map( ( o ) => o.name ),
		confirmed_ticket_option_ids: optionIds,
		participant_ticket_option_ids: scopeOptions.map( ( o ) => o.id ),
		participant_ticket_option_names: scopeOptions.map( ( o ) => o.name ),
		tickets,
	};
};

// Ticket totals: Yoga 2, Dance 1, Meditation 8, Pottery 3, Painting 0.
// Jane holds two Yoga tickets; Sam's Dance selection has no ticket.
const PARTICIPANTS = [
	participant( 1, 'Jane Doe', [
		ticket( 'AAAA1111', [ YOGA, MEDITATION ] ),
		ticket( 'BBBB2222', [ YOGA, MEDITATION, POTTERY ] ),
	] ),
	participant( 2, 'Kim Kay', [
		ticket( 'CCCC3333', [ DANCE, MEDITATION ] ),
		ticket( 'DDDD4444', [ MEDITATION, POTTERY ] ),
		ticket( 'EEEE5555', [ MEDITATION ] ),
	] ),
	participant( 3, 'Lee Lu', [
		ticket( 'FFFF6666', [ MEDITATION, POTTERY ] ),
		ticket( 'GGGG7777', [ MEDITATION ] ),
		ticket( 'HHHH8888', [ MEDITATION ] ),
	] ),
	participant( 4, 'Sam Walkin', [], [ DANCE ] ),
];

beforeEach( () => {
	Object.defineProperty( navigator, 'clipboard', {
		configurable: true,
		value: { writeText: jest.fn().mockResolvedValue() },
	} );

	apiFetch.mockImplementation( ( { path } ) => {
		if ( path.endsWith( '/participants' ) ) {
			return Promise.resolve( PARTICIPANTS );
		}
		if ( path.includes( '/tickets' ) ) {
			return Promise.resolve( {
				options: TICKET_OPTIONS,
				ticket_types: [],
			} );
		}
		return Promise.resolve( [] );
	} );
} );

afterEach( () => {
	jest.clearAllMocks();
} );

function renderAudience() {
	render(
		<EventAudience
			eventId={ 1 }
			eventDateId={ 5 }
			audienceUrl="admin.php?page=fair-audience&event_date_id="
			eventTitle="Workshop day"
		/>
	);
}

function ticketTotals() {
	const row = screen.getByText( 'Total — tickets' ).closest( 'tr' );
	return Array.from( row.querySelectorAll( 'th' ) )
		.slice( 1, 1 + TICKET_OPTIONS.length )
		.map( ( th ) => th.textContent );
}

async function copied( buttonName ) {
	navigator.clipboard.writeText.mockClear();
	fireEvent.click( screen.getByRole( 'button', { name: buttonName } ) );
	await waitFor( () =>
		expect( navigator.clipboard.writeText ).toHaveBeenCalled()
	);
	return navigator.clipboard.writeText.mock.calls[ 0 ][ 0 ];
}

it( 'copies the ticket totals the table shows', async () => {
	renderAudience();
	await screen.findByText( 'Sam Walkin' );

	expect( ticketTotals() ).toEqual( [ '2', '1', '8', '3', '0' ] );

	expect( await copied( 'Activity summary' ) ).toBe(
		[
			'- Yoga: 2',
			'- Full Dance Workshop: 1',
			'- Meditation: 8',
			'- Clay: 3',
			'- Painting Class: 0',
		].join( '\n' )
	);

	expect( await copied( 'Activity' ) ).toBe(
		[
			'*Full Yoga Workshop* (2 tickets)\n- Jane Doe',
			'*Full Dance Workshop* (1 ticket)\n- Kim Kay\n- Sam Walkin',
			'*Evening Meditation* (8 tickets)\n- Jane Doe\n- Kim Kay\n- Lee Lu',
			'*Pottery Studio* (3 tickets)\n- Jane Doe\n- Kim Kay\n- Lee Lu',
			'*Painting Class* (0 tickets)\n- (none)',
		].join( '\n\n' )
	);
} );

it( 'follows the footer when a search leaves one of two tickets', async () => {
	renderAudience();
	await screen.findByText( 'Sam Walkin' );

	fireEvent.change( screen.getByLabelText( 'Search' ), {
		target: { value: 'bbbb2222' },
	} );

	expect( ticketTotals() ).toEqual( [ '1', '0', '1', '1', '0' ] );

	expect( await copied( 'Activity summary' ) ).toBe(
		[
			'- Yoga: 1',
			'- Full Dance Workshop: 0',
			'- Meditation: 1',
			'- Clay: 1',
			'- Painting Class: 0',
		].join( '\n' )
	);

	expect( await copied( 'Activity' ) ).toBe(
		[
			'*Full Yoga Workshop* (1 ticket)\n- Jane Doe',
			'*Full Dance Workshop* (0 tickets)\n- (none)',
			'*Evening Meditation* (1 ticket)\n- Jane Doe',
			'*Pottery Studio* (1 ticket)\n- Jane Doe',
			'*Painting Class* (0 tickets)\n- (none)',
		].join( '\n\n' )
	);
} );
