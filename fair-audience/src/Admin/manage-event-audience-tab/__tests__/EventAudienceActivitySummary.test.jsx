/**
 * @jest-environment jsdom
 *
 * The Activity and Activity summary copy actions report the same ticket
 * counts as the table's "Total — tickets" row, under the current filters:
 *   - Each eligible ticket counts on its own, so a participant with two
 *     tickets for one activity adds two, while appearing once in its roster.
 *   - Participant-level selections without a ticket never add to the count.
 *   - A configured activity without eligible tickets reports zero.
 *   - In the Activity list, a participant holding several eligible tickets
 *     for an activity shows their own count beside their name.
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
const DEFAULT_PARTICIPANTS = [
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

let participants = DEFAULT_PARTICIPANTS;

beforeEach( () => {
	Object.defineProperty( navigator, 'clipboard', {
		configurable: true,
		value: { writeText: jest.fn().mockResolvedValue() },
	} );

	apiFetch.mockImplementation( ( { path } ) => {
		if ( path.endsWith( '/participants' ) ) {
			return Promise.resolve( participants );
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
	participants = DEFAULT_PARTICIPANTS;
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

// Activity summary labels: the short name when set, the full name otherwise.
const SUMMARY_LABELS = [
	'Yoga',
	'Full Dance Workshop',
	'Meditation',
	'Clay',
	'Painting Class',
];

/**
 * Assert the footer and both copies for the current view.
 *
 * @param {number[]}   totals  Ticket total of each activity, in order.
 * @param {string[][]} rosters Expected roster lines of each activity.
 */
async function expectCopies( totals, rosters ) {
	expect( ticketTotals() ).toEqual( totals.map( String ) );

	expect( await copied( 'Activity summary' ) ).toBe(
		SUMMARY_LABELS.map(
			( label, i ) => `- ${ label }: ${ totals[ i ] }`
		).join( '\n' )
	);

	expect( await copied( 'Activity' ) ).toBe(
		TICKET_OPTIONS.map( ( opt, i ) => {
			const unit = totals[ i ] === 1 ? 'ticket' : 'tickets';
			const lines = rosters[ i ].length > 0 ? rosters[ i ] : [ '(none)' ];
			return [
				`*${ opt.name }* (${ totals[ i ] } ${ unit })`,
				...lines.map( ( line ) => `- ${ line }` ),
			].join( '\n' );
		} ).join( '\n\n' )
	);
}

function search( value ) {
	fireEvent.change( screen.getByLabelText( 'Search' ), {
		target: { value },
	} );
}

it( 'copies the ticket totals the table shows', async () => {
	renderAudience();
	await screen.findByText( 'Sam Walkin' );

	await expectCopies(
		[ 2, 1, 8, 3, 0 ],
		[
			[ 'Jane Doe (2 tickets)' ],
			[ 'Kim Kay', 'Sam Walkin' ],
			[
				'Jane Doe (2 tickets)',
				'Kim Kay (3 tickets)',
				'Lee Lu (3 tickets)',
			],
			[ 'Jane Doe', 'Kim Kay', 'Lee Lu' ],
			[],
		]
	);
} );

it( 'follows the footer when a search leaves one of two tickets', async () => {
	renderAudience();
	await screen.findByText( 'Sam Walkin' );

	search( 'bbbb2222' );

	await expectCopies(
		[ 1, 0, 1, 1, 0 ],
		[ [ 'Jane Doe' ], [], [ 'Jane Doe' ], [ 'Jane Doe' ], [] ]
	);
} );

describe( 'participant ticket counts in the Activity list', () => {
	beforeEach( () => {
		// Yoga: First holds one ticket, Second two. Second's participant-level
		// Yoga selection and tickets for other activities add nothing.
		participants = [
			participant(
				11,
				'Second Participant',
				[
					ticket( 'SSSS0001', [ YOGA, MEDITATION ] ),
					ticket( 'SSSS0002', [ YOGA ] ),
					ticket( 'SSSS0003', [ POTTERY ] ),
				],
				[ YOGA ]
			),
			participant( 12, 'First Participant', [
				ticket( 'FFFF0001', [ YOGA ] ),
				ticket( 'FFFF0002', [ MEDITATION ] ),
			] ),
		];
	} );

	it( 'shows a count beside participants holding several tickets', async () => {
		renderAudience();
		await screen.findByText( 'Second Participant' );

		await expectCopies(
			[ 3, 0, 2, 1, 0 ],
			[
				[ 'First Participant', 'Second Participant (2 tickets)' ],
				[],
				[ 'First Participant', 'Second Participant' ],
				[ 'Second Participant' ],
				[],
			]
		);
	} );

	it( 'drops the count when a filter leaves one eligible ticket', async () => {
		renderAudience();
		await screen.findByText( 'Second Participant' );

		search( 'ssss0002' );

		// The roster keeps the participant's other activities; only the
		// counts follow the filtered tickets.
		await expectCopies(
			[ 1, 0, 0, 0, 0 ],
			[
				[ 'Second Participant' ],
				[],
				[ 'Second Participant' ],
				[ 'Second Participant' ],
				[],
			]
		);
	} );
} );
