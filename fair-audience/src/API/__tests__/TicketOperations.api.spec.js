/**
 * Playwright API tests for creating, moving, cancelling and deleting one
 * ticket (#1699, #2955):
 *
 *   POST   fair-audience/v1/event-dates/{event_date_id}/participants
 *   POST   fair-audience/v1/event-dates/{event_date_id}/participants/batch
 *   PUT    fair-audience/v1/event-dates/{event_date_id}/participants/{participant_id}
 *   POST   fair-audience/v1/event-dates/{event_date_id}/tickets/{ticket_id}/move
 *   POST   fair-audience/v1/event-dates/{event_date_id}/tickets/{ticket_id}/cancel
 *   DELETE fair-audience/v1/event-dates/{event_date_id}/tickets/{ticket_id}
 *
 * Covers permissions, a ticket on another event date, sibling isolation,
 * destination restrictions, status eligibility, moving a checked-in ticket,
 * capacity conflicts with the audited override, reconciling a participant
 * left without tickets, and that the purchase and its payment keep their
 * owner and amount. Deletion is followed through signup reconciliation and a
 * payment callback, and a moved ticket through a move of its whole signup.
 *
 * A move is saved by Fair Events together with Fair Audience's relationships
 * (#2952): every record is compared before and after a failure at each step,
 * and a repeated, concurrent or delayed request never moves a ticket twice.
 *
 * So is the ticket of someone an organizer signs up (#2955): adding them, or
 * changing their role, saves the ticket and the relationship together.
 *
 * A cancellation is saved the same way (#2953): it releases one ticket's
 * places, follows the tickets left for purchaser and holder, changes no
 * payment or refund, and announces itself once. So is a deletion (#2954): it
 * follows the tickets left, a failure at any step undoes it, and deleting a
 * ticket again succeeds without repeating anything.
 *
 * Capacity counts, signup rows and payment callbacks use the test-only
 * fair-e2e/v1/ticket-capacity routes. Faults, the records these operations
 * touch and the count of announced revocations come from
 * fair-e2e-ticket-moves.php; refunds are steered by
 * fair-e2e-ticket-refunds.php.
 */

import { randomUUID } from 'node:crypto';

import { test, expect, request } from '@playwright/test';
import {
	createTicketedEvent,
	requestSender,
	scopedTypes,
	trackInto,
} from '../../../../e2e/support/ticketed-event.js';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

const uniqueEmail = ( label ) =>
	`ticket-ops-${ label }-${ Date.now() }-${ Math.random()
		.toString( 36 )
		.slice( 2 ) }@example.test`;

test.describe( 'Move, cancel and delete one ticket (#1699)', () => {
	let api;
	const createdPostIds = [];
	const createdEventDateIds = [];

	/**
	 * Create a post-linked event (optionally a series) with its capacity,
	 * ticket types and activities.
	 *
	 * @param {Object}   options
	 * @param {?number}  [options.capacity]  Event capacity (per occurrence).
	 * @param {Object[]} options.ticketTypes { name, price, scope }.
	 * @param {Object[]} [options.options]   Activities: { name, price, capacity }.
	 * @param {string}   [options.rrule]     Recurrence rule for a series.
	 * @return {Promise<Object>} eventDateId, occurrenceIds, typeIds, optionIds.
	 */
	async function createEvent( {
		capacity = null,
		ticketTypes,
		options = [],
		rrule,
	} ) {
		const title = `Ticket operations ${ Date.now() } ${ Math.random() }`;
		const event = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title,
				date: {
					start_date: '2035-11-03',
					...( rrule ? { rrule } : {} ),
				},
				track: trackInto( createdPostIds, createdEventDateIds ),
				tickets: {
					capacity,
					types: scopedTypes( ticketTypes ),
					activities: options,
				},
			}
		);
		createdEventDateIds.push(
			...event.occurrenceIds.filter( ( id ) => id !== event.eventDateId )
		);

		return {
			eventDateId: event.eventDateId,
			occurrenceIds: event.occurrenceIds,
			typeIds: event.typeIds,
			optionIds: event.tickets.options.map( ( o ) => o.id ),
		};
	}

	// Each purchase is a separate visitor: fair-audience's session cookie
	// would otherwise make later buyers resolve to the first participant.
	async function buy( data ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			data: { name: 'Ticket Ops Buyer', _honeypot: '', ...data },
		} );
		const body = await res.json();
		await visitor.dispose();
		expect( res.status(), JSON.stringify( body ) ).toBe( 200 );
		return body;
	}

	/**
	 * The signup made with an email on an event date, from the admin list,
	 * plus the IDs of its tickets.
	 *
	 * @param {number} eventDateId Event date bought for.
	 * @param {string} email       Buyer's email.
	 * @return {Promise<Object>} Signup row with `ticketIds`.
	 */
	async function signupOf( eventDateId, email ) {
		const res = await api.get( '/wp-json/fair-events/v1/get-tickets', {
			headers: adminHeaders,
			params: { event_date: eventDateId },
		} );
		expect( res.ok() ).toBeTruthy();
		const signup = ( await res.json() ).find(
			( row ) => row.email === email
		);
		expect( signup, `signup of ${ email }` ).toBeTruthy();
		return {
			...signup,
			ticketIds: signup.tickets.map( ( ticket ) => ticket.id ),
		};
	}

	/**
	 * Buy tickets and return the purchase's signup row with its tickets.
	 *
	 * @param {number} eventDateId Event date bought for.
	 * @param {Object} data        Purchase details; `email` is generated when missing.
	 * @return {Promise<Object>} Signup row with `ticketIds`, and the checkout `result`.
	 */
	async function purchase( eventDateId, data ) {
		const email = data.email || uniqueEmail( 'buyer' );
		const result = await buy( {
			event_date_id: eventDateId,
			...data,
			email,
		} );
		return { ...( await signupOf( eventDateId, email ) ), email, result };
	}

	// The signup row and its ticket units, as stored.
	async function state( signupId ) {
		const res = await api.get(
			'/wp-json/fair-e2e/v1/ticket-capacity/signup',
			{ headers: adminHeaders, params: { signup_id: signupId } }
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return {
			signup: body.signup,
			tickets: Object.fromEntries(
				body.tickets.map( ( ticket ) => [
					Number( ticket.id ),
					ticket,
				] )
			),
		};
	}

	async function taken( eventDateId ) {
		const params = new URLSearchParams();
		params.append( 'event_date_ids[]', eventDateId );
		const res = await api.get(
			`/wp-json/fair-e2e/v1/ticket-capacity?${ params }`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).event_dates[ eventDateId ];
	}

	async function fixture( path, data ) {
		const res = await api.post(
			`/wp-json/fair-e2e/v1/ticket-capacity/${ path }`,
			{ headers: adminHeaders, data }
		);
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		return body;
	}

	const ticketUrl = ( eventDateId, ticketId, action = '' ) =>
		`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticketId }${ action }`;

	// `fault` names a failure of this one request (fair-e2e-ticket-moves.php).
	async function move( eventDateId, ticketId, data, fault = '' ) {
		const res = await api.post(
			ticketUrl( eventDateId, ticketId, '/move' ),
			{
				headers: {
					...adminHeaders,
					...( fault
						? { 'X-Fair-E2E-Ticket-Move-Fault': fault }
						: {} ),
				},
				data,
			}
		);
		return { status: res.status(), body: await res.json() };
	}

	// `revoked` counts the revocations this request announced.
	async function cancel( eventDateId, ticketId, fault = '' ) {
		const res = await api.post(
			ticketUrl( eventDateId, ticketId, '/cancel' ),
			{
				headers: {
					...adminHeaders,
					...( fault
						? { 'X-Fair-E2E-Ticket-Move-Fault': fault }
						: {} ),
				},
			}
		);
		return {
			status: res.status(),
			body: await res.json(),
			revoked: Number( res.headers()[ 'x-fair-e2e-tickets-revoked' ] ),
		};
	}

	async function remove( eventDateId, ticketId, fault = '' ) {
		const res = await api.delete( ticketUrl( eventDateId, ticketId ), {
			headers: {
				...adminHeaders,
				...( fault ? { 'X-Fair-E2E-Ticket-Move-Fault': fault } : {} ),
			},
		} );
		return { status: res.status(), body: await res.json() };
	}

	// The Audience tab's row of the participant with the given email.
	async function audienceRow( eventDateId, email ) {
		const res = await api.get(
			`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/participants`,
			{ headers: adminHeaders }
		);
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).find(
			( row ) => row.participant_email === email
		);
	}

	const ids = ( tickets ) => ( tickets || [] ).map( ( ticket ) => ticket.id );

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		// A few at a time: one by one, this many events outlast the hook.
		const inBatches = async ( ids, clean ) => {
			for ( let start = 0; start < ids.length; start += 4 ) {
				await Promise.all( ids.slice( start, start + 4 ).map( clean ) );
			}
		};
		await inBatches( createdEventDateIds, async ( dateId ) => {
			const res = await api.get( '/wp-json/fair-events/v1/get-tickets', {
				headers: adminHeaders,
				params: { event_date: dateId },
			} );
			for ( const signup of res.ok() ? await res.json() : [] ) {
				await api.delete(
					`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
					{ headers: adminHeaders }
				);
			}
		} );
		await inBatches( createdPostIds, ( postId ) =>
			api.delete( `/wp-json/wp/v2/fair_event/${ postId }?force=true`, {
				headers: adminHeaders,
			} )
		);
		await api.dispose();
	} );

	test( 'requires an administrator and a ticket on the event date', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;

		const anonymous = await request.newContext( { baseURL: BASE_URL } );
		expect(
			(
				await anonymous.post( ticketUrl( first, ticketId, '/move' ), {
					data: { target_event_date_id: second },
				} )
			).status()
		).toBe( 401 );
		expect(
			(
				await anonymous.post( ticketUrl( first, ticketId, '/cancel' ) )
			).status()
		).toBe( 401 );
		expect(
			( await anonymous.delete( ticketUrl( first, ticketId ) ) ).status()
		).toBe( 401 );
		await anonymous.dispose();

		// The ticket is on the first date, not the second.
		for ( const response of [
			await move( second, ticketId, { target_event_date_id: first } ),
			await cancel( second, ticketId ),
			await remove( second, ticketId ),
			await cancel( first, 999999999 ),
		] ) {
			expect( response.status ).toBe( 404 );
			expect( response.body.code ).toBe( 'ticket_not_found' );
		}

		const untouched = await state( signup.id );
		expect( untouched.tickets[ ticketId ] ).toMatchObject( {
			status: 'confirmed',
			event_date_id: String( first ),
			deleted_at: null,
		} );
	} );

	test( 'moves one ticket, with its check-in, and leaves its siblings and the purchase alone', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second ] = event.occurrenceIds;
		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 3,
		} );
		const [ one, two, three ] = signup.ticketIds;
		const before = await state( signup.id );

		// A checked-in ticket moves, and stays checked in.
		const checkedIn = await api.put( ticketUrl( first, two ), {
			headers: adminHeaders,
			data: { attended: true },
		} );
		expect( checkedIn.ok() ).toBeTruthy();
		const attendedAt = ( await checkedIn.json() ).attended_at;
		expect( attendedAt ).toBeTruthy();

		const moved = await move( first, two, {
			target_event_date_id: second,
		} );
		expect( moved.status, JSON.stringify( moved.body ) ).toBe( 200 );
		expect( moved.body ).toMatchObject( {
			id: two,
			event_date_id: second,
			status: 'confirmed',
			attended_at: attendedAt,
		} );

		const after = await state( signup.id );
		expect( after.tickets[ two ] ).toMatchObject( {
			event_date_id: String( second ),
			reference: before.tickets[ two ].reference,
			unit_position: before.tickets[ two ].unit_position,
			ticket_type_id: before.tickets[ two ].ticket_type_id,
			purchaser_participant_id:
				before.tickets[ two ].purchaser_participant_id,
			holder_participant_id: before.tickets[ two ].holder_participant_id,
		} );
		// Its siblings and the purchase itself are exactly as they were.
		expect( after.tickets[ one ] ).toEqual( before.tickets[ one ] );
		expect( after.tickets[ three ] ).toEqual( before.tickets[ three ] );
		expect( after.signup ).toEqual( before.signup );

		expect( await taken( first ) ).toBe( 2 );
		expect( await taken( second ) ).toBe( 1 );

		// The holder is listed, signed up, on both dates, each with the
		// tickets held there.
		const onFirst = await audienceRow( first, signup.email );
		expect( onFirst.label ).toBe( 'signed_up' );
		expect( ids( onFirst.tickets ) ).toEqual( [ one, three ] );
		const onSecond = await audienceRow( second, signup.email );
		expect( onSecond.label ).toBe( 'signed_up' );
		expect( ids( onSecond.tickets ) ).toEqual( [ two ] );
		expect( onSecond.participant_id ).toBe( onFirst.participant_id );

		// It is found on its new date only.
		expect( ( await cancel( first, two ) ).status ).toBe( 404 );
	} );

	test( 'moves only to another date of the same recurring event, and never a whole-series pass', async () => {
		const event = await createEvent( {
			ticketTypes: [
				{ name: 'Regular' },
				{ name: 'Pass', scope: 'whole_series' },
			],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const other = await createEvent( {
			ticketTypes: [ { name: 'Elsewhere' } ],
		} );

		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;

		for ( const target of [ first, other.eventDateId, 999999999 ] ) {
			const refused = await move( first, ticketId, {
				target_event_date_id: target,
			} );
			expect( refused.status ).toBe( 400 );
			expect( refused.body.code ).toBe( 'invalid_target' );
		}

		// A single date has nowhere to move a ticket to.
		const alone = await purchase( other.eventDateId, {
			ticket_type_id: other.typeIds[ 0 ],
		} );
		const nowhere = await move( other.eventDateId, alone.ticketIds[ 0 ], {
			target_event_date_id: first,
		} );
		expect( nowhere.status ).toBe( 400 );
		expect( nowhere.body.code ).toBe( 'invalid_target' );

		const pass = await purchase( event.eventDateId, {
			ticket_type_id: event.typeIds[ 1 ],
		} );
		const passDate = Number(
			( await state( pass.id ) ).tickets[ pass.ticketIds[ 0 ] ]
				.event_date_id
		);
		const passMove = await move( passDate, pass.ticketIds[ 0 ], {
			target_event_date_id: passDate === first ? second : first,
		} );
		expect( passMove.status ).toBe( 400 );
		expect( passMove.body.code ).toBe( 'ticket_not_movable' );

		expect(
			( await state( signup.id ) ).tickets[ ticketId ].event_date_id
		).toBe( String( first ) );
	} );

	test( 'a full target date or activity needs a reason, which is audited', async () => {
		const event = await createEvent( {
			capacity: 2,
			ticketTypes: [ { name: 'Regular' } ],
			options: [ { name: 'Workshop', price: 0, capacity: 1 } ],
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second, third ] = event.occurrenceIds;
		const [ typeId ] = event.typeIds;
		const [ workshopId ] = event.optionIds;

		// The second date is full: 2 of 2.
		await purchase( second, { ticket_type_id: typeId, quantity: 2 } );

		const signup = await purchase( first, {
			ticket_type_id: typeId,
			quantity: 2,
		} );
		const [ one, two ] = signup.ticketIds;

		const refused = await move( first, one, {
			target_event_date_id: second,
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'capacity_exceeded' );
		expect( refused.body.data.projection ).toMatchObject( {
			scope: 'event_date',
			id: second,
			taken: 2,
			capacity: 2,
			after: 3,
		} );
		// A refused move changes nothing.
		expect(
			( await state( signup.id ) ).tickets[ one ].event_date_id
		).toBe( String( first ) );
		expect( await taken( second ) ).toBe( 2 );

		const empty = await move( first, one, {
			target_event_date_id: second,
			override_reason: '   ',
		} );
		expect( empty.status ).toBe( 400 );
		expect( empty.body.code ).toBe( 'override_reason_required' );

		const forced = await move( first, one, {
			target_event_date_id: second,
			override_reason: 'Organizer approved an extra place',
		} );
		expect( forced.status, JSON.stringify( forced.body ) ).toBe( 200 );
		expect( await taken( second ) ).toBe( 3 );
		expect( await taken( first ) ).toBe( 1 );

		const listed = await signupOf( first, signup.email );
		expect( listed.over_capacity ).toBe( true );
		expect( listed.overrides ).toHaveLength( 1 );
		expect( listed.overrides[ 0 ] ).toMatchObject( {
			action: 'move',
			reason: 'Organizer approved an extra place',
		} );

		// An activity's limit applies on each date: the ticket's place in
		// the workshop on the first date does not come along for free.
		const withWorkshop = await purchase( first, {
			ticket_type_id: typeId,
			ticket_option_ids: [ workshopId ],
		} );
		await purchase( third, {
			ticket_type_id: typeId,
			ticket_option_ids: [ workshopId ],
		} );
		const activityRefused = await move(
			first,
			withWorkshop.ticketIds[ 0 ],
			{
				target_event_date_id: third,
			}
		);
		expect( activityRefused.status ).toBe( 409 );
		expect( activityRefused.body.code ).toBe( 'capacity_exceeded' );
		expect( activityRefused.body.data.projection ).toMatchObject( {
			scope: 'ticket_option',
			id: workshopId,
			event_date_id: third,
			taken: 1,
			capacity: 1,
			after: 2,
		} );
		expect(
			( await state( withWorkshop.id ) ).tickets[
				withWorkshop.ticketIds[ 0 ]
			].event_date_id
		).toBe( String( first ) );

		// The sibling was never touched.
		expect( ( await state( signup.id ) ).tickets[ two ] ).toMatchObject( {
			event_date_id: String( first ),
			status: 'confirmed',
		} );
	} );

	test( 'cancels only the selected ticket and keeps the payment as it is', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
		} );
		const date = event.eventDateId;
		const signup = await purchase( date, {
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 2,
		} );
		const [ one, two ] = signup.ticketIds;
		const before = await state( signup.id );

		const cancelled = await cancel( date, one );
		expect( cancelled.status, JSON.stringify( cancelled.body ) ).toBe(
			200
		);
		expect( cancelled.body ).toMatchObject( {
			id: one,
			status: 'cancelled',
		} );

		const after = await state( signup.id );
		expect( after.tickets[ one ].status ).toBe( 'cancelled' );
		expect( after.tickets[ two ] ).toEqual( before.tickets[ two ] );
		// The purchase keeps its owner, amount, quantity and status:
		// nothing is refunded.
		expect( after.signup ).toEqual( before.signup );
		expect( await taken( date ) ).toBe( 1 );

		const row = await audienceRow( date, signup.email );
		expect( row.label ).toBe( 'signed_up' );
		expect( ids( row.tickets ) ).toEqual( [ two ] );
		expect( ids( row.cancelled_tickets ) ).toEqual( [ one ] );

		// Cancelling it again recognizes the completed cancellation.
		expect( cancelled.revoked ).toBe( 1 );
		const again = await cancel( date, one );
		expect( again.status ).toBe( 200 );
		expect( again.body ).toEqual( cancelled.body );
		expect( again.revoked ).toBe( 0 );
		expect( await state( signup.id ) ).toEqual( after );
	} );

	test( 'a participant left without tickets stays listed but is no longer signed up', async () => {
		const event = await createEvent( {
			capacity: 5,
			ticketTypes: [ { name: 'Regular' } ],
		} );
		const date = event.eventDateId;
		const signup = await purchase( date, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ only ] = signup.ticketIds;

		const signedUp = await audienceRow( date, signup.email );
		expect( signedUp.label ).toBe( 'signed_up' );

		expect( ( await cancel( date, only ) ).status ).toBe( 200 );

		const row = await audienceRow( date, signup.email );
		expect( row, 'the participant stays in the audience' ).toBeTruthy();
		expect( row.participant_id ).toBe( signedUp.participant_id );
		expect( row.label ).toBe( 'interested' );
		expect( row.tickets ).toEqual( [] );
		expect( ids( row.cancelled_tickets ) ).toEqual( [ only ] );

		// The participant record itself is untouched.
		const participant = await api.get(
			`/wp-json/fair-audience/v1/participants/${ row.participant_id }`,
			{ headers: adminHeaders }
		);
		expect( participant.ok() ).toBeTruthy();
		expect( ( await participant.json() ).email ).toBe( signup.email );

		// Neither the ticket nor the purchase behind it takes a place.
		expect( await taken( date ) ).toBe( 0 );
	} );

	test( 'only a cancelled ticket can be deleted, and it stays gone', async () => {
		const event = await createEvent( {
			capacity: 5,
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 2,
		} );
		const [ one, two ] = signup.ticketIds;

		const tooEarly = await remove( first, one );
		expect( tooEarly.status ).toBe( 409 );
		expect( tooEarly.body.code ).toBe( 'ticket_not_cancelled' );

		expect( ( await cancel( first, one ) ).status ).toBe( 200 );
		const deleted = await remove( first, one );
		expect( deleted.status, JSON.stringify( deleted.body ) ).toBe( 200 );
		expect( deleted.body ).toEqual( { deleted: true, id: one } );

		// Hidden from the audience and from every ticket route.
		const row = await audienceRow( first, signup.email );
		expect( ids( row.tickets ) ).toEqual( [ two ] );
		expect( row.cancelled_tickets ).toEqual( [] );
		expect(
			(
				await api.get( ticketUrl( first, one ), {
					headers: adminHeaders,
				} )
			).status()
		).toBe( 404 );
		expect( ( await remove( second, one ) ).status ).toBe( 404 );
		for ( const response of [
			await cancel( first, one ),
			await move( first, one, { target_event_date_id: second } ),
		] ) {
			expect( response.status ).toBe( 404 );
		}

		// Its record stays with the purchase, which keeps its quantity.
		const kept = await state( signup.id );
		expect( kept.tickets[ one ].status ).toBe( 'cancelled' );
		expect( kept.tickets[ one ].deleted_at ).toBeTruthy();
		expect( kept.signup.quantity ).toBe( String( 2 ) );

		// Re-saving the signup reconciles its tickets: the deleted one is
		// neither created again nor revived, and takes no place.
		const resaved = await api.put(
			`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
			{ headers: adminHeaders, data: { event_date_id: first } }
		);
		expect( resaved.ok(), await resaved.text() ).toBeTruthy();
		const reconciled = await state( signup.id );
		expect( Object.keys( reconciled.tickets ) ).toHaveLength( 2 );
		expect( reconciled.tickets[ one ] ).toEqual( kept.tickets[ one ] );
		expect( await taken( first ) ).toBe( 1 );

		// Deleting the last ticket leaves no admission behind either.
		expect( ( await cancel( first, two ) ).status ).toBe( 200 );
		expect( ( await remove( first, two ) ).status ).toBe( 200 );
		const emptied = await audienceRow( first, signup.email );
		expect( emptied.label ).toBe( 'interested' );
		expect( emptied.tickets ).toEqual( [] );
		expect( emptied.cancelled_tickets ).toEqual( [] );
		expect( await taken( first ) ).toBe( 0 );
	} );

	test( 'a payment completed or repeated later never revives a cancelled or deleted ticket', async () => {
		const event = await createEvent( {
			capacity: 5,
			ticketTypes: [ { name: 'Paid', price: 10 } ],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const row = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 3,
		} );
		expect( row.result.status ).toBe( 'payment_required' );
		const { email } = row;
		const [ one, two, three ] = row.ticketIds;
		const before = await state( row.id );
		expect( before.signup.status ).toBe( 'pending_payment' );
		expect( await taken( first ) ).toBe( 3 );

		// While the payment is awaited, no ticket can be cancelled, but one
		// moves to the second date.
		const early = await cancel( first, one );
		expect( early.status ).toBe( 409 );
		expect( early.body.code ).toBe( 'ticket_inactive' );
		expect( early.revoked ).toBe( 0 );
		const moved = await move( first, two, {
			target_event_date_id: second,
		} );
		expect( moved.status, JSON.stringify( moved.body ) ).toBe( 200 );
		expect( await taken( first ) ).toBe( 2 );
		expect( await taken( second ) ).toBe( 1 );

		// Once paid, one is cancelled and deleted, and the provider reports
		// the same payment again.
		await fixture( 'pay', { signup_id: row.id } );
		expect( ( await cancel( first, one ) ).status ).toBe( 200 );
		expect( ( await remove( first, one ) ).status ).toBe( 200 );
		const paid = await fixture( 'pay', { signup_id: row.id } );
		expect( paid.signup.status ).toBe( 'confirmed' );
		// The amount and the transaction are the purchase's own.
		expect( paid.signup.amount ).toBe( before.signup.amount );
		expect( paid.signup.transaction_id ).toBe(
			before.signup.transaction_id
		);

		const after = await state( row.id );
		expect( after.tickets[ one ].status ).toBe( 'cancelled' );
		expect( after.tickets[ one ].deleted_at ).toBeTruthy();
		expect( after.tickets[ two ] ).toMatchObject( {
			status: 'confirmed',
			event_date_id: String( second ),
		} );
		expect( after.tickets[ three ] ).toMatchObject( {
			status: 'confirmed',
			event_date_id: String( first ),
		} );
		expect( await taken( first ) ).toBe( 1 );
		expect( await taken( second ) ).toBe( 1 );

		const onFirst = await audienceRow( first, email );
		expect( onFirst.label ).toBe( 'signed_up' );
		expect( ids( onFirst.tickets ) ).toEqual( [ three ] );
		expect( onFirst.cancelled_tickets ).toEqual( [] );
		const onSecond = await audienceRow( second, email );
		expect( onSecond.label ).toBe( 'signed_up' );
		expect( ids( onSecond.tickets ) ).toEqual( [ two ] );
	} );

	test( 'a ticket awaiting payment moves only while its hold runs', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Paid', price: 10 } ],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const row = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = row.ticketIds;

		await fixture( 'lapse', { signup_id: row.id } );

		const refused = await move( first, ticketId, {
			target_event_date_id: second,
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'ticket_payment_expired' );
		expect(
			( await state( row.id ) ).tickets[ ticketId ].event_date_id
		).toBe( String( first ) );
	} );

	test( 'moving the whole signup afterwards leaves an individually moved ticket where it is', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second, third ] = event.occurrenceIds;
		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
			quantity: 3,
		} );
		const [ one, two, three ] = signup.ticketIds;

		expect(
			( await move( first, two, { target_event_date_id: second } ) )
				.status
		).toBe( 200 );
		// A cancelled ticket stays behind too.
		expect( ( await cancel( first, three ) ).status ).toBe( 200 );

		const signupMove = await api.put(
			`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
			{ headers: adminHeaders, data: { event_date_id: third } }
		);
		expect( signupMove.ok(), await signupMove.text() ).toBeTruthy();

		const after = await state( signup.id );
		expect( after.signup.event_date_id ).toBe( String( third ) );
		expect( after.tickets[ one ].event_date_id ).toBe( String( third ) );
		expect( after.tickets[ two ].event_date_id ).toBe( String( second ) );
		expect( after.tickets[ three ] ).toMatchObject( {
			event_date_id: String( first ),
			status: 'cancelled',
		} );

		expect( await taken( first ) ).toBe( 0 );
		expect( await taken( second ) ).toBe( 1 );
		expect( await taken( third ) ).toBe( 1 );

		// Moving the signup back does not pull the moved ticket along.
		const back = await api.put(
			`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
			{ headers: adminHeaders, data: { event_date_id: first } }
		);
		expect( back.ok(), await back.text() ).toBeTruthy();
		const returned = await state( signup.id );
		expect( returned.tickets[ one ].event_date_id ).toBe( String( first ) );
		expect( returned.tickets[ two ].event_date_id ).toBe(
			String( second )
		);
		expect( await taken( second ) ).toBe( 1 );
	} );

	// Every record a move of the ticket writes, on the given dates.
	async function moveRecords( ticketId, eventDateIds ) {
		const params = new URLSearchParams( { ticket_id: ticketId } );
		eventDateIds.forEach( ( id ) =>
			params.append( 'event_date_ids[]', id )
		);
		const res = await api.get(
			`/wp-json/fair-e2e/v1/ticket-moves?${ params }`,
			{ headers: adminHeaders }
		);
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	}

	const labels = ( records, eventDateId ) =>
		Object.fromEntries(
			records.relationships[ eventDateId ].map( ( row ) => [
				Number( row.participant_id ),
				row.label,
			] )
		);

	/**
	 * A ticket held by someone other than its purchaser, with a workshop, on
	 * the first date of a series whose second date and workshop are full. The
	 * purchaser is still signed up there, as assignments made before #2956
	 * left them, so moving or cancelling it updates their relationship.
	 *
	 * @param {number} [quantity] Tickets of the purchase.
	 * @return {Promise<Object>} first, second, ticketId, siblings, purchaserId, holderId.
	 */
	async function heldTicketTowardsFullDate( quantity = 1 ) {
		const event = await createEvent( {
			capacity: 2,
			ticketTypes: [ { name: 'Regular' } ],
			options: [ { name: 'Workshop', price: 0, capacity: 2 } ],
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second, third ] = event.occurrenceIds;
		const withWorkshop = ( count ) => ( {
			ticket_type_id: event.typeIds[ 0 ],
			quantity: count,
			ticket_activities: Array( count ).fill( [ event.optionIds[ 0 ] ] ),
		} );
		await purchase( second, withWorkshop( 2 ) );
		const signup = await purchase( first, withWorkshop( quantity ) );
		const [ ticketId, ...siblings ] = signup.ticketIds;

		const assigned = await api.post(
			ticketUrl( first, ticketId, '/assign' ),
			{
				headers: adminHeaders,
				data: {
					participant: {
						name: 'Ticket Holder',
						email: uniqueEmail( 'holder' ),
					},
					request_id: randomUUID(),
				},
			}
		);
		const ticket = await assigned.json();
		expect( assigned.status(), JSON.stringify( ticket ) ).toBe( 200 );
		const legacy = await api.post(
			'/wp-json/fair-e2e/v1/ticket-moves/legacy-assignment',
			{
				headers: adminHeaders,
				data: {
					event_date_id: first,
					participant_id: ticket.purchaser.participant_id,
				},
			}
		);
		expect( legacy.ok(), await legacy.text() ).toBeTruthy();

		return {
			first,
			second,
			third,
			optionId: event.optionIds[ 0 ],
			signup,
			ticketId,
			siblings,
			purchaserId: ticket.purchaser.participant_id,
			holderId: ticket.assignee.participant_id,
		};
	}

	test( 'moves a ticket held by someone else, with its places, exactly once', async () => {
		const held = await heldTicketTowardsFullDate( 2 );
		const { first, third, ticketId, purchaserId, holderId } = held;
		const workshops = ( date ) => workshopTaken( held.optionId, date );
		const before = await moveRecords( ticketId, [ first, third ] );
		expect( await taken( first ) ).toBe( 2 );
		expect( await workshops( first ) ).toBe( 2 );

		const requestId = randomUUID();
		const moved = await move( first, ticketId, {
			target_event_date_id: third,
			request_id: requestId,
		} );
		expect( moved.status, JSON.stringify( moved.body ) ).toBe( 200 );
		expect( moved.body ).toMatchObject( {
			id: ticketId,
			event_date_id: third,
			move: {
				from_event_date_id: first,
				to_event_date_id: third,
				replayed: false,
			},
		} );

		for ( const count of [ taken, workshops ] ) {
			expect( await count( first ) ).toBe( 1 );
			expect( await count( third ) ).toBe( 1 );
		}

		const after = await moveRecords( ticketId, [ first, third ] );
		expect( after.ticket ).toEqual( {
			...before.ticket,
			event_date_id: String( third ),
			updated_at: expect.any( String ),
		} );
		expect( after.signup ).toEqual( before.signup );
		expect( after.activities ).toEqual( before.activities );
		expect( after.receipts ).toHaveLength( 1 );
		// Listed as an assigned ticket's holder is; the purchaser keeps the
		// first date because of the ticket left there.
		expect( labels( after, third ) ).toEqual( {
			[ holderId ]: 'interested',
		} );
		expect( after.relationships[ first ] ).toEqual(
			before.relationships[ first ]
		);
		expect( labels( after, first )[ purchaserId ] ).toBe( 'signed_up' );
	} );

	test( 'a failure at any step undoes the ticket, places, flags, audit and both relationships', async () => {
		const held = await heldTicketTowardsFullDate();
		const { first, second, ticketId, purchaserId, holderId } = held;
		const before = await moveRecords( ticketId, [ first, second ] );
		const requestId = randomUUID();
		const data = {
			target_event_date_id: second,
			override_reason: 'Organizer approved an extra place',
			request_id: requestId,
		};

		for ( const [ fault, code ] of [
			[ 'read-relationship', 'relationship_update_failed' ],
			// Admitting the holder on the destination.
			[ 'insert-relationship', 'relationship_update_failed' ],
			// The purchaser on the source, once the holder was admitted.
			[ 'update-relationship', 'relationship_update_failed' ],
			[ 'failed-commit', 'capacity_commit_uncertain' ],
			[ 'dropped-connection', null ],
		] ) {
			const failed = await move( first, ticketId, data, fault );
			expect( failed.status, fault ).toBeGreaterThanOrEqual( 500 );
			if ( code ) {
				expect( failed.body.code, fault ).toBe( code );
			}
			expect(
				await moveRecords( ticketId, [ first, second ] ),
				fault
			).toEqual( before );
			expect( await taken( first ) ).toBe( 1 );
			expect( await taken( second ) ).toBe( 2 );
		}

		// The same request then succeeds, and records each limit once.
		const retried = await move( first, ticketId, data );
		expect( retried.status, JSON.stringify( retried.body ) ).toBe( 200 );
		expect( retried.body.move.replayed ).toBe( false );
		const after = await moveRecords( ticketId, [ first, second ] );
		expect( after.receipts ).toHaveLength( 1 );
		expect(
			after.overrides.map( ( row ) => [
				row.ticket_option_id,
				row.taken,
				row.capacity,
				row.reason,
			] )
		).toEqual( [
			[ null, '2', '2', data.override_reason ],
			[ String( held.optionId ), '2', '2', data.override_reason ],
		] );
		expect( after.signup.over_capacity ).toBe( '1' );
		expect( after.activities[ 0 ].over_capacity ).toBe( '1' );
		expect( labels( after, second )[ holderId ] ).toBe( 'interested' );
		// Nothing they bought is left on the first date.
		expect( labels( before, first )[ purchaserId ] ).toBe( 'signed_up' );
		expect( labels( after, first )[ purchaserId ] ).toBe( 'interested' );
	} );

	test( 'reports every limit at once before saving anything', async () => {
		const { first, second, optionId, ticketId } =
			await heldTicketTowardsFullDate();
		const before = await moveRecords( ticketId, [ first, second ] );

		const refused = await move( first, ticketId, {
			target_event_date_id: second,
			request_id: randomUUID(),
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'capacity_exceeded' );
		expect(
			refused.body.data.projections.map( ( { scope, id, after } ) => [
				scope,
				id,
				after,
			] )
		).toEqual( [
			[ 'event_date', second, 3 ],
			[ 'ticket_option', optionId, 3 ],
		] );
		expect( await moveRecords( ticketId, [ first, second ] ) ).toEqual(
			before
		);
	} );

	test( 'a repeated request returns the saved move without repeating it', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second, third ] = event.occurrenceIds;
		const dates = [ first, second, third ];
		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;
		const data = { target_event_date_id: second, request_id: randomUUID() };

		// Saved, but the server never learns that the commit went through.
		const lost = await move( first, ticketId, data, 'lost-commit' );
		expect( lost.status ).toBe( 503 );
		expect( lost.body.code ).toBe( 'capacity_commit_uncertain' );
		const saved = await moveRecords( ticketId, dates );
		expect( saved.ticket.event_date_id ).toBe( String( second ) );

		const replayed = await move( first, ticketId, data );
		expect( replayed.status, JSON.stringify( replayed.body ) ).toBe( 200 );
		expect( replayed.body ).toMatchObject( {
			id: ticketId,
			event_date_id: second,
			move: { to_event_date_id: second, replayed: true },
		} );
		expect( await moveRecords( ticketId, dates ) ).toEqual( saved );

		// The ID stands for that one move only.
		for ( const changed of [
			{ target_event_date_id: third },
			{ override_reason: 'Another reason' },
		] ) {
			const refused = await move( first, ticketId, {
				...data,
				...changed,
			} );
			expect( refused.status ).toBe( 409 );
			expect( refused.body.code ).toBe( 'request_id_reused' );
		}

		// Long after, when the ticket was moved on and back to the source,
		// the first request still names its own move.
		for ( const [ from, to ] of [
			[ second, third ],
			[ third, first ],
		] ) {
			const next = await move( from, ticketId, {
				target_event_date_id: to,
				request_id: randomUUID(),
			} );
			expect( next.status, JSON.stringify( next.body ) ).toBe( 200 );
		}
		const later = await moveRecords( ticketId, dates );
		const delayed = await move( first, ticketId, data );
		expect( delayed.status ).toBe( 200 );
		expect( delayed.body ).toMatchObject( {
			event_date_id: first,
			move: { to_event_date_id: second, replayed: true },
		} );
		expect( await moveRecords( ticketId, dates ) ).toEqual( later );

		// Without an ID a repeated request is a new one.
		const legacy = { target_event_date_id: third };
		expect( ( await move( first, ticketId, legacy ) ).status ).toBe( 200 );
		const repeated = await move( first, ticketId, legacy );
		expect( repeated.status ).toBe( 404 );
		expect( repeated.body.code ).toBe( 'ticket_not_found' );

		const malformed = await move( third, ticketId, {
			target_event_date_id: first,
			request_id: 'short',
		} );
		expect( malformed.status ).toBe( 400 );
	} );

	test( 'concurrent moves never repeat one another or share the last place', async () => {
		const event = await createEvent( {
			capacity: 2,
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=3',
		} );
		const [ first, second, third ] = event.occurrenceIds;
		const [ typeId ] = event.typeIds;
		await purchase( second, { ticket_type_id: typeId } );
		const signup = await purchase( first, {
			ticket_type_id: typeId,
			quantity: 2,
		} );
		const [ one, two ] = signup.ticketIds;

		// Two tickets, one place left. The first request holds its locks
		// long enough for the other to meet them.
		const contested = await Promise.all(
			[ one, two ].map( ( ticketId ) =>
				move(
					first,
					ticketId,
					{
						target_event_date_id: second,
						request_id: randomUUID(),
					},
					'pause'
				)
			)
		);
		expect( contested.map( ( { status } ) => status ).sort() ).toEqual( [
			200, 409,
		] );
		expect(
			contested.find( ( { status } ) => status === 409 ).body.code
		).toBe( 'capacity_exceeded' );
		expect( await taken( second ) ).toBe( 2 );

		// One ticket, sent twice with the same ID.
		const left = contested[ 0 ].status === 409 ? one : two;
		const data = { target_event_date_id: third, request_id: randomUUID() };
		const duplicates = await Promise.all(
			[ 1, 2 ].map( () => move( first, left, data, 'pause' ) )
		);
		expect(
			duplicates
				.map( ( { status, body } ) => [ status, body.move?.replayed ] )
				.sort()
		).toEqual( [
			[ 200, false ],
			[ 200, true ],
		] );
		expect(
			( await moveRecords( left, [ third ] ) ).receipts
		).toHaveLength( 1 );

		// One ticket, two destinations.
		const competing = await Promise.all(
			[ first, second ].map( ( target ) =>
				move(
					third,
					left,
					{
						target_event_date_id: target,
						override_reason: 'Either date will do',
						request_id: randomUUID(),
					},
					'pause'
				)
			)
		);
		expect( competing.map( ( { status } ) => status ).sort() ).toEqual( [
			200, 404,
		] );
		expect(
			( await moveRecords( left, [ third ] ) ).receipts
		).toHaveLength( 2 );
	} );

	test( 'moves a ticket awaiting payment without confirming it', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Paid', price: 10 } ],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;

		const moved = await move( first, ticketId, {
			target_event_date_id: second,
			request_id: randomUUID(),
		} );
		expect( moved.status, JSON.stringify( moved.body ) ).toBe( 200 );
		expect( moved.body.status ).toBe( 'pending_payment' );
		expect( await taken( first ) ).toBe( 0 );
		expect( await taken( second ) ).toBe( 1 );

		const records = await moveRecords( ticketId, [ second ] );
		expect( Object.values( labels( records, second ) ) ).not.toContain(
			'signed_up'
		);
	} );

	test( 'refuses to move anything on an installation that cannot undo it', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const signup = await purchase( first, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;
		const data = { target_event_date_id: second, request_id: randomUUID() };
		const before = await moveRecords( ticketId, [ first, second ] );

		// A Fair Events from before the move contract.
		const outdated = await move( first, ticketId, data, 'old-events' );
		expect( outdated.status ).toBe( 503 );
		expect( outdated.body.code ).toBe( 'fair_events_unavailable' );
		expect( outdated.body.message ).toContain(
			'install or update Fair Events'
		);
		const offered = await api.get( ticketUrl( first, ticketId ), {
			headers: {
				...adminHeaders,
				'X-Fair-E2E-Ticket-Move-Fault': 'old-events',
			},
		} );
		expect( ( await offered.json() ).ticket.move_unavailable ).toContain(
			'install or update Fair Events'
		);

		const setEngine = async ( engine ) => {
			const res = await api.post(
				'/wp-json/fair-e2e/v1/ticket-moves/engine',
				{ headers: adminHeaders, data: { engine } }
			);
			expect( await res.json() ).toEqual( { changed: true } );
		};
		await setEngine( 'MyISAM' );
		try {
			const refused = await move( first, ticketId, data );
			expect( refused.status ).toBe( 503 );
			expect( refused.body.code ).toBe( 'atomic_save_unavailable' );
		} finally {
			await setEngine( 'InnoDB' );
		}
		expect( await moveRecords( ticketId, [ first, second ] ) ).toEqual(
			before
		);

		// A site with this ticket from before receipts, once upgraded.
		const downgraded = await api.post(
			'/wp-json/fair-e2e/v1/ticket-moves/downgrade',
			{ headers: adminHeaders }
		);
		expect( await downgraded.json() ).toEqual( { db_version: '3.67.0' } );
		for ( const replayed of [ false, true ] ) {
			const moved = await move( first, ticketId, data );
			expect( moved.status, JSON.stringify( moved.body ) ).toBe( 200 );
			expect( moved.body.move.replayed ).toBe( replayed );
		}
	} );

	async function workshopTaken( optionId, eventDateId ) {
		const pair = `${ optionId }:${ eventDateId }`;
		const res = await api.get( '/wp-json/fair-e2e/v1/ticket-capacity', {
			headers: adminHeaders,
			params: { 'options[]': pair },
		} );
		expect( res.ok() ).toBeTruthy();
		return ( await res.json() ).ticket_options[ pair ];
	}

	async function assign( eventDateId, ticketId, data ) {
		const res = await api.post(
			ticketUrl( eventDateId, ticketId, '/assign' ),
			{
				headers: adminHeaders,
				data: { request_id: randomUUID(), ...data },
			}
		);
		expect( res.status(), await res.text() ).toBe( 200 );
		return res.json();
	}

	// What cancelling a ticket may never change.
	const financialHistory = ( {
		signup,
		refunds,
		payment_links: links,
	} ) => ( {
		signup,
		refunds,
		links,
	} );

	test( 'cancelling releases one ticket at a time and follows the tickets left', async () => {
		const held = await heldTicketTowardsFullDate( 2 );
		const { first, optionId, ticketId, siblings, purchaserId, holderId } =
			held;
		const [ own ] = siblings;
		const checkedIn = await api.put( ticketUrl( first, ticketId ), {
			headers: adminHeaders,
			data: { attended: true },
		} );
		expect( checkedIn.ok() ).toBeTruthy();
		// Someone with an unrelated role on the date.
		const helper = await api.post(
			`/wp-json/fair-audience/v1/participants`,
			{
				headers: adminHeaders,
				data: { name: 'Helper', email: uniqueEmail( 'helper' ) },
			}
		);
		expect( helper.ok(), await helper.text() ).toBeTruthy();
		const helperId = ( await helper.json() ).id;
		const listed = await api.post(
			`/wp-json/fair-audience/v1/event-dates/${ first }/participants`,
			{
				headers: adminHeaders,
				data: { participant_id: helperId, label: 'collaborator' },
			}
		);
		expect( listed.ok(), await listed.text() ).toBeTruthy();

		const before = await moveRecords( ticketId, [ first ] );
		expect( labels( before, first ) ).toEqual( {
			[ purchaserId ]: 'signed_up',
			[ holderId ]: 'interested',
			[ helperId ]: 'collaborator',
		} );

		// The assigned ticket: its purchaser still holds another.
		const cancelled = await cancel( first, ticketId );
		expect( cancelled.status, JSON.stringify( cancelled.body ) ).toBe(
			200
		);
		expect( cancelled.revoked ).toBe( 1 );
		expect( await taken( first ) ).toBe( 1 );
		expect( await workshopTaken( optionId, first ) ).toBe( 1 );
		const between = await moveRecords( ticketId, [ first ] );
		expect( between ).toEqual( {
			...before,
			// Its check-in stays on record.
			ticket: {
				...before.ticket,
				status: 'cancelled',
				updated_at: expect.any( String ),
			},
		} );
		expect( between.ticket.attended_at ).toBeTruthy();

		// Then the purchaser's own, the last one.
		expect( ( await cancel( first, own ) ).status ).toBe( 200 );
		expect( await taken( first ) ).toBe( 0 );
		expect( await workshopTaken( optionId, first ) ).toBe( 0 );
		const after = await moveRecords( ticketId, [ first ] );
		expect( labels( after, first ) ).toEqual( {
			[ purchaserId ]: 'interested',
			[ holderId ]: 'interested',
			[ helperId ]: 'collaborator',
		} );
		expect( financialHistory( after ) ).toEqual(
			financialHistory( before )
		);
	} );

	test( 'a holder kept signed up by an assigned ticket stops being so with it', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
		} );
		const date = event.eventDateId;
		const given = await purchase( date, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const own = await purchase( date, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const holder = await audienceRow( date, own.email );
		await assign( date, given.ticketIds[ 0 ], {
			participant_id: holder.participant_id,
		} );

		const labelOf = async () =>
			labels( await moveRecords( given.ticketIds[ 0 ], [ date ] ), date )[
				holder.participant_id
			];
		expect( ( await cancel( date, own.ticketIds[ 0 ] ) ).status ).toBe(
			200
		);
		expect( await labelOf() ).toBe( 'signed_up' );
		expect( ( await cancel( date, given.ticketIds[ 0 ] ) ).status ).toBe(
			200
		);
		expect( await labelOf() ).toBe( 'interested' );
	} );

	test( 'a failed cancellation keeps admission and places, and a retry releases them once', async () => {
		const held = await heldTicketTowardsFullDate();
		const { first, optionId, ticketId, purchaserId } = held;
		const before = await moveRecords( ticketId, [ first ] );

		for ( const [ fault, code ] of [
			[ 'read-relationship', 'relationship_update_failed' ],
			[ 'update-relationship', 'relationship_update_failed' ],
			[ 'failed-commit', 'capacity_commit_uncertain' ],
		] ) {
			const failed = await cancel( first, ticketId, fault );
			expect( failed.status, fault ).toBeGreaterThanOrEqual( 500 );
			expect( failed.body.code, fault ).toBe( code );
			expect( failed.body.message, fault ).toContain( 'ry again' );
			expect( failed.revoked, fault ).toBe( 0 );
			expect( await moveRecords( ticketId, [ first ] ), fault ).toEqual(
				before
			);
			expect( await taken( first ) ).toBe( 1 );
			expect( await workshopTaken( optionId, first ) ).toBe( 1 );
		}

		const retried = await cancel( first, ticketId );
		expect( retried.status, JSON.stringify( retried.body ) ).toBe( 200 );
		expect( retried.revoked ).toBe( 1 );
		const after = await moveRecords( ticketId, [ first ] );
		expect( labels( after, first )[ purchaserId ] ).toBe( 'interested' );

		// Its answer was lost: the organizer sends it again.
		const repeated = await cancel( first, ticketId );
		expect( repeated.status ).toBe( 200 );
		expect( repeated.body ).toEqual( retried.body );
		expect( repeated.revoked ).toBe( 0 );
		expect( await moveRecords( ticketId, [ first ] ) ).toEqual( after );
		expect( await taken( first ) ).toBe( 0 );
		expect( await workshopTaken( optionId, first ) ).toBe( 0 );
	} );

	test( 'a cancellation saved without its confirmation is recognized by the retry', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
		} );
		const date = event.eventDateId;
		const signup = await purchase( date, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;

		const lost = await cancel( date, ticketId, 'lost-commit' );
		expect( lost.status ).toBe( 503 );
		expect( lost.body.code ).toBe( 'capacity_commit_uncertain' );
		const saved = await moveRecords( ticketId, [ date ] );
		expect( saved.ticket.status ).toBe( 'cancelled' );
		expect( Object.values( labels( saved, date ) ) ).toEqual( [
			'interested',
		] );

		expect( ( await cancel( date, ticketId ) ).status ).toBe( 200 );
		expect( await moveRecords( ticketId, [ date ] ) ).toEqual( saved );
	} );

	test( 'concurrent cancellations and purchases release and sell the last place once', async () => {
		const event = await createEvent( {
			capacity: 1,
			ticketTypes: [ { name: 'Regular' } ],
		} );
		const date = event.eventDateId;
		const signup = await purchase( date, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;

		const attempt = async ( label ) => {
			const visitor = await request.newContext( { baseURL: BASE_URL } );
			const res = await visitor.post(
				'/wp-json/fair-events/v1/get-tickets',
				{
					data: {
						name: 'Ticket Ops Buyer',
						_honeypot: '',
						event_date_id: date,
						ticket_type_id: event.typeIds[ 0 ],
						email: uniqueEmail( label ),
					},
				}
			);
			await visitor.dispose();
			return res.ok();
		};

		// The first cancellation holds its locks for a while, so the others
		// meet them.
		const [ one, two, ...racing ] = await Promise.all( [
			cancel( date, ticketId, 'pause' ),
			cancel( date, ticketId, 'pause' ),
			attempt( 'racing-one' ),
			attempt( 'racing-two' ),
		] );
		expect( [ one.status, two.status ] ).toEqual( [ 200, 200 ] );
		expect( one.revoked + two.revoked ).toBe( 1 );

		// Whether a purchase came before or after the release, no more than
		// the one place is ever sold.
		const late = await attempt( 'late' );
		expect(
			[ ...racing, late ].filter( ( bought ) => bought )
		).toHaveLength( 1 );
		expect( await taken( date ) ).toBe( 1 );
		expect( ( await audienceRow( date, signup.email ) ).label ).toBe(
			'interested'
		);
	} );

	test( 'a pending refund blocks cancelling, a settled one does not', async () => {
		const steer = async ( data ) => {
			const res = await api.post( '/wp-json/fair-e2e/v1/ticket-refunds', {
				headers: adminHeaders,
				data,
			} );
			expect( res.ok(), await res.text() ).toBeTruthy();
		};
		const refund = async ( path, data ) => {
			const res = await api.post( `/wp-json/fair-events/v1/${ path }`, {
				headers: adminHeaders,
				data,
			} );
			expect( res.status(), await res.text() ).toBe( 201 );
			return res.json();
		};
		const refresh = async ( { id } ) => {
			const res = await api.post(
				`/wp-json/fair-events/v1/ticket-refunds/${ id }/refresh`,
				{ headers: adminHeaders }
			);
			expect( res.status(), await res.text() ).toBe( 200 );
		};

		await steer( { reset: true, scopes: 'granted', status: 'pending' } );
		try {
			const event = await createEvent( {
				ticketTypes: [ { name: 'Paid', price: 15 } ],
				options: [ { name: 'Workshop', price: 5 } ],
			} );
			const date = event.eventDateId;
			const signup = await purchase( date, {
				ticket_type_id: event.typeIds[ 0 ],
				ticket_option_ids: [ event.optionIds[ 0 ] ],
			} );
			const [ ticketId ] = signup.ticketIds;
			const sync = await api.post(
				`/wp-json/fair-payments-connector/v1/transactions/${ signup.result.transaction_id }/sync-mollie`,
				{ headers: adminHeaders }
			);
			expect( sync.ok(), await sync.text() ).toBeTruthy();

			const refusedWhilePending = async () => {
				const before = await moveRecords( ticketId, [ date ] );
				expect( before.ticket.status ).toBe( 'confirmed' );
				const refused = await cancel( date, ticketId );
				expect( refused.status ).toBe( 409 );
				expect( refused.body.code ).toBe( 'ticket_refund_pending' );
				expect( refused.body.message ).toContain(
					'Wait for its outcome'
				);
				expect( refused.revoked ).toBe( 0 );
				expect( await moveRecords( ticketId, [ date ] ) ).toEqual(
					before
				);
			};

			// Its session first, then the rest of the ticket.
			const [ session ] = ( await moveRecords( ticketId, [ date ] ) )
				.activities;
			const preview = await api.get(
				`/wp-json/fair-events/v1/ticket-sessions/${ session.id }/refund`,
				{ headers: adminHeaders }
			);
			expect( preview.ok(), await preview.text() ).toBeTruthy();
			const sessionRefund = await refund(
				`ticket-sessions/${ session.id }/refund`,
				{ amount: ( await preview.json() ).amount }
			);
			await refusedWhilePending();
			await steer( { status: 'refunded' } );
			await refresh( sessionRefund );

			await steer( { status: 'pending' } );
			const ticketRefund = await refund( `tickets/${ ticketId }/refund` );
			await refusedWhilePending();
			await steer( { status: 'refunded' } );
			await refresh( ticketRefund );

			// Fully refunded, and still admitting until it is cancelled.
			const before = await moveRecords( ticketId, [ date ] );
			expect( before.ticket.status ).toBe( 'confirmed' );
			expect( before.refunds ).toHaveLength( 2 );
			expect( before.payment_links ).toHaveLength( 1 );
			expect( await taken( date ) ).toBe( 1 );
			const doubleState = async () =>
				(
					await api.get( '/wp-json/fair-e2e/v1/ticket-refunds', {
						headers: adminHeaders,
					} )
				).json();
			const { creates } = await doubleState();

			const cancelled = await cancel( date, ticketId );
			expect( cancelled.status, JSON.stringify( cancelled.body ) ).toBe(
				200
			);
			expect( await taken( date ) ).toBe( 0 );
			const after = await moveRecords( ticketId, [ date ] );
			expect( financialHistory( after ) ).toEqual(
				financialHistory( before )
			);
			expect( ( await doubleState() ).creates ).toBe( creates );
		} finally {
			await steer( { reset: true } );
		}
	} );

	test( 'refuses to cancel anything on an installation that cannot undo it', async () => {
		const event = await createEvent( {
			ticketTypes: [ { name: 'Regular' } ],
		} );
		const date = event.eventDateId;
		const signup = await purchase( date, {
			ticket_type_id: event.typeIds[ 0 ],
		} );
		const [ ticketId ] = signup.ticketIds;
		const before = await moveRecords( ticketId, [ date ] );

		const outdated = await cancel( date, ticketId, 'old-session-refunds' );
		expect( outdated.status ).toBe( 503 );
		expect( outdated.body.code ).toBe( 'fair_events_unavailable' );
		expect( outdated.body.message ).toContain(
			'install or update Fair Events'
		);
		expect( outdated.revoked ).toBe( 0 );

		const setEngine = async ( engine ) => {
			const res = await api.post(
				'/wp-json/fair-e2e/v1/ticket-moves/engine',
				{
					headers: adminHeaders,
					data: { engine, table: 'relationships' },
				}
			);
			expect( await res.json() ).toEqual( { changed: true } );
		};
		await setEngine( 'MyISAM' );
		try {
			const refused = await cancel( date, ticketId );
			expect( refused.status ).toBe( 503 );
			expect( refused.body.code ).toBe( 'atomic_save_unavailable' );
			expect( refused.revoked ).toBe( 0 );
		} finally {
			await setEngine( 'InnoDB' );
		}
		expect( await moveRecords( ticketId, [ date ] ) ).toEqual( before );

		expect( ( await cancel( date, ticketId ) ).status ).toBe( 200 );
	} );

	// Change records as an organizer or an earlier version left them.
	async function ticketFixture( path, data ) {
		const res = await api.post(
			`/wp-json/fair-e2e/v1/ticket-moves/${ path }`,
			{ headers: adminHeaders, data }
		);
		expect( await res.json() ).toEqual( { changed: true } );
	}

	/**
	 * A cancelled ticket held by someone other than its purchaser, with a
	 * workshop and a form response. Both people are still listed as signed
	 * up through a registration, as when the cancellation wasn't followed.
	 *
	 * @param {number} quantity Tickets of the purchase.
	 * @return {Promise<Object>} See heldTicketTowardsFullDate().
	 */
	async function cancelledHeldTicket( quantity ) {
		const held = await heldTicketTowardsFullDate( quantity );
		await ticketFixture( 'submission', {
			event_date_id: held.first,
			ticket_id: held.ticketId,
		} );
		expect( ( await cancel( held.first, held.ticketId ) ).status ).toBe(
			200
		);
		for ( const participantId of [ held.purchaserId, held.holderId ] ) {
			await ticketFixture( 'relationship', {
				event_date_id: held.first,
				participant_id: participantId,
				label: 'signed_up',
				origin: 'registration',
			} );
		}
		return held;
	}

	test( 'deletes a ticket with its reservations and follows the tickets left (#2954)', async () => {
		const held = await cancelledHeldTicket( 2 );
		const { first, ticketId, siblings, purchaserId, holderId } = held;
		const before = await moveRecords( ticketId, [ first ] );
		const siblingBefore = await moveRecords( siblings[ 0 ], [ first ] );
		expect( before.submissions ).toHaveLength( 1 );
		expect( await taken( first ) ).toBe( 1 );

		const deleted = await remove( first, ticketId );
		expect( deleted.status, JSON.stringify( deleted.body ) ).toBe( 200 );

		const after = await moveRecords( ticketId, [ first ] );
		expect( after.ticket ).toEqual( {
			...before.ticket,
			deleted_at: expect.any( String ),
			updated_at: expect.any( String ),
		} );
		// The reservation is released and stays as history.
		expect( after.activities ).toEqual( [
			{ ...before.activities[ 0 ], status: 'cancelled' },
		] );
		expect( after.submissions ).toEqual( [] );
		expect( after.signup ).toEqual( before.signup );

		// The purchaser still has a ticket there, the holder has none.
		expect( labels( after, first ) ).toEqual( {
			[ purchaserId ]: 'signed_up',
			[ holderId ]: 'interested',
		} );
		const siblingAfter = await moveRecords( siblings[ 0 ], [ first ] );
		expect( siblingAfter.ticket ).toEqual( siblingBefore.ticket );
		expect( siblingAfter.activities ).toEqual( siblingBefore.activities );
		expect( await taken( first ) ).toBe( 1 );

		// The answer was lost: the same request succeeds and writes nothing.
		const repeated = await remove( first, ticketId );
		expect( repeated ).toEqual( deleted );
		expect( await moveRecords( ticketId, [ first ] ) ).toEqual( after );
		expect( await moveRecords( siblings[ 0 ], [ first ] ) ).toEqual(
			siblingAfter
		);
	} );

	test( 'deleting the last ticket ends only roles that came from a registration (#2954)', async () => {
		for ( const [ stored, expected ] of [
			[ { origin: 'registration' }, { label: 'interested' } ],
			[
				{ origin: 'independent', independent_label: 'interested' },
				{
					label: 'interested',
					independent_label: null,
					ticket_type_id: null,
				},
			],
			// An organizer's own choice, and a row from before origins.
			[ { origin: 'independent' }, {} ],
			[ { origin: 'unknown' }, {} ],
		] ) {
			const held = await cancelledHeldTicket( 1 );
			const { first, ticketId, purchaserId } = held;
			await ticketFixture( 'relationship', {
				event_date_id: first,
				participant_id: purchaserId,
				label: 'signed_up',
				...stored,
			} );
			const relationship = async () =>
				( await moveRecords( ticketId, [ first ] ) ).relationships[
					first
				].find(
					( row ) => Number( row.participant_id ) === purchaserId
				);
			const before = await relationship();

			expect( ( await remove( first, ticketId ) ).status ).toBe( 200 );
			const after = await relationship();
			expect( after, JSON.stringify( stored ) ).toEqual( {
				...before,
				...expected,
				...( expected.label
					? { updated_at: expect.any( String ) }
					: {} ),
			} );
		}
	} );

	test( 'a failed deletion restores the ticket, reservations, answers and relationships (#2954)', async () => {
		const held = await cancelledHeldTicket( 1 );
		const { first, ticketId } = held;
		const before = await moveRecords( ticketId, [ first ] );

		for ( const [ fault, code ] of [
			[ 'detach-answers', 'delete_failed' ],
			[ 'release-activities', 'delete_failed' ],
			[ 'read-relationship', 'relationship_update_failed' ],
			[ 'update-relationship', 'relationship_update_failed' ],
			[ 'failed-commit', 'capacity_commit_uncertain' ],
		] ) {
			const failed = await remove( first, ticketId, fault );
			expect( failed.status, fault ).toBeGreaterThanOrEqual( 500 );
			expect( failed.body.code, fault ).toBe( code );
			expect( failed.body.message, fault ).toContain( 'ry again' );
			expect( await moveRecords( ticketId, [ first ] ), fault ).toEqual(
				before
			);
			expect( await taken( first ) ).toBe( 0 );
		}

		// Saved this time, but the organizer is told it may not have been.
		const lost = await remove( first, ticketId, 'lost-commit' );
		expect( lost.body.code ).toBe( 'capacity_commit_uncertain' );
		const saved = await moveRecords( ticketId, [ first ] );
		expect( saved.ticket.deleted_at ).toBeTruthy();

		const retried = await remove( first, ticketId );
		expect( retried.status ).toBe( 200 );
		expect( retried.body ).toEqual( { deleted: true, id: ticketId } );
		expect( await moveRecords( ticketId, [ first ] ) ).toEqual( saved );
	} );

	test( 'concurrent deletions and purchases never share the last place (#2954)', async () => {
		const event = await createEvent( {
			capacity: 2,
			ticketTypes: [ { name: 'Regular' } ],
			rrule: 'FREQ=WEEKLY;COUNT=2',
		} );
		const [ first, second ] = event.occurrenceIds;
		const [ typeId ] = event.typeIds;
		const signup = await purchase( first, {
			ticket_type_id: typeId,
			quantity: 2,
		} );
		const [ one, two ] = signup.ticketIds;
		expect( ( await cancel( first, one ) ).status ).toBe( 200 );
		expect( await taken( first ) ).toBe( 1 );

		const buyLast = async () => {
			const visitor = await request.newContext( { baseURL: BASE_URL } );
			const res = await visitor.post(
				'/wp-json/fair-events/v1/get-tickets',
				{
					data: {
						name: 'Ticket Ops Buyer',
						email: uniqueEmail( 'race' ),
						event_date_id: first,
						ticket_type_id: typeId,
						_honeypot: '',
					},
				}
			);
			const status = res.status();
			await visitor.dispose();
			return status;
		};
		const [ deletedOnce, deletedTwice, ...bought ] = await Promise.all( [
			remove( first, one, 'pause' ),
			remove( first, one, 'pause' ),
			buyLast(),
			buyLast(),
		] );
		for ( const deleted of [ deletedOnce, deletedTwice ] ) {
			expect( deleted.status, JSON.stringify( deleted.body ) ).toBe(
				200
			);
			expect( deleted.body ).toEqual( { deleted: true, id: one } );
		}
		expect( bought.sort() ).toEqual( [ 200, 409 ] );
		expect( await taken( first ) ).toBe( 2 );
		expect( ( await state( signup.id ) ).tickets[ two ].status ).toBe(
			'confirmed'
		);

		// The full date still warns before going over its limit.
		const other = await purchase( second, { ticket_type_id: typeId } );
		const refused = await move( second, other.ticketIds[ 0 ], {
			target_event_date_id: first,
		} );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.code ).toBe( 'capacity_exceeded' );
	} );

	test( 'a refused deletion changes nothing (#2954)', async () => {
		const held = await heldTicketTowardsFullDate();
		const { first, second, ticketId } = held;
		const active = await moveRecords( ticketId, [ first, second ] );
		expect( ( await remove( first, ticketId ) ).body.code ).toBe(
			'ticket_not_cancelled'
		);
		expect( await moveRecords( ticketId, [ first, second ] ) ).toEqual(
			active
		);

		expect( ( await cancel( first, ticketId ) ).status ).toBe( 200 );
		const before = await moveRecords( ticketId, [ first, second ] );

		const outdated = await remove( first, ticketId, 'before-deletion' );
		expect( outdated.status ).toBe( 503 );
		expect( outdated.body.code ).toBe( 'fair_events_unavailable' );
		expect( outdated.body.message ).toContain(
			'install or update Fair Events'
		);
		for ( const [ date, id ] of [
			[ second, ticketId ],
			[ first, 999999999 ],
		] ) {
			const missing = await remove( date, id );
			expect( missing.status ).toBe( 404 );
			expect( missing.body.code ).toBe( 'ticket_not_found' );
		}

		// Fair Form's responses are part of what has to be undone.
		await ticketFixture( 'engine', {
			engine: 'MyISAM',
			table: 'responses',
		} );
		try {
			const refused = await remove( first, ticketId );
			expect( refused.status ).toBe( 503 );
			expect( refused.body.code ).toBe( 'atomic_save_unavailable' );
		} finally {
			await ticketFixture( 'engine', {
				engine: 'InnoDB',
				table: 'responses',
			} );
		}
		expect( await moveRecords( ticketId, [ first, second ] ) ).toEqual(
			before
		);
	} );
} );

test.describe( 'Create the ticket of a participant an organizer signs up (#2955)', () => {
	let api;
	const createdPostIds = [];
	const createdEventDateIds = [];
	const createdParticipantIds = [];

	const faulty = ( fault ) => ( {
		...adminHeaders,
		...( fault ? { 'X-Fair-E2E-Ticket-Move-Fault': fault } : {} ),
	} );

	async function createEvent( { capacity = null, options = [] } = {} ) {
		const event = await createTicketedEvent(
			requestSender( api, adminHeaders ),
			{
				title: `Ticket creation ${ randomUUID() }`,
				date: { start_date: '2035-11-03' },
				track: trackInto( createdPostIds, createdEventDateIds ),
				tickets: {
					capacity,
					types: scopedTypes( [ { name: 'Regular' } ] ),
					activities: options,
				},
			}
		);
		return {
			dateId: event.eventDateId,
			typeId: event.typeIds[ 0 ],
			optionIds: event.tickets.options.map( ( o ) => o.id ),
		};
	}

	async function createParticipant( name = 'Listed' ) {
		const res = await api.post( '/wp-json/fair-audience/v1/participants', {
			headers: adminHeaders,
			data: {
				name,
				surname: 'Person',
				email: uniqueEmail( 'created' ),
			},
		} );
		const body = await res.json();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		createdParticipantIds.push( body.id );
		return body.id;
	}

	async function send( method, path, data, fault, headers = null ) {
		const res = await api[ method ](
			`/wp-json/fair-audience/v1/event-dates/${ path }`,
			{ headers: headers || faulty( fault ), data }
		);
		return { status: res.status(), body: await res.json() };
	}

	const add = ( dateId, participantId, data = {}, fault = '' ) =>
		send(
			'post',
			`${ dateId }/participants`,
			{ participant_id: participantId, label: 'signed_up', ...data },
			fault
		);
	const addBatch = ( dateId, participantIds, data = {}, fault = '' ) =>
		send(
			'post',
			`${ dateId }/participants/batch`,
			{ participant_ids: participantIds, label: 'signed_up', ...data },
			fault
		);
	const update = ( dateId, participantId, data, fault = '' ) =>
		send(
			'put',
			`${ dateId }/participants/${ participantId }`,
			data,
			fault
		);

	// Every record a creation writes on an event date.
	async function records( dateId ) {
		const res = await api.get( '/wp-json/fair-e2e/v1/ticket-creations', {
			headers: adminHeaders,
			params: { event_date_id: dateId },
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
		return res.json();
	}

	async function places( dateId, optionId = 0 ) {
		const params = new URLSearchParams();
		params.append( 'event_date_ids[]', dateId );
		if ( optionId ) {
			params.append( 'options[]', `${ optionId }:${ dateId }` );
		}
		const res = await api.get(
			`/wp-json/fair-e2e/v1/ticket-capacity?${ params }`,
			{ headers: adminHeaders }
		);
		const body = await res.json();
		return optionId
			? body.ticket_options[ `${ optionId }:${ dateId }` ]
			: body.event_dates[ dateId ];
	}

	async function checkout( dateId, typeId, fault = '' ) {
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( '/wp-json/fair-events/v1/get-tickets', {
			headers: fault ? { 'X-Fair-E2E-Ticket-Move-Fault': fault } : {},
			data: {
				event_date_id: dateId,
				ticket_type_id: typeId,
				quantity: 1,
				name: 'Checkout Buyer',
				email: uniqueEmail( 'checkout' ),
				_honeypot: '',
			},
		} );
		const result = { status: res.status(), body: await res.json() };
		await visitor.dispose();
		return result;
	}

	const counts = ( all ) =>
		Object.fromEntries(
			Object.entries( all ).map( ( [ name, rows ] ) => [
				name,
				rows.length,
			] )
		);

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
	} );

	test.afterAll( async () => {
		for ( const dateId of createdEventDateIds ) {
			for ( const signup of ( await records( dateId ) ).signups ) {
				await api.delete(
					`/wp-json/fair-events/v1/get-tickets/${ signup.id }`,
					{ headers: adminHeaders }
				);
			}
		}
		for ( const postId of createdPostIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{ headers: adminHeaders }
			);
		}
		for ( const id of createdParticipantIds ) {
			await api.delete(
				`/wp-json/fair-audience/v1/participants/${ id }`,
				{
					headers: adminHeaders,
				}
			);
		}
		await api.dispose();
	} );

	test( 'signs a listed participant up with their places, once', async () => {
		const { dateId, typeId, optionIds } = await createEvent( {
			capacity: 5,
			options: [ { name: 'Workshop', price: 0, capacity: 3 } ],
		} );
		const participantId = await createParticipant();

		// Listing someone admits nobody, so it needs no ticket.
		const listed = await add( dateId, participantId, {
			label: 'interested',
		} );
		expect( listed.status, JSON.stringify( listed.body ) ).toBe( 200 );
		expect( counts( await records( dateId ) ) ).toMatchObject( {
			signups: 0,
			receipts: 0,
			relationships: 1,
		} );

		const data = {
			label: 'signed_up',
			ticket_type_id: typeId,
			ticket_option_ids: optionIds,
			attended: true,
			admin_comment: 'Invited by the organizer',
			request_id: randomUUID(),
		};
		const signedUp = await update( dateId, participantId, data );
		expect( signedUp.status, JSON.stringify( signedUp.body ) ).toBe( 200 );
		expect( signedUp.body ).toMatchObject( {
			label: 'signed_up',
			ticket_type_id: typeId,
			ticket_type_name: 'Regular',
			ticket_option_ids: optionIds,
			ticket_option_names: [ 'Workshop' ],
			admin_comment: 'Invited by the organizer',
			admission: { replayed: false },
		} );

		const saved = await records( dateId );
		expect( counts( saved ) ).toEqual( {
			signups: 1,
			tickets: 1,
			activities: 1,
			overrides: 0,
			receipts: 1,
			relationships: 1,
			options: 1,
		} );
		const [ relationship ] = saved.relationships;
		expect( saved.signups[ 0 ] ).toMatchObject( {
			status: 'confirmed',
			quantity: '1',
			participant_id: String( participantId ),
			ticket_type_id: String( typeId ),
			legacy_event_participant_id: relationship.id,
			over_capacity: '0',
		} );
		expect( Number( saved.signups[ 0 ].amount ) ).toBe( 0 );
		expect( saved.tickets[ 0 ].attended_at ).toBe(
			relationship.attended_at
		);
		expect( saved.receipts[ 0 ] ).toMatchObject( {
			signup_id: saved.signups[ 0 ].id,
			ticket_id: saved.tickets[ 0 ].id,
			relationship_id: relationship.id,
		} );
		expect( await places( dateId ) ).toBe( 1 );
		expect( await places( dateId, optionIds[ 0 ] ) ).toBe( 1 );

		// Later edits follow the same ticket; nothing derives another one.
		const edited = await update( dateId, participantId, {
			admin_comment: 'Changed',
		} );
		expect( edited.status ).toBe( 200 );
		const later = await records( dateId );
		expect( counts( later ) ).toEqual( counts( saved ) );
		expect( later.tickets[ 0 ].id ).toBe( saved.tickets[ 0 ].id );

		// Taking the role away and giving it back uses the same registration.
		await update( dateId, participantId, { label: 'interested' } );
		expect( await places( dateId ) ).toBe( 0 );
		const again = await update( dateId, participantId, {
			label: 'signed_up',
			request_id: randomUUID(),
		} );
		expect( again.status, JSON.stringify( again.body ) ).toBe( 200 );
		expect( again.body.admission.ticket_id ).toBe(
			Number( saved.tickets[ 0 ].id )
		);
		expect( await places( dateId ) ).toBe( 1 );
	} );

	test( 'leaves an admission the participant already has alone', async () => {
		const { dateId, typeId } = await createEvent( { capacity: 1 } );
		const bought = await checkout( dateId, typeId );
		expect( bought.status, JSON.stringify( bought.body ) ).toBe( 200 );
		const before = await records( dateId );
		const participantId = Number( before.signups[ 0 ].participant_id );

		// Their purchase admits them, whatever their role becomes, and a full
		// date doesn't stand in the way.
		await update( dateId, participantId, { label: 'interested' } );
		const signedUp = await update( dateId, participantId, {
			label: 'signed_up',
			request_id: randomUUID(),
		} );
		expect( signedUp.status, JSON.stringify( signedUp.body ) ).toBe( 200 );
		expect( signedUp.body.admission ).toMatchObject( {
			signup_id: 0,
			ticket_id: 0,
		} );
		const after = await records( dateId );
		expect( after.signups ).toEqual( before.signups );
		expect( after.tickets ).toEqual( before.tickets );
		expect( after.relationships[ 0 ].label ).toBe( 'signed_up' );

		// Adding them again is refused as before.
		const repeated = await add( dateId, participantId, {
			request_id: randomUUID(),
		} );
		expect( repeated.status ).toBe( 400 );
		expect( repeated.body.code ).toBe( 'creation_failed' );
		expect( await records( dateId ) ).toEqual( after );
	} );

	test( 'reports each participant of a batch, and a repeated batch adds only those missed', async () => {
		const { dateId } = await createEvent( { capacity: 2 } );
		const [ listed, first, second, third ] = [
			await createParticipant( 'Already' ),
			await createParticipant( 'First' ),
			await createParticipant( 'Second' ),
			await createParticipant( 'Third' ),
		];
		await add( dateId, listed, { label: 'interested' } );
		const all = [ listed, first, second, third, 999999999 ];
		const requestId = randomUUID();

		const batch = await addBatch( dateId, all, { request_id: requestId } );
		expect( batch.status, JSON.stringify( batch.body ) ).toBe( 200 );
		expect( batch.body ).toMatchObject( {
			added: 2,
			skipped: 1,
			failed: 2,
		} );
		expect( batch.body.errors ).toHaveLength( 2 );
		expect(
			batch.body.failures.map( ( { participant_id: id, code } ) => [
				id,
				code,
			] )
		).toEqual( [
			[ third, 'capacity_exceeded' ],
			[ 999999999, 'invalid_participant' ],
		] );
		const saved = await records( dateId );
		expect( saved.tickets ).toHaveLength( 2 );

		// The same batch again: those added are recognized.
		const repeated = await addBatch( dateId, all, {
			request_id: requestId,
		} );
		expect( repeated.body ).toMatchObject( {
			added: 2,
			skipped: 1,
			failed: 2,
		} );
		expect( await records( dateId ) ).toEqual( saved );

		const approved = await addBatch( dateId, [ third ], {
			request_id: randomUUID(),
			override_reason: 'One more chair',
		} );
		expect( approved.body ).toMatchObject( { added: 1, failed: 0 } );
		const after = await records( dateId );
		expect( after.overrides ).toHaveLength( 1 );
		expect( await places( dateId ) ).toBe( 3 );
	} );

	test( 'refuses what it may not do before writing anything', async () => {
		const { dateId, optionIds } = await createEvent( {
			capacity: 1,
			options: [ { name: 'Workshop', price: 0, capacity: 1 } ],
		} );
		const other = await createEvent();
		const holder = await createParticipant( 'Holder' );
		const waiting = await createParticipant( 'Waiting' );
		await add( dateId, holder, { label: 'interested' } );
		await add( dateId, waiting, { label: 'interested' } );
		const held = await update( dateId, holder, {
			label: 'signed_up',
			ticket_option_ids: optionIds,
		} );
		expect( held.status, JSON.stringify( held.body ) ).toBe( 200 );
		const before = await records( dateId );
		const signUp = { label: 'signed_up', ticket_option_ids: optionIds };

		const anonymous = await send(
			'post',
			`${ dateId }/participants`,
			{ participant_id: waiting, label: 'signed_up' },
			'',
			{}
		);
		expect( anonymous.status ).toBe( 401 );

		for ( const [ data, status, code ] of [
			[ { ticket_type_id: other.typeId }, 400, 'invalid_ticket_type' ],
			[ { override_reason: '  ' }, 400, 'override_reason_required' ],
			[ { request_id: 'short' }, 400, 'rest_invalid_param' ],
			[ {}, 409, 'capacity_exceeded' ],
		] ) {
			const refused = await update( dateId, waiting, {
				...signUp,
				...data,
			} );
			expect( [ refused.status, refused.body.code ] ).toEqual( [
				status,
				code,
			] );
		}
		expect( await records( dateId ) ).toEqual( before );

		// Every limit is reported at once, and each is recorded once.
		const refused = await update( dateId, waiting, signUp );
		expect(
			refused.body.data.projections
				.map( ( { scope, after } ) => [ scope, after ] )
				.sort()
		).toEqual( [
			[ 'event_date', 2 ],
			[ 'ticket_option', 2 ],
		] );
		const approved = await update( dateId, waiting, {
			...signUp,
			override_reason: 'Speaker',
			request_id: randomUUID(),
		} );
		expect( approved.status, JSON.stringify( approved.body ) ).toBe( 200 );
		const after = await records( dateId );
		expect(
			after.overrides.map( ( row ) => [
				row.action,
				row.taken,
				row.capacity,
				row.reason,
				row.ticket_option_id,
			] )
		).toEqual(
			expect.arrayContaining( [
				[ 'add', '1', '1', 'Speaker', null ],
				[ 'add', '1', '1', 'Speaker', String( optionIds[ 0 ] ) ],
			] )
		);
		expect( after.overrides ).toHaveLength( 2 );
		expect( after.signups[ 1 ].over_capacity ).toBe( '1' );
		expect( after.activities[ 1 ].over_capacity ).toBe( '1' );
	} );

	test( 'a failure at any step undoes the ticket and the relationship', async () => {
		const { dateId, optionIds } = await createEvent( {
			capacity: 1,
			options: [ { name: 'Workshop', price: 0, capacity: 1 } ],
		} );
		const listed = await createParticipant( 'Listed' );
		const fresh = await createParticipant( 'Fresh' );
		await add( dateId, listed, { label: 'interested' } );
		const before = await records( dateId );

		const addition = { request_id: randomUUID() };
		const change = {
			label: 'signed_up',
			ticket_option_ids: optionIds,
			request_id: randomUUID(),
		};
		for ( const [ run, fault, code ] of [
			[ 'add', 'insert-relationship', 'relationship_update_failed' ],
			[ 'add', 'failed-commit', 'capacity_commit_uncertain' ],
			[ 'add', 'dropped-connection', null ],
			[ 'change', 'update-relationship', 'relationship_update_failed' ],
			[
				'change',
				'insert-relationship-activity',
				'relationship_update_failed',
			],
			[ 'change', 'failed-commit', 'capacity_commit_uncertain' ],
		] ) {
			const failed =
				run === 'add'
					? await add( dateId, fresh, addition, fault )
					: await update( dateId, listed, change, fault );
			expect( failed.status, fault ).toBeGreaterThanOrEqual( 500 );
			if ( code ) {
				expect( failed.body.code, fault ).toBe( code );
			}
			expect( await records( dateId ), fault ).toEqual( before );
			expect( await places( dateId ) ).toBe( 0 );
			expect( await places( dateId, optionIds[ 0 ] ) ).toBe( 0 );
		}

		// The same request then succeeds, once.
		for ( const replayed of [ false, true ] ) {
			const retried = await update( dateId, listed, change );
			expect( retried.status, JSON.stringify( retried.body ) ).toBe(
				200
			);
			expect( retried.body.admission.replayed ).toBe( replayed );
			expect( await places( dateId ) ).toBe( 1 );
			expect( await places( dateId, optionIds[ 0 ] ) ).toBe( 1 );
		}
	} );

	test( 'a repeated request returns the saved ticket without repeating it', async () => {
		const { dateId } = await createEvent( { capacity: 1 } );
		const participantId = await createParticipant();
		const other = await createParticipant( 'Other' );
		const data = { request_id: randomUUID() };

		const lost = await add( dateId, participantId, data, 'lost-commit' );
		expect( lost.status ).toBe( 503 );
		const saved = await records( dateId );
		expect( saved.tickets ).toHaveLength( 1 );

		// The date is full and the participant listed by now, both of which
		// would refuse a new request.
		const replayed = await add( dateId, participantId, data );
		expect( replayed.status, JSON.stringify( replayed.body ) ).toBe( 200 );
		expect( replayed.body ).toMatchObject( {
			id: Number( saved.relationships[ 0 ].id ),
			admission: {
				signup_id: Number( saved.signups[ 0 ].id ),
				ticket_id: Number( saved.tickets[ 0 ].id ),
				replayed: true,
			},
		} );

		for ( const reused of [
			await add( dateId, other, data ),
			await add( dateId, participantId, {
				...data,
				override_reason: 'Another reason',
			} ),
			await update( dateId, participantId, {
				label: 'signed_up',
				...data,
			} ),
		] ) {
			expect( reused.status ).toBe( 409 );
			expect( reused.body.code ).toBe( 'request_id_reused' );
		}
		expect( await records( dateId ) ).toEqual( saved );
	} );

	test( 'concurrent requests never repeat one another or share the last place', async () => {
		const { dateId } = await createEvent( { capacity: 2 } );
		const [ one, two, three ] = [
			await createParticipant( 'One' ),
			await createParticipant( 'Two' ),
			await createParticipant( 'Three' ),
		];

		// The same request, twice at once.
		const data = { request_id: randomUUID() };
		const duplicates = await Promise.all(
			[ 1, 2 ].map( () => add( dateId, one, data, 'pause' ) )
		);
		expect(
			duplicates
				.map( ( { status, body } ) => [
					status,
					body.admission?.replayed,
				] )
				.sort()
		).toEqual( [
			[ 200, false ],
			[ 200, true ],
		] );
		expect( duplicates[ 0 ].body.id ).toBe( duplicates[ 1 ].body.id );
		expect( await places( dateId ) ).toBe( 1 );

		// Two participants, one place.
		const contested = await Promise.all(
			[ two, three ].map( ( id ) =>
				add( dateId, id, { request_id: randomUUID() }, 'pause' )
			)
		);
		expect( contested.map( ( { status } ) => status ).sort() ).toEqual( [
			200, 409,
		] );
		expect( await places( dateId ) ).toBe( 2 );
		expect( ( await records( dateId ) ).relationships ).toHaveLength( 2 );

		// An organizer and a visitor's checkout, one place.
		const last = await createEvent( { capacity: 1 } );
		const race = await Promise.all( [
			add( last.dateId, one, { request_id: randomUUID() }, 'pause' ),
			checkout( last.dateId, last.typeId, 'pause' ),
		] );
		expect(
			race.filter( ( { status } ) => status === 200 ),
			JSON.stringify( race )
		).toHaveLength( 1 );
		expect( await places( last.dateId ) ).toBe( 1 );
	} );

	test( 'refuses to sign anyone up on an installation that cannot undo it', async () => {
		const { dateId } = await createEvent();
		const listed = await createParticipant( 'Listed' );
		const fresh = await createParticipant( 'Fresh' );
		await add( dateId, listed, { label: 'interested' } );
		const before = await records( dateId );
		const data = { request_id: randomUUID() };

		for ( const fault of [ 'old-events', 'pending-upgrade' ] ) {
			for ( const refused of [
				await add( dateId, fresh, data, fault ),
				await addBatch( dateId, [ fresh ], data, fault ),
				await update(
					dateId,
					listed,
					{ label: 'signed_up', ...data },
					fault
				),
			] ) {
				expect( refused.status ).toBe( 503 );
				expect( refused.body.code ).toBe( 'fair_events_unavailable' );
				expect( refused.body.message ).toContain(
					'install or update Fair Events'
				);
			}
		}

		const setEngine = async ( engine ) => {
			const res = await api.post(
				'/wp-json/fair-e2e/v1/ticket-moves/engine',
				{ headers: adminHeaders, data: { engine } }
			);
			expect( await res.json() ).toEqual( { changed: true } );
		};
		await setEngine( 'MyISAM' );
		try {
			const refused = await add( dateId, fresh, data );
			expect( refused.status ).toBe( 503 );
			expect( refused.body.code ).toBe( 'atomic_save_unavailable' );
		} finally {
			await setEngine( 'InnoDB' );
		}
		expect( await records( dateId ) ).toEqual( before );

		// What admits nobody still works with an outdated Fair Events.
		const comment = await update(
			dateId,
			listed,
			{ admin_comment: 'Call back' },
			'old-events'
		);
		expect( comment.status ).toBe( 200 );

		// Once upgraded, the same request goes through.
		await api.post( '/wp-json/fair-e2e/v1/ticket-moves/downgrade', {
			headers: adminHeaders,
		} );
		for ( const replayed of [ false, true ] ) {
			const added = await add( dateId, fresh, data );
			expect( added.status, JSON.stringify( added.body ) ).toBe( 200 );
			expect( added.body.admission.replayed ).toBe( replayed );
		}
	} );
} );
