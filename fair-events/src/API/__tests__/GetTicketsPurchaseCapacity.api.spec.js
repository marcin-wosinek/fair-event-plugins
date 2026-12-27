/**
 * Playwright API tests for the per-purchase ticket limit and the capacity
 * recheck at checkout (#2725).
 *
 * A new purchase holds at most 10 tickets: 10 units of an ordinary ticket or
 * 10 distinct dates of a ticket bought per date. A larger one is refused
 * with a 400 before anything is saved, while a retry of a checkout recorded
 * before the limit still replays. Within the limit, checkout keeps counting
 * the event date's and the ticket type's places under its lock, and the
 * viewer-context response reports the same places to the form. An activity
 * chosen by several tickets takes one place for each of them, free or not, and
 * a purchase of several dates takes a place on every one or on none (#2913).
 *
 * Every purchase goes through the public fair-events/v1/get-tickets route;
 * holds, counts and checkout records are read through the test-only
 * fair-e2e/v1 routes.
 */

import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
	trackInto,
} from '../../../../e2e/support/ticketed-event';
import {
	checkoutState,
	removeCheckoutFixtures,
	takenPlaces,
} from './helpers/checkout-records';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';
const VIEWER_CONTEXT = '/wp-json/fair-events/v1/get-tickets/viewer-context';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const uniqueEmail = ( label ) =>
	`purchase-capacity-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

// Awaited rather than blocking, so pooled sockets are not left to go stale
// while WP-CLI runs.
async function wpCli( ...args ) {
	const { stdout } = await promisify( execFile )(
		'npx',
		[ 'wp-env', 'run', 'tests-cli', 'wp', ...args ],
		{ cwd: new URL( '../../../../', import.meta.url ), encoding: 'utf8' }
	);
	return stdout;
}

test.describe( 'GetTicketsController — purchase limit and capacity recheck', () => {
	let api;
	const createdPostIds = [];
	const createdEventDateIds = [];
	const visitors = [];

	/**
	 * Create a post-linked event (optionally a series) with ticket types.
	 *
	 * @param {Object}   options
	 * @param {?number}  [options.capacity]    Places per date, null for no limit.
	 * @param {Object[]} [options.ticketTypes] { name, capacity, price, scope, minimum_instances }.
	 * @param {Object[]} [options.activities]  { name, price, capacity }.
	 * @param {string}   [options.rrule]       Recurrence rule for a series.
	 * @return {Promise<Object>} eventDateId, occurrenceIds, typeIds, optionIds.
	 */
	async function createEvent( {
		capacity = null,
		ticketTypes = [ { name: 'General' } ],
		activities,
		rrule,
	} = {} ) {
		return createTicketedEvent( requestSender( api, adminHeaders ), {
			title: `Purchase capacity ${ Date.now() } ${ Math.random() }`,
			date: {
				start_date: '2036-04-05',
				rrule: rrule || undefined,
			},
			tickets: {
				capacity,
				types: ticketTypes.map( ( type ) => ( {
					name: type.name,
					capacity: type.capacity ?? null,
					recurrence_scope: type.scope || 'single_instance',
					minimum_instances: type.minimum_instances ?? 1,
					price: type.price || 0,
				} ) ),
				activities,
			},
			track: trackInto( createdPostIds, createdEventDateIds ),
		} );
	}

	// Each purchase is a separate visitor, so no session links buyers.
	async function buy( data ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		visitors.push( visitor );
		const res = await visitor.post( GET_TICKETS, {
			data: { name: 'Capacity Buyer', _honeypot: '', ...data },
		} );
		const text = await res.text();
		let body;
		try {
			body = JSON.parse( text );
		} catch {
			body = { raw: text.slice( 0, 300 ) };
		}
		return { status: res.status(), body };
	}

	async function viewerContext( eventDateId ) {
		const res = await api.get( VIEWER_CONTEXT, {
			params: { event_date_id: eventDateId },
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	const state = ( eventDateIds ) =>
		checkoutState( api, adminHeaders, eventDateIds );
	const taken = ( target ) => takenPlaces( api, adminHeaders, target );

	// Stored signup amounts and transaction line items of one event date.
	async function storedAmounts( eventDateId ) {
		const res = await api.get( '/wp-json/fair-e2e/v1/line-item-totals', {
			headers: adminHeaders,
			params: { 'event_date_ids[]': eventDateId },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		await removeCheckoutFixtures(
			api,
			adminHeaders,
			createdEventDateIds,
			createdPostIds
		);
		for ( const visitor of visitors ) {
			await visitor.dispose();
		}
		await api.dispose();
	} );

	test( 'an unlimited event sells 10 tickets in one purchase and refuses 11', async () => {
		const { eventDateId, typeIds } = await createEvent();

		const ten = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: uniqueEmail( 'ten' ),
			quantity: 10,
		} );
		expect( ten.status, JSON.stringify( ten.body ) ).toBe( 200 );

		const elevenEmail = uniqueEmail( 'eleven' );
		const eleven = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: elevenEmail,
			quantity: 11,
			idempotency_key: randomUUID(),
		} );
		expect( eleven.status ).toBe( 400 );
		expect( eleven.body.code ).toBe( 'too_many_tickets' );
		expect( eleven.body.message ).toBe(
			'You can buy at most 10 tickets in one purchase.'
		);
		expect( eleven.body.data.max_tickets ).toBe( 10 );

		// Nothing was saved or reserved for the refused purchase.
		const { signups, keys } = await state( eventDateId );
		expect( signups ).toHaveLength( 1 );
		expect( signups[ 0 ].quantity ).toBe( 10 );
		expect( keys ).toHaveLength( 0 );
		expect( await taken( { eventDateId } ) ).toBe( 10 );

		const context = await viewerContext( eventDateId );
		expect( context.purchase_availability ).toMatchObject( {
			max_tickets: 10,
			event_date: null,
			ticket_types: { [ typeIds[ 0 ] ]: null },
			sold_out: [],
			all_sold_out: false,
		} );
	} );

	test( 'an event with six places and a ticket type with three sells at most three of that type', async () => {
		const { eventDateId, typeIds } = await createEvent( {
			capacity: 6,
			ticketTypes: [ { name: 'Regular', capacity: 3 }, { name: 'Late' } ],
		} );
		const [ regular, late ] = typeIds;

		let context = await viewerContext( eventDateId );
		expect( context.purchase_availability ).toMatchObject( {
			event_date: 6,
			ticket_types: { [ regular ]: 3, [ late ]: null },
			sold_out: [],
		} );

		const four = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: regular,
			email: uniqueEmail( 'four' ),
			quantity: 4,
		} );
		expect( four.status ).toBe( 409 );
		expect( four.body.code ).toBe( 'ticket_type_sold_out' );
		expect( four.body.data ).toMatchObject( {
			remaining: 3,
			ticket_type_id: regular,
		} );
		expect( await taken( { typeId: regular } ) ).toBe( 0 );

		const three = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: regular,
			email: uniqueEmail( 'three' ),
			quantity: 3,
		} );
		expect( three.status, JSON.stringify( three.body ) ).toBe( 200 );

		context = await viewerContext( eventDateId );
		expect( context.purchase_availability ).toMatchObject( {
			event_date: 3,
			ticket_types: { [ regular ]: 0, [ late ]: null },
			sold_out: [ regular ],
			all_sold_out: false,
		} );

		// The event's own places limit the type without a limit.
		const lateFour = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: late,
			email: uniqueEmail( 'late-four' ),
			quantity: 4,
		} );
		expect( lateFour.status ).toBe( 409 );
		expect( lateFour.body.code ).toBe( 'event_full' );
		expect( lateFour.body.data ).toMatchObject( {
			remaining: 3,
			event_date_id: eventDateId,
		} );
	} );

	test( 'a whole-series pass is limited by its tightest covered date', async () => {
		const { eventDateId, occurrenceIds, typeIds } = await createEvent( {
			capacity: 4,
			rrule: 'FREQ=WEEKLY;COUNT=3',
			ticketTypes: [
				{ name: 'Drop-in' },
				{ name: 'Season pass', scope: 'whole_series' },
			],
		} );
		const [ dropIn, pass ] = typeIds;
		const second = occurrenceIds[ 1 ];

		const filled = await buy( {
			event_date_id: second,
			ticket_type_id: dropIn,
			email: uniqueEmail( 'drop-in' ),
			quantity: 3,
		} );
		expect( filled.status, JSON.stringify( filled.body ) ).toBe( 200 );

		const context = await viewerContext( eventDateId );
		expect(
			context.series_coverage.dates.map( ( date ) => date.remaining )
		).toEqual( [ 4, 1, 4 ] );

		const two = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: pass,
			email: uniqueEmail( 'pass-two' ),
			quantity: 2,
		} );
		expect( two.status ).toBe( 409 );
		expect( two.body.code ).toBe( 'event_full' );
		expect( two.body.data ).toMatchObject( {
			remaining: 1,
			event_date_id: second,
		} );

		const one = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: pass,
			email: uniqueEmail( 'pass-one' ),
			quantity: 1,
		} );
		expect( one.status, JSON.stringify( one.body ) ).toBe( 200 );

		const after = await viewerContext( eventDateId );
		expect( after.purchase_availability.sold_out ).toEqual( [ pass ] );
	} );

	test( 'a purchase per date holds at most 10 dates', async () => {
		const { eventDateId, occurrenceIds, typeIds } = await createEvent( {
			rrule: 'FREQ=WEEKLY;COUNT=11',
			ticketTypes: [
				{ name: 'Class pack', scope: 'multiple_instances' },
			],
		} );
		expect( occurrenceIds ).toHaveLength( 11 );

		const elevenEmail = uniqueEmail( 'eleven-dates' );
		const eleven = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: elevenEmail,
			event_date_ids: occurrenceIds,
		} );
		expect( eleven.status ).toBe( 400 );
		expect( eleven.body.code ).toBe( 'too_many_dates' );
		expect( ( await state( occurrenceIds ) ).signups ).toHaveLength( 0 );

		const ten = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: uniqueEmail( 'ten-dates' ),
			event_date_ids: occurrenceIds.slice( 0, 10 ),
		} );
		expect( ten.status, JSON.stringify( ten.body ) ).toBe( 200 );
		expect( ( await state( occurrenceIds ) ).signups ).toHaveLength( 10 );
	} );

	test( 'a retry of a checkout recorded before the limit still replays', async () => {
		const { eventDateId, typeIds } = await createEvent();
		const purchase = {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: uniqueEmail( 'legacy' ),
			quantity: 10,
			idempotency_key: randomUUID(),
		};
		const first = await buy( purchase );
		expect( first.status, JSON.stringify( first.body ) ).toBe( 200 );

		// Record that checkout as one for 11 tickets, as a purchase made
		// before the limit existed would have been fingerprinted.
		const legacy = { ...purchase, name: 'Capacity Buyer', quantity: 11 };
		const stdout = await wpCli(
			'eval',
			`$p = json_decode( base64_decode( '${ Buffer.from(
				JSON.stringify( legacy )
			).toString( 'base64' ) }' ), true );
			$r = new WP_REST_Request( 'POST', '/fair-events/v1/get-tickets' );
			foreach ( $p as $k => $v ) { $r->set_param( $k, $v ); }
			$m = new ReflectionMethod( \\FairEvents\\API\\GetTicketsController::class, 'checkout_fingerprint' );
			$m->setAccessible( true );
			$fingerprint = $m->invoke( new \\FairEvents\\API\\GetTicketsController(), $r );
			$key = \\FairEvents\\Models\\CheckoutKey::find( $p['idempotency_key'] );
			global $wpdb;
			$wpdb->update( \\FairEvents\\Models\\CheckoutKey::table(), array( 'fingerprint' => $fingerprint ), array( 'id' => $key->id ) );
			echo 'LEGACY_KEY:' . $key->id;`
		);
		expect( stdout ).toContain( 'LEGACY_KEY:' );

		const retry = await buy( legacy );
		expect( retry.status, JSON.stringify( retry.body ) ).toBe( 200 );
		expect( retry.body ).toEqual( first.body );
		expect( ( await state( eventDateId ) ).signups ).toHaveLength( 1 );

		// A new purchase of 11 is still refused.
		const fresh = await buy( { ...legacy, idempotency_key: randomUUID() } );
		expect( fresh.status ).toBe( 400 );
		expect( fresh.body.code ).toBe( 'too_many_tickets' );
	} );

	test( 'checkout rechecks places a payment hold already takes', async () => {
		const { eventDateId, typeIds } = await createEvent( {
			capacity: 3,
			ticketTypes: [ { name: 'Paid', price: 10 } ],
		} );

		const held = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: uniqueEmail( 'hold' ),
			quantity: 2,
		} );
		expect( held.status, JSON.stringify( held.body ) ).toBe( 200 );
		expect( await taken( { eventDateId } ) ).toBe( 2 );

		// The form loaded earlier still showed three places.
		const lateEmail = uniqueEmail( 'late' );
		const late = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: lateEmail,
			quantity: 2,
		} );
		expect( late.status ).toBe( 409 );
		expect( late.body.code ).toBe( 'event_full' );
		expect( late.body.message ).toBe( 'Only 1 place is left.' );
		expect( late.body.data ).toMatchObject( {
			remaining: 1,
			event_date_id: eventDateId,
		} );

		const { signups } = await state( eventDateId );
		expect(
			signups.filter( ( signup ) => signup.email === lateEmail )
		).toHaveLength( 0 );
		expect( await taken( { eventDateId } ) ).toBe( 2 );

		const context = await viewerContext( eventDateId );
		expect( context.purchase_availability.event_date ).toBe( 1 );
	} );

	test( 'activities shared by two tickets are charged and take a place for each', async () => {
		const { eventDateId, typeIds, optionIds } = await createEvent( {
			capacity: 5,
			ticketTypes: [ { name: 'Standard', price: 10 } ],
			activities: [
				{ name: 'Workshop', price: 5, capacity: 4 },
				{ name: 'Dinner', price: 3, capacity: 4 },
				{ name: 'Tour', price: 0, capacity: 4 },
			],
		} );
		const { Workshop, Dinner, Tour } = optionIds;

		const bought = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: typeIds[ 0 ],
			email: uniqueEmail( 'shared-activity' ),
			quantity: 2,
			ticket_activities: [
				[ Workshop, Tour ],
				[ Tour, Dinner, Workshop ],
			],
		} );
		expect( bought.status, JSON.stringify( bought.body ) ).toBe( 200 );
		expect( Number( bought.body.amount ) ).toBe( 33 );

		const { signups, transactions } = await storedAmounts( eventDateId );
		expect( signups ).toHaveLength( 1 );
		expect( signups[ 0 ] ).toMatchObject( {
			quantity: 2,
			amount: '33.00',
		} );
		expect( transactions ).toHaveLength( 1 );
		expect( transactions[ 0 ].amount ).toBe( '33.00' );
		// The ticket, then each activity in the order it was first chosen.
		// The free one gets no line, but takes its places below.
		expect(
			transactions[ 0 ].line_items
				.slice( 1 )
				.map( ( line ) => [
					line.name,
					line.quantity,
					line.total_amount,
				] )
		).toEqual( [
			[ 'Workshop', 2, '10.00' ],
			[ 'Dinner', 1, '3.00' ],
		] );
		expect( transactions[ 0 ].line_items[ 0 ] ).toMatchObject( {
			quantity: 2,
			total_amount: '20.00',
		} );

		expect( await taken( { eventDateId } ) ).toBe( 2 );
		expect( await taken( { eventDateId, optionId: Workshop } ) ).toBe( 2 );
		expect( await taken( { eventDateId, optionId: Dinner } ) ).toBe( 1 );
		expect( await taken( { eventDateId, optionId: Tour } ) ).toBe( 2 );
	} );

	test( 'two tickets need two places of the activity they share', async () => {
		const { eventDateId, typeIds, optionIds } = await createEvent( {
			ticketTypes: [ { name: 'Standard' } ],
			activities: [
				{ name: 'One place', capacity: 1 },
				{ name: 'Two places', capacity: 2 },
			],
		} );
		const one = optionIds[ 'One place' ];
		const two = optionIds[ 'Two places' ];
		const buyForBoth = ( optionId, label ) =>
			buy( {
				event_date_id: eventDateId,
				ticket_type_id: typeIds[ 0 ],
				email: uniqueEmail( label ),
				quantity: 2,
				ticket_activities: [ [ optionId ], [ optionId ] ],
			} );

		const refused = await buyForBoth( one, 'activity-short' );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'ticket_option_full' );
		expect( ( await state( eventDateId ) ).signups ).toHaveLength( 0 );
		expect( await taken( { eventDateId } ) ).toBe( 0 );
		expect( await taken( { eventDateId, optionId: one } ) ).toBe( 0 );

		const exact = await buyForBoth( two, 'activity-exact' );
		expect( exact.status, JSON.stringify( exact.body ) ).toBe( 200 );
		expect( await taken( { eventDateId } ) ).toBe( 2 );
		expect( await taken( { eventDateId, optionId: two } ) ).toBe( 2 );
	} );

	test( 'one full date refuses every chosen date, and a replay takes no more places', async () => {
		const { eventDateId, occurrenceIds, typeIds } = await createEvent( {
			capacity: 1,
			rrule: 'FREQ=WEEKLY;COUNT=3',
			ticketTypes: [
				{ name: 'Drop-in' },
				{ name: 'Class pack', scope: 'multiple_instances' },
			],
		} );
		const [ dropIn, pack ] = typeIds;
		const [ first, second, third ] = occurrenceIds;
		const takenPerDate = async () => [
			await taken( { eventDateId: first } ),
			await taken( { eventDateId: second } ),
			await taken( { eventDateId: third } ),
		];

		const filled = await buy( {
			event_date_id: second,
			ticket_type_id: dropIn,
			email: uniqueEmail( 'fill-date' ),
		} );
		expect( filled.status, JSON.stringify( filled.body ) ).toBe( 200 );

		const refused = await buy( {
			event_date_id: eventDateId,
			ticket_type_id: pack,
			email: uniqueEmail( 'pack-full' ),
			event_date_ids: occurrenceIds,
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'event_full' );
		expect( refused.body.data ).toMatchObject( {
			remaining: 0,
			event_date_id: second,
		} );
		expect( await takenPerDate() ).toEqual( [ 0, 1, 0 ] );
		expect( await taken( { typeId: pack } ) ).toBe( 0 );

		const purchase = {
			event_date_id: eventDateId,
			ticket_type_id: pack,
			email: uniqueEmail( 'pack-replay' ),
			event_date_ids: [ first, third ],
			idempotency_key: randomUUID(),
		};
		const bought = await buy( purchase );
		expect( bought.status, JSON.stringify( bought.body ) ).toBe( 200 );
		const replay = await buy( purchase );
		expect( replay.status, JSON.stringify( replay.body ) ).toBe( 200 );
		expect( replay.body ).toEqual( bought.body );
		expect( await takenPerDate() ).toEqual( [ 1, 1, 1 ] );
		expect( await taken( { typeId: pack } ) ).toBe( 2 );
	} );
} );
