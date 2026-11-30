/**
 * Organizer-initiated ticket refunds (#2469).
 *
 * GET/POST /fair-events/v1/tickets/{id}/refund preview and request a refund
 * of one ticket's base price through its original Mollie payment;
 * POST /fair-events/v1/ticket-refunds/{id}/refresh checks its outcome.
 *
 * Purchases are real get-tickets checkouts paid through the Mollie double
 * (e2e/mu-plugins/lib/mollie-http-double.php), whose refunds and the
 * connection's refund scopes are steered by fair-e2e-ticket-refunds.php.
 * Check-in goes through Fair Audience's ticket update, the only check-in
 * path.
 *
 * Covers authorization, missing scopes, eligibility (single and uniform
 * multi-ticket purchases, paid extras, a checked-in ticket), the admission
 * hold while the outcome is unknown, duplicate submissions, a lost answer
 * found again by its operation, success applied once with sibling tickets
 * untouched, and failure and refusal lifting the hold.
 */

import { test, expect, request } from '@playwright/test';

const BASE_URL = process.env.WP_BASE_URL || 'http://localhost:8080';
const ADMIN_USER = process.env.WP_ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.WP_ADMIN_PASSWORD || 'password';
const GET_TICKETS = '/wp-json/fair-events/v1/get-tickets';

const adminHeaders = {
	Authorization:
		'Basic ' +
		Buffer.from( `${ ADMIN_USER }:${ ADMIN_PASSWORD }` ).toString(
			'base64'
		),
};

test.describe( 'Ticket refunds (#2469)', () => {
	test.describe.configure( { mode: 'serial' } );

	let api;
	const createdPostIds = [];
	const createdEventDateIds = [];
	let event;

	async function steer( data ) {
		const res = await api.post( '/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
			data,
		} );
		expect( res.ok(), await res.text() ).toBeTruthy();
	}

	async function doubleState() {
		const res = await api.get( '/wp-json/fair-e2e/v1/ticket-refunds', {
			headers: adminHeaders,
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	async function createEvent( { price, activityPrice } ) {
		const title = `Ticket refunds ${ Date.now() } ${ Math.random() }`;
		const postRes = await api.post( '/wp-json/wp/v2/fair_event', {
			headers: adminHeaders,
			data: { title, status: 'publish' },
		} );
		expect( postRes.ok() ).toBeTruthy();
		const postId = ( await postRes.json() ).id;
		createdPostIds.push( postId );

		const edRes = await api.post( '/wp-json/fair-events/v1/event-dates', {
			headers: adminHeaders,
			data: {
				title,
				link_type: 'post',
				start_date: '2035-12-01',
				start_time: '10:00:00',
				end_date: '2035-12-01',
				end_time: '12:00:00',
			},
		} );
		const edBody = await edRes.json();
		expect( edRes.ok(), JSON.stringify( edBody ) ).toBeTruthy();
		const eventDateId = edBody.id;
		createdEventDateIds.push( eventDateId );

		const linkRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }`,
			{ headers: adminHeaders, data: { event_id: postId } }
		);
		expect( linkRes.ok() ).toBeTruthy();

		const ticketsRes = await api.put(
			`/wp-json/fair-events/v1/event-dates/${ eventDateId }/tickets`,
			{
				headers: adminHeaders,
				data: {
					capacity: null,
					ticket_types: [
						{
							name: 'Standard',
							capacity: 10,
							minimum_activities: 0,
							disable_at: null,
							recurrence_scope: 'single_instance',
							minimum_instances: 1,
							group_ids: [],
						},
					],
					sale_periods: [
						{
							name: 'Always on',
							sale_start: '2020-01-01 00:00:00',
							sale_end: '2099-01-01 00:00:00',
						},
					],
					prices: [
						{
							ticket_type_index: 0,
							sale_period_index: 0,
							price,
						},
					],
					options:
						undefined === activityPrice
							? []
							: [
									{
										name: 'Workshop',
										price: activityPrice,
										capacity: null,
									},
								],
					settings: {},
				},
			}
		);
		const ticketsBody = await ticketsRes.json();
		expect( ticketsRes.ok(), JSON.stringify( ticketsBody ) ).toBeTruthy();

		return {
			eventDateId,
			ticketTypeId: ticketsBody.ticket_types[ 0 ].id,
			optionId: ( ticketsBody.options || [] )[ 0 ]?.id,
		};
	}

	// A paid purchase: an anonymous checkout, then the payment synced from
	// the double, which reports it paid.
	async function buy( target, quantity, extra = {} ) {
		const email = `refunds-${ Date.now() }-${ Math.random()
			.toString( 36 )
			.slice( 2 ) }@example.test`;
		const visitor = await request.newContext( { baseURL: BASE_URL } );
		const res = await visitor.post( GET_TICKETS, {
			data: {
				event_date_id: target.eventDateId,
				ticket_type_id: target.ticketTypeId,
				name: 'Refund Buyer',
				email,
				quantity,
				_honeypot: '',
				...extra,
			},
		} );
		const body = await res.json();
		await visitor.dispose();
		expect( res.ok(), JSON.stringify( body ) ).toBeTruthy();
		expect( body.status ).toBe( 'payment_required' );

		const sync = await api.post(
			`/wp-json/fair-payments-connector/v1/transactions/${ body.transaction_id }/sync-mollie`,
			{ headers: adminHeaders }
		);
		expect( sync.ok(), await sync.text() ).toBeTruthy();

		const signup = ( await list( target.eventDateId ) ).find(
			( row ) => row.email === email
		);
		expect( signup.status ).toBe( 'confirmed' );
		return signup;
	}

	async function list( eventDateId ) {
		const res = await api.get( GET_TICKETS, {
			headers: adminHeaders,
			params: { event_date: eventDateId },
		} );
		expect( res.ok() ).toBeTruthy();
		return res.json();
	}

	async function signupById( eventDateId, signupId ) {
		return ( await list( eventDateId ) ).find(
			( row ) => row.id === signupId
		);
	}

	async function preview( ticketId ) {
		const res = await api.get(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`,
			{ headers: adminHeaders }
		);
		expect( res.status() ).toBe( 200 );
		return res.json();
	}

	async function refund( ticketId ) {
		const res = await api.post(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`,
			{ headers: adminHeaders }
		);
		return { status: res.status(), body: await res.json() };
	}

	async function refresh( refundId ) {
		const res = await api.post(
			`/wp-json/fair-events/v1/ticket-refunds/${ refundId }/refresh`,
			{ headers: adminHeaders }
		);
		expect( res.status(), await res.text() ).toBe( 200 );
		return res.json();
	}

	async function checkIn( eventDateId, ticketId ) {
		const res = await api.put(
			`/wp-json/fair-audience/v1/event-dates/${ eventDateId }/tickets/${ ticketId }`,
			{ headers: adminHeaders, data: { attended: true } }
		);
		return { status: res.status(), body: await res.json() };
	}

	test.beforeAll( async () => {
		api = await request.newContext( { baseURL: BASE_URL } );
		await steer( { reset: true, scopes: 'granted', status: 'pending' } );
		event = await createEvent( { price: 15 } );
	} );

	test.afterAll( async () => {
		await steer( { reset: true } );
		for ( const dateId of createdEventDateIds ) {
			for ( const signup of await list( dateId ) ) {
				await api.delete( `${ GET_TICKETS }/${ signup.id }`, {
					headers: adminHeaders,
				} );
			}
			await api.delete(
				`/wp-json/fair-events/v1/event-dates/${ dateId }`,
				{
					headers: adminHeaders,
				}
			);
		}
		for ( const postId of createdPostIds ) {
			await api.delete(
				`/wp-json/wp/v2/fair_event/${ postId }?force=true`,
				{
					headers: adminHeaders,
				}
			);
		}
		await api.dispose();
	} );

	test( 'only administrators can preview or request a refund', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		const anonymous = await request.newContext( { baseURL: BASE_URL } );

		const read = await anonymous.get(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`
		);
		expect( read.status() ).toBe( 401 );
		const write = await anonymous.post(
			`/wp-json/fair-events/v1/tickets/${ ticketId }/refund`
		);
		expect( write.status() ).toBe( 401 );
		await anonymous.dispose();

		expect( ( await doubleState() ).creates ).toBe( 0 );
	} );

	test( 'a connection without both refund scopes needs reauthorization', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		await steer( { scopes: 'write_only' } );

		try {
			const shown = await preview( ticketId );
			expect( shown.eligible ).toBe( false );
			expect( shown.reason ).toBe( 'reauthorization_required' );
			expect( shown.message ).toContain( 'reconnect Mollie' );

			const refused = await refund( ticketId );
			expect( refused.status ).toBe( 409 );
			expect( refused.body.data.reason ).toBe(
				'reauthorization_required'
			);
			expect( ( await doubleState() ).creates ).toBe( 0 );
		} finally {
			await steer( { scopes: 'granted' } );
		}
	} );

	test( 'a refund holds admission and capacity until it completes, once, leaving siblings usable', async () => {
		const signup = await buy( event, 2 );
		const [ first, sibling ] = signup.tickets;
		const createsBefore = ( await doubleState() ).creates;

		const shown = await preview( first.id );
		expect( shown ).toMatchObject( {
			eligible: true,
			amount: '15.00',
			currency: 'EUR',
			refund: null,
		} );
		expect( shown.transaction ).toMatchObject( {
			id: Number( signup.transaction_id ),
			amount: 30,
			currency: 'EUR',
			mode: 'test',
		} );

		await steer( { status: 'pending' } );
		const requested = await refund( first.id );
		expect( requested.status, JSON.stringify( requested.body ) ).toBe(
			201
		);
		expect( requested.body ).toMatchObject( {
			ticket_id: first.id,
			signup_id: Number( signup.id ),
			transaction_id: Number( signup.transaction_id ),
			amount: 15,
			currency: 'EUR',
			status: 'pending',
			holds_admission: true,
			provider_status: 'pending',
		} );

		// Mollie got the operation identifier with the refund.
		const state = await doubleState();
		expect( state.creates ).toBe( createsBefore + 1 );
		const sent = state.refunds[ state.refunds.length - 1 ];
		expect( sent.amount ).toEqual( { currency: 'EUR', value: '15.00' } );
		expect( sent.metadata.ticket_id ).toBe( first.id );
		expect( sent.metadata.operation_id ).toMatch( /^[0-9a-f-]{36}$/ );

		// A repeated submission sends nothing.
		const again = await refund( first.id );
		expect( again.status ).toBe( 409 );
		expect( again.body.data.reason ).toBe( 'refund_in_progress' );
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		// Refund pending: no check-in, the ticket still holds its place.
		const blocked = await checkIn( event.eventDateId, first.id );
		expect( blocked.status ).toBe( 409 );
		expect( blocked.body.code ).toBe( 'ticket_refund_pending' );
		let listed = await signupById( event.eventDateId, signup.id );
		let ticket = listed.tickets.find( ( t ) => t.id === first.id );
		expect( ticket.status ).toBe( 'confirmed' );
		expect( ticket.attended_at ).toBeNull();
		expect( ticket.refund.status ).toBe( 'pending' );

		// Still processing: nothing changes.
		await steer( { status: 'processing' } );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'pending'
		);

		// Completed: the ticket is invalidated once.
		await steer( { status: 'refunded' } );
		const done = await refresh( requested.body.id );
		expect( done.status ).toBe( 'refunded' );
		expect( done.holds_admission ).toBe( false );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'refunded'
		);
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		listed = await signupById( event.eventDateId, signup.id );
		ticket = listed.tickets.find( ( t ) => t.id === first.id );
		expect( ticket.status ).toBe( 'refunded' );
		expect( listed.status ).toBe( 'confirmed' );

		// The payment history keeps the charge and shows the refund.
		expect( listed.payment_history.payments ).toHaveLength( 1 );
		expect( listed.payment_history.payments[ 0 ] ).toMatchObject( {
			transaction_id: Number( signup.transaction_id ),
			role: 'charge',
			allocated_amount: 30,
		} );
		expect( listed.payment_history.refunded_amount ).toBe( 15 );
		expect( listed.payment_history.refunds ).toHaveLength( 1 );
		expect( listed.payment_history.refunds[ 0 ] ).toMatchObject( {
			ticket_id: first.id,
			status: 'refunded',
			amount: 15,
		} );

		// The sibling is untouched and admits its holder.
		const siblingRow = listed.tickets.find( ( t ) => t.id === sibling.id );
		expect( siblingRow.status ).toBe( 'confirmed' );
		expect( siblingRow.refund ).toBeNull();
		const siblingCheckIn = await checkIn( event.eventDateId, sibling.id );
		expect(
			siblingCheckIn.status,
			JSON.stringify( siblingCheckIn.body )
		).toBe( 200 );

		// A refunded ticket can't be refunded again; the checked-in
		// sibling can't be refunded at all.
		expect( ( await preview( first.id ) ).reason ).toBe(
			'already_refunded'
		);
		expect( ( await preview( sibling.id ) ).reason ).toBe( 'checked_in' );
	} );

	test( 'a failed refund lifts the hold without releasing the ticket', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;

		await steer( { status: 'pending' } );
		const requested = await refund( ticketId );
		expect( requested.status ).toBe( 201 );

		await steer( { status: 'failed' } );
		const failed = await refresh( requested.body.id );
		expect( failed.status ).toBe( 'failed' );
		expect( failed.holds_admission ).toBe( false );

		const ticket = ( await signupById( event.eventDateId, signup.id ) )
			.tickets[ 0 ];
		expect( ticket.status ).toBe( 'confirmed' );
		expect( ticket.refund.status ).toBe( 'failed' );
		expect( ( await checkIn( event.eventDateId, ticketId ) ).status ).toBe(
			200
		);
	} );

	test( 'a refund Mollie refuses is not created and can be requested again', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;

		await steer( { create: 'reject' } );
		try {
			const refused = await refund( ticketId );
			expect( refused.status ).toBe( 201 );
			expect( refused.body.status ).toBe( 'not_created' );
			expect( refused.body.holds_admission ).toBe( false );
			expect( refused.body.error_code ).toBe( 'refund_request_failed' );
		} finally {
			await steer( { create: 'ok', status: 'pending' } );
		}

		expect( ( await preview( ticketId ) ).eligible ).toBe( true );
		const retried = await refund( ticketId );
		expect( retried.status ).toBe( 201 );
		expect( retried.body.status ).toBe( 'pending' );
	} );

	test( 'a lost answer keeps the hold and is found again, never sent twice', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		const createsBefore = ( await doubleState() ).creates;

		await steer( { create: 'uncertain', status: 'pending' } );
		let requested;
		try {
			requested = await refund( ticketId );
		} finally {
			await steer( { create: 'ok' } );
		}
		expect( requested.status ).toBe( 201 );
		expect( requested.body.status ).toBe( 'uncertain' );
		expect( requested.body.holds_admission ).toBe( true );

		expect( ( await refund( ticketId ) ).status ).toBe( 409 );
		expect( ( await checkIn( event.eventDateId, ticketId ) ).status ).toBe(
			409
		);

		const found = await refresh( requested.body.id );
		expect( found.status ).toBe( 'pending' );
		expect( found.error_code ).toBeNull();
		expect( ( await doubleState() ).creates ).toBe( createsBefore + 1 );

		await steer( { status: 'refunded' } );
		expect( ( await refresh( requested.body.id ) ).status ).toBe(
			'refunded'
		);
		const ticket = ( await signupById( event.eventDateId, signup.id ) )
			.tickets[ 0 ];
		expect( ticket.status ).toBe( 'refunded' );
	} );

	test( 'a purchase deleted under a refund in progress is refused', async () => {
		const signup = await buy( event, 1 );
		await steer( { status: 'pending' } );
		const requested = await refund( signup.tickets[ 0 ].id );
		expect( requested.status ).toBe( 201 );

		const deleted = await api.delete( `${ GET_TICKETS }/${ signup.id }`, {
			headers: adminHeaders,
		} );
		expect( deleted.status() ).toBe( 409 );
		expect( ( await deleted.json() ).code ).toBe( 'refund_in_progress' );

		// Let the cleanup delete it.
		await steer( { status: 'failed' } );
		await refresh( requested.body.id );
	} );

	test( 'a ticket with paid extras is not refundable', async () => {
		const withWorkshop = await createEvent( {
			price: 15,
			activityPrice: 5,
		} );
		const signup = await buy( withWorkshop, 1, {
			ticket_option_ids: [ withWorkshop.optionId ],
		} );

		const shown = await preview( signup.tickets[ 0 ].id );
		expect( shown.eligible ).toBe( false );
		expect( shown.reason ).toBe( 'paid_extras' );
		expect( shown.transaction.id ).toBe( Number( signup.transaction_id ) );
		expect( ( await refund( signup.tickets[ 0 ].id ) ).status ).toBe( 409 );
	} );

	test( 'a checked-in ticket is not refundable', async () => {
		const signup = await buy( event, 1 );
		const ticketId = signup.tickets[ 0 ].id;
		expect( ( await checkIn( event.eventDateId, ticketId ) ).status ).toBe(
			200
		);

		expect( ( await preview( ticketId ) ).reason ).toBe( 'checked_in' );
		const refused = await refund( ticketId );
		expect( refused.status ).toBe( 409 );
		expect( refused.body.data.reason ).toBe( 'checked_in' );
	} );

	test( 'an unknown ticket is not found', async () => {
		const res = await api.get(
			'/wp-json/fair-events/v1/tickets/999999999/refund',
			{ headers: adminHeaders }
		);
		expect( res.status() ).toBe( 404 );
	} );
} );
