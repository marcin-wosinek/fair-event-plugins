/**
 * The Fair Events 3.65.0 upgrade moves existing schedules to the
 * program-first model (#2703).
 *
 * Seeds a schedule as a pre-upgrade site stored it — a standalone item, a
 * workshop with its own title, untitled workshops in both legacy booking
 * states, retired descriptions and rooms, photo lists sharing an attachment
 * with different focal regions, and a programme assignment — interrupts the
 * upgrade after a committed batch, and checks that the retry finishes it
 * without duplicating, retitling or losing anything. A second case leaves a
 * workshop whose title cannot be resolved and checks that the upgrade waits
 * for its repair.
 *
 * Run: `npm run test:e2e:local -- e2e/program-migration.spec.js`.
 */

import { test, expect } from './support/fixtures.js';
import { request as playwrightRequest } from '@playwright/test';
import { runScript, ADMIN_BASIC_AUTH_HEADERS } from './support/wp-cli.js';
import {
	createTicketedEvent,
	requestSender,
	ticketsPayload,
	trackInto,
} from './support/ticketed-event.js';
import { timingFields } from './support/event-timing.js';

const uniqueEmail = ( label ) =>
	`program-migration-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

test.describe.serial( 'Program-first schedule upgrade', () => {
	let api;
	let baseURL;
	let send;
	const postIds = [];
	const attachments = [];

	test.beforeAll( async ( {}, testInfo ) => {
		baseURL = testInfo.project.use.baseURL;
		api = await playwrightRequest.newContext( { baseURL } );
		send = requestSender( api, ADMIN_BASIC_AUTH_HEADERS );
	} );

	test.afterAll( async () => {
		if ( attachments.length ) {
			runScript(
				'program-migration.php',
				'E2E',
				`cleanup ${ attachments.join( ',' ) }`
			);
		}
		for ( const id of postIds ) {
			await api.delete( `/wp-json/wp/v2/fair_event/${ id }?force=true`, {
				headers: ADMIN_BASIC_AUTH_HEADERS,
			} );
		}
		await api.dispose();
	} );

	const ticketConfig = ( { typeId, activities } ) => ( {
		types: [
			{
				...( typeId ? { id: typeId } : {} ),
				name: 'Regular',
				maximum_activities: null,
				activities_enabled: true,
			},
		],
		prices: [ { ticket_type_index: 0, sale_period_index: 0, price: 0 } ],
		activities,
		activityDefaults: {},
		settings: { schedule_enabled: true },
	} );

	async function createEvent() {
		const { eventDateId, typeIds, optionIds } = await createTicketedEvent(
			send,
			{
				title: `Program migration ${ Date.now() }`,
				date: timingFields(
					'2035-12-01 09:00:00',
					'2035-12-01 20:00:00'
				),
				tickets: ticketConfig( {
					activities: [ 'Acro', 'Juggling', 'Spare' ].map(
						( name ) => ( { name, price: 0, capacity: 10 } )
					),
				} ),
				track: trackInto( postIds ),
			}
		);
		return { eventDateId, typeId: typeIds[ 0 ], optionId: optionIds };
	}

	async function buy( data ) {
		const visitor = await playwrightRequest.newContext( { baseURL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: { name: 'Program Buyer', _honeypot: '', ...data },
		} );
		const body = await res.json();
		await visitor.dispose();
		return { status: res.status(), body };
	}

	test( 'an interrupted upgrade resumes and keeps titles, order, photos and bookings', async () => {
		const { eventDateId, typeId, optionId } = await createEvent();

		// A recorded booking before the upgrade.
		const holder = uniqueEmail( 'holder' );
		const booked = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: holder,
			ticket_option_ids: [ optionId.Acro ],
		} );
		expect( booked.status, JSON.stringify( booked.body ) ).toBe( 200 );

		const seed = runScript(
			'program-migration.php',
			'E2E',
			`seed ${ eventDateId }`
		);
		attachments.push( ...seed.attachments );
		const { items } = seed;

		// Interrupted after the batch holding Juggling: it has its title, Spare
		// not yet; nothing is dropped and the version waits.
		expect( seed.interrupted ).toBe( true );
		expect( seed.partial.version ).toBe( '3.64.0' );
		expect( seed.partial.columns ).toEqual( {
			bookable: true,
			description: true,
			location: true,
		} );
		expect(
			Object.fromEntries(
				seed.partial.items.map( ( item ) => [ item.id, item.title ] )
			)
		).toEqual( {
			[ items.welcome ]: 'Welcome',
			[ items.acro ]: 'Partner acro',
			[ items.juggling ]: 'Juggling',
			[ items.spare ]: '',
		} );
		// Programme assignments wait for the core upgrade.
		expect(
			seed.partial.assignments.map( ( a ) => a.schedule_item_id )
		).toContain( String( items.acro ) );
		// Spare is still closed while its legacy flag is the only record.
		const pending = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'pending' ),
			ticket_option_ids: [ optionId.Spare ],
		} );
		expect( pending.status ).toBe( 409 );

		// The next page load retries and finishes.
		const state = runScript(
			'program-migration.php',
			'E2E',
			`state ${ eventDateId }`
		);
		expect( state.version ).toBe( state.target );
		expect( state.unresolved ).toBeNull();
		expect( state.columns ).toEqual( {
			bookable: false,
			description: false,
			location: false,
		} );
		expect( state.items ).toEqual( [
			{
				id: String( items.welcome ),
				ticket_option_id: null,
				title: 'Welcome',
				start_datetime: '2035-12-01 10:00:00',
				end_datetime: '2035-12-01 10:30:00',
				sort_order: '0',
			},
			{
				id: String( items.acro ),
				ticket_option_id: String( optionId.Acro ),
				title: 'Partner acro',
				start_datetime: '2035-12-01 10:30:00',
				end_datetime: '2035-12-01 12:00:00',
				sort_order: '1',
			},
			{
				id: String( items.juggling ),
				ticket_option_id: String( optionId.Juggling ),
				title: 'Juggling',
				start_datetime: '2035-12-01 10:30:00',
				end_datetime: '2035-12-01 12:00:00',
				sort_order: '2',
			},
			{
				id: String( items.spare ),
				ticket_option_id: String( optionId.Spare ),
				title: 'Spare',
				start_datetime: '2035-12-01 13:00:00',
				end_datetime: '2035-12-01 14:00:00',
				sort_order: '3',
			},
		] );
		expect( state.closed ).toEqual( [ optionId.Spare ] );

		const [ first, shared, last ] = seed.attachments.map( String );
		expect( state.photos ).toEqual( [
			{
				schedule_item_id: String( items.acro ),
				attachment_id: first,
				position: '0',
				center_x: '0.2',
				center_y: '0.3',
				radius: '0.1',
			},
			{
				schedule_item_id: String( items.acro ),
				attachment_id: shared,
				position: '1',
				center_x: '0.5',
				center_y: '0.5',
				radius: '0.25',
			},
			{
				schedule_item_id: String( items.juggling ),
				attachment_id: shared,
				position: '0',
				center_x: '0.8',
				center_y: '0.1',
				radius: '0.2',
			},
			{
				schedule_item_id: String( items.juggling ),
				attachment_id: last,
				position: '1',
				center_x: null,
				center_y: null,
				radius: null,
			},
		] );
		// The member and their event assignment stay.
		expect( state.assignments ).toEqual( [
			{
				schedule_item_id: '0',
				member_id: String( seed.memberId ),
				role: '',
			},
		] );

		// The schedule reads the migrated titles and booking state.
		const schedule = await send(
			'GET',
			`/fair-events/v1/event-dates/${ eventDateId }/schedule`
		);
		expect(
			schedule.items.map( ( item ) => [ item.title, item.bookable ] )
		).toEqual( [
			[ 'Welcome', false ],
			[ 'Partner acro', true ],
			[ 'Juggling', true ],
			[ 'Spare', false ],
		] );

		// Renaming a migrated option leaves the program title.
		await send(
			'PUT',
			`/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			ticketsPayload(
				ticketConfig( {
					typeId,
					activities: [
						[ 'Acro', 'Acro' ],
						[ 'Juggling', 'Club juggling' ],
						[ 'Spare', 'Spare' ],
					].map( ( [ key, name ] ) => ( {
						id: optionId[ key ],
						name,
						price: 0,
						capacity: 10,
					} ) ),
				} )
			)
		);
		const renamed = await send(
			'GET',
			`/fair-events/v1/event-dates/${ eventDateId }/schedule`
		);
		expect( renamed.items[ 2 ].title ).toBe( 'Juggling' );

		// Checkout still accepts the open choice and refuses the closed one.
		const allowed = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'allowed' ),
			ticket_option_ids: [ optionId.Acro ],
		} );
		expect( allowed.status, JSON.stringify( allowed.body ) ).toBe( 200 );
		const refused = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeId,
			email: uniqueEmail( 'refused' ),
			ticket_option_ids: [ optionId.Spare ],
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'ticket_option_not_bookable' );

		// The booking recorded before the upgrade stays.
		const signups = await send(
			'GET',
			`/fair-events/v1/get-tickets?event_date=${ eventDateId }`
		);
		expect( signups.find( ( row ) => row.email === holder )?.status ).toBe(
			'confirmed'
		);

		// Running the upgrade again changes nothing.
		const again = runScript(
			'program-migration.php',
			'E2E',
			`state ${ eventDateId }`
		);
		expect( again.items ).toEqual( state.items );
		expect( again.photos ).toEqual( state.photos );
	} );

	test( 'a workshop without a resolvable title is reported, kept, and blocks cleanup until repaired', async () => {
		const { eventDateId } = await createEvent();
		const seed = runScript(
			'program-migration.php',
			'E2E',
			`seed-unresolved ${ eventDateId }`
		);
		attachments.push( ...seed.attachments );

		const blocked = runScript(
			'program-migration.php',
			'E2E',
			`state ${ eventDateId }`
		);
		expect( blocked.version ).toBe( '3.64.0' );
		expect( blocked.columns.bookable ).toBe( true );
		expect( blocked.unresolved ).toEqual( [
			expect.objectContaining( {
				event_date_id: eventDateId,
				schedule_item_id: seed.items.orphan,
				reason: 'ticket_option_missing',
			} ),
		] );
		// Every other row is migrated; the orphan is kept as it was.
		expect(
			blocked.items.map( ( item ) => [ Number( item.id ), item.title ] )
		).toEqual( [
			[ seed.items.welcome, 'Welcome' ],
			[ seed.items.acro, 'Partner acro' ],
			[ seed.items.juggling, 'Juggling' ],
			[ seed.items.spare, 'Spare' ],
			[ seed.items.orphan, '' ],
		] );

		runScript(
			'program-migration.php',
			'E2E',
			`repair ${ seed.items.orphan }`
		);
		const repaired = runScript(
			'program-migration.php',
			'E2E',
			`state ${ eventDateId }`
		);
		expect( repaired.version ).toBe( repaired.target );
		expect( repaired.unresolved ).toBeNull();
		expect( repaired.columns ).toEqual( {
			bookable: false,
			description: false,
			location: false,
		} );
		expect( repaired.items.at( -1 ).title ).toBe( 'Recovered workshop' );
	} );
} );
